import { expect } from "chai";
import {
  MAPPING_SCHEMA_VERSION,
  parseMappingPref,
  parseMappingState,
  serializeMappingState,
  reconcileMappingSources,
  initMappingStore,
  writeMappingFileAtomically,
  flushMappingMirror,
  scheduleMappingMirror,
} from "../src/utils/mappingStore";

const files = new Map<string, Uint8Array>();

function installFileIO(): void {
  // 只补齐本模块需要的宿主字段，绝不整体替换 Zotero / ztoolkit ——
  // 单测共用同一个 globalThis，其他套件依赖 Prefs / Libraries / ProgressWindow。
  const zotero = ((globalThis as any).Zotero ||= {});
  zotero.DataDirectory = { dir: "/zotero-data" };
  if (typeof zotero.Prefs?.get !== "function") {
    zotero.Prefs = { get: () => undefined, set: () => {} };
  }
  const zt = ((globalThis as any).ztoolkit ||= {});
  if (typeof zt.log !== "function") zt.log = () => {};
  (globalThis as any).PathUtils = {
    join: (...parts: string[]) => parts.join("/"),
  };
  (globalThis as any).IOUtils = {
    write: async (path: string, bytes: Uint8Array) => {
      files.set(path, bytes);
    },
    exists: async (path: string) => files.has(path),
    read: async (path: string) => {
      const v = files.get(path);
      if (!v) throw new Error("missing: " + path);
      return v;
    },
    move: async (from: string, to: string) => {
      const v = files.get(from);
      if (!v) throw new Error("missing source: " + from);
      files.set(to, v);
      files.delete(from);
    },
  };
}

function text(path: string): string {
  const v = files.get(path);
  return v ? new TextDecoder().decode(v) : "";
}

const STATE_PATH = "/zotero-data/zotero-wpsnote-sync-state.json";
const BACKUP_PATH = "/zotero-data/zotero-wpsnote-sync-state.backup.json";

