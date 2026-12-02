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

    it("seeds the file when no mirror exists", function () {
      const plan = reconcileMappingSources(one, null);
      expect(plan.action).to.equal("seed");
      expect(plan.mappings).to.deep.equal(one);
    });

    it("keeps prefs authoritative but backs up a divergent mirror", function () {
      const plan = reconcileMappingSources(one, {
        schemaVersion: 1,
        savedAt: 1,
        mappings: two,
      });
      expect(plan.action).to.equal("keep");
      expect(plan.backupFile).to.equal(true);
      expect(plan.mappings).to.deep.equal(one);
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
      expect(writes).to.have.lengthOf(1);
      expect(JSON.parse(writes[0]).A.noteId).to.equal("N1");
      expect((cached as any).A.noteId).to.equal("N1");
      // 损坏原文留档
      expect(
        text("/zotero-data/zotero-wpsnote-sync-state.corrupt.txt"),
      ).to.equal("{broken");
    });

    it("seeds a first mirror from prefs", async function () {
      const result = await initMappingStore({
        readPref: () => '{"A":{"noteId":"N1"}}',
        writePref: () => {
          throw new Error("should not rewrite prefs");
        },
        setMappings: () => {
          throw new Error("should not replace cache");
        },
      });
      expect(result.action).to.equal("seed");
      expect(parseMappingState(text(STATE_PATH))?.mappings.A.noteId).to.equal(
        "N1",
      );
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
      expect(result.action).to.equal("keep");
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