describe("mappingStore", function () {
  beforeEach(function () {
    files.clear();
    installFileIO();
  });

  after(function () {
    // 还原到「无文件 IO」环境，避免影响后续套件
    delete (globalThis as any).IOUtils;
    delete (globalThis as any).PathUtils;
    const zotero = (globalThis as any).Zotero;
    if (zotero) delete zotero.DataDirectory;
  });

  describe("parseMappingPref", function () {
    it("treats an empty pref as a valid empty mapping", function () {
      expect(parseMappingPref("")).to.deep.equal({});
      expect(parseMappingPref(null)).to.deep.equal({});
    });

    it("returns null on malformed JSON", function () {
      expect(parseMappingPref("{broken")).to.equal(null);
      expect(parseMappingPref("[1,2]")).to.equal(null);
    });

    it("filters out non-object entries", function () {
      expect(
        parseMappingPref('{"A":{"noteId":"N1"},"B":42,"C":null}'),
      ).to.deep.equal({ A: { noteId: "N1" } });
    });
  });

  describe("parseMappingState", function () {
    it("round-trips a v1 state file", function () {
      const raw = serializeMappingState(
        { A: { lastSync: 1, noteId: "N1" } },
        123,
      );
      const state = parseMappingState(raw);
      expect(state?.schemaVersion).to.equal(MAPPING_SCHEMA_VERSION);
      expect(state?.savedAt).to.equal(123);
      expect(state?.mappings.A.noteId).to.equal("N1");
    });

    it("migrates a v0 bare mapping object", function () {
      const state = parseMappingState('{"A":{"noteId":"N1"}}');
      expect(state?.schemaVersion).to.equal(MAPPING_SCHEMA_VERSION);
      expect(state?.mappings.A.noteId).to.equal("N1");
    });

    it("refuses a newer schema instead of overwriting it", function () {
      expect(
        parseMappingState(
          `{"schemaVersion":${MAPPING_SCHEMA_VERSION + 1},"mappings":{}}`,
        ),
      ).to.equal(null);
    });

    it("rejects malformed or truncated files", function () {
      expect(parseMappingState("")).to.equal(null);
      expect(parseMappingState('{"schemaVersion":1,')).to.equal(null);
      expect(parseMappingState("[]")).to.equal(null);
    });
  });

  describe("reconcileMappingSources", function () {
    const one = { A: { lastSync: 1, noteId: "N1" } };
    const two = {
      ...one,
      B: { lastSync: 2, noteId: "N2" },
    };

    it("restores from the file when prefs are corrupt", function () {
      const plan = reconcileMappingSources(null, {
        schemaVersion: 1,
        savedAt: 1,
        mappings: two,
      });
      expect(plan.action).to.equal("restore");
      expect(plan.mappings).to.deep.equal(two);
    });

    it("restores from the file when prefs were cleared", function () {
      expect(
        reconcileMappingSources(
          {},
          {
            schemaVersion: 1,
            savedAt: 1,
            mappings: one,
          },
        ).action,
      ).to.equal("restore");
    });

    it("migrates legacy prefs when no mirror exists", function () {
      const plan = reconcileMappingSources(one, null);
      expect(plan.action).to.equal("migrate");
      expect(plan.mode).to.equal("file");
      expect(plan.mappings).to.deep.equal(one);
    });

    it("migrates divergent legacy data from prefs and backs up the file", function () {
      const plan = reconcileMappingSources(one, {
        schemaVersion: 1,
        savedAt: 1,
        mappings: two,
      });
      expect(plan.action).to.equal("migrate");
      expect(plan.backupFile).to.equal(true);
      expect(plan.mappings).to.deep.equal(one);
    });

    it("keeps the file authoritative once migrated, ignoring the stale pref snapshot", function () {
      const plan = reconcileMappingSources(
        one,
        { schemaVersion: 1, savedAt: 100, mappings: two },
        { v: 2, prefSavedAt: 0 },
      );
      expect(plan.action).to.equal("keep");
      expect(plan.mode).to.equal("file");
      expect(plan.refreshFile).to.equal(false);
      expect(plan.mappings).to.deep.equal(two);
    });

    it("prefers the pref snapshot when a fallback write is newer than the file", function () {
      const plan = reconcileMappingSources(
        one,
        { schemaVersion: 1, savedAt: 100, mappings: two },
        { v: 2, prefSavedAt: 500 },
      );
      expect(plan.action).to.equal("keep");
      expect(plan.refreshFile).to.equal(true);
      expect(plan.mappings).to.deep.equal(one);
    });

    it("falls back to prefs when the authoritative file is unreadable", function () {
      const plan = reconcileMappingSources(one, null, { v: 2, prefSavedAt: 0 });
      expect(plan.action).to.equal("pref-fallback");
      expect(plan.mode).to.equal("pref");
      expect(plan.mappings).to.deep.equal(one);
    });

    it("never overwrites a newer schema file", function () {
      const plan = reconcileMappingSources(one, {
        schemaVersion: 99,
        savedAt: 1,
        mappings: two,
      });
      expect(plan.action).to.equal("incompatible");
      expect(plan.mode).to.equal("pref");
    });

    it("does not back up when both sides agree", function () {
      expect(
        reconcileMappingSources(one, {
          schemaVersion: 1,
          savedAt: 1,
          mappings: one,
        }).backupFile,
      ).to.equal(false);
    });
  });

  describe("initMappingStore", function () {
    it("recovers mappings when the pref JSON is corrupted", async function () {
      files.set(
        STATE_PATH,
        new TextEncoder().encode(
          serializeMappingState({ A: { lastSync: 1, noteId: "N1" } }),
        ),
      );
      const writes: string[] = [];
      let cached: unknown = null;
      const result = await initMappingStore({
        readPref: () => "{broken",
        writePref: (v) => writes.push(v),
        setMappings: (m) => {
          cached = m;
        },
      });
      expect(result.action).to.equal("restore");
      expect(result.mode).to.equal("file");
      // 文件权威后不再回写大 pref；损坏原文只留档，映射从文件恢复
      expect(writes).to.have.lengthOf(0);
      expect((cached as any).A.noteId).to.equal("N1");
      expect(parseMappingState(text(STATE_PATH))?.mappings.A.noteId).to.equal(
        "N1",
      );
      // 损坏原文留档
      expect(
        text("/zotero-data/zotero-wpsnote-sync-state.corrupt.txt"),
      ).to.equal("{broken");
    });

    it("migrates a first mirror from prefs and marks the meta version", async function () {
      let cached: any = null;
      let meta: any = null;
      const result = await initMappingStore({
        readPref: () => '{"A":{"noteId":"N1"}}',
        writePref: () => {
          throw new Error("should not rewrite prefs");
        },
        writeMeta: (m) => {
          meta = m;
        },
        setMappings: (m) => {
          cached = m;
        },
      });
      expect(result.action).to.equal("migrate");
      expect(result.mode).to.equal("file");
      expect(meta?.v).to.equal(2);
      expect(cached.A.noteId).to.equal("N1");
      expect(parseMappingState(text(STATE_PATH))?.mappings.A.noteId).to.equal(
        "N1",
      );
    });

    it("stays on prefs when the mapping file cannot be written", async function () {
      (globalThis as any).IOUtils.write = async () => {
        throw new Error("disk full");
      };
      const result = await initMappingStore({
        readPref: () => '{"A":{"noteId":"N1"}}',
        writePref: () => {},
        setMappings: () => {},
      });
      expect(result.mode).to.equal("pref");
    });

    it("reports mirror write failures so the caller can fall back to prefs", async function () {
      (globalThis as any).IOUtils.write = async () => {
        throw new Error("disk full");
      };
      let fallback: any = null;
      scheduleMappingMirror({ A: { noteId: "N1" } }, (m) => {
        fallback = m;
      });
      await flushMappingMirror();
      expect(fallback?.A?.noteId).to.equal("N1");
    });

    it("backs up a divergent mirror before refreshing it", async function () {
      files.set(
        STATE_PATH,
        new TextEncoder().encode(
          serializeMappingState({
            A: { noteId: "N1" },
            B: { noteId: "N2" },
          }),
        ),
      );
      const result = await initMappingStore({
        readPref: () => '{"A":{"noteId":"N1"}}',
        writePref: () => {},
        setMappings: () => {},
      });
      expect(result.action).to.equal("migrate");
      expect(result.mode).to.equal("file");
      expect(parseMappingState(text(BACKUP_PATH))?.mappings.B.noteId).to.equal(
        "N2",
      );
      expect(
        Object.keys(parseMappingState(text(STATE_PATH))?.mappings || {}),
      ).to.deep.equal(["A"]);
    });
  });

  describe("atomic writes", function () {
    it("writes via a temp file then renames, leaving no temp behind", async function () {
      const ok = await writeMappingFileAtomically({ A: { noteId: "N1" } });
      expect(ok).to.equal(true);
      expect(files.has(STATE_PATH + ".tmp")).to.equal(false);
      expect(parseMappingState(text(STATE_PATH))?.mappings.A.noteId).to.equal(
        "N1",
      );
    });

    it("flushes a scheduled mirror immediately on shutdown", async function () {
      scheduleMappingMirror({ A: { noteId: "N1" } });
      await flushMappingMirror();
      expect(parseMappingState(text(STATE_PATH))?.mappings.A.noteId).to.equal(
        "N1",
      );
    });
  });
});
