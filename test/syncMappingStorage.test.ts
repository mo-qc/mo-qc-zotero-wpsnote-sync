import { expect } from "chai";
import {
  initMappingPersistence,
  recordSyncResult,
  getAllMappings,
  getCraftLibraryState,
  setCraftLibraryState,
} from "../src/modules/syncMapping";
import { flushMappingMirror } from "../src/utils/mappingStore";
import { installTestGlobals, type TestGlobals } from "./testGlobals";

const STATE_PATH = "/zotero-data/zotero-wpsnote-sync-state.json";

describe("syncMapping file-authoritative storage", function () {
  let globals: TestGlobals;
  const files = new Map<string, Uint8Array>();

  function stateText(): string {
    const v = files.get(STATE_PATH);
    return v ? new TextDecoder().decode(v) : "";
  }

  beforeEach(function () {
    files.clear();
    globals = installTestGlobals({
      prefs: {
        syncMapping: '{"A":{"noteId":"N1","lastSync":1}}',
        syncMappingMeta: "",
      },
    });
    globals.zotero.DataDirectory = { dir: "/zotero-data" };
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
  });

  afterEach(function () {
    delete (globalThis as any).IOUtils;
    delete (globalThis as any).PathUtils;
    globals?.restore();
  });

  it("stops rewriting the large pref on every sync once migrated", async function () {
    await initMappingPersistence();
    expect(String(globals.prefs.get("syncMappingMeta"))).to.include('"v":2');

    const prefBefore = globals.prefs.get("syncMapping");
    recordSyncResult("A", { success: true, noteId: "N1", noteModified: "5" });
    recordSyncResult("B", { success: true, noteId: "N2" });

    // 关键断言：常规同步不再碰那个约 9.5KB 的 pref 字符串
    expect(globals.prefs.get("syncMapping")).to.equal(prefBefore);

    await flushMappingMirror();
    const state = JSON.parse(stateText());
    expect(Object.keys(state.mappings)).to.have.members(["1:A", "1:B"]);
    expect(state.mappings["1:B"].noteId).to.equal("N2");
    expect(getAllMappings()["1:B"].noteId).to.equal("N2");
  });

  it("isolates index state by connection, Collection and Zotero library", async function () {
    await initMappingPersistence();
    recordSyncResult("1:A", { success: true, craftDocId: "DETAIL" });
    const scopes = [
      '["connection-a","credential-a","COL1"]',
      '["connection-b","credential-b","COL1"]',
      '["connection-a","credential-a","COL2"]',
    ];
    for (const [i, scope] of scopes.entries())
      await setCraftLibraryState("1:A", scope, i === 2 ? "COL2" : "COL1", {
        collectionItemId: `ROW${i}`,
        outcome: "success",
      });
    await setCraftLibraryState("2:A", scopes[0], "COL1", {
      collectionItemId: "OTHER-LIBRARY",
      outcome: "success",
    });
    expect(getCraftLibraryState("1:A", scopes[0])?.collectionItemId).to.equal(
      "ROW0",
    );
    expect(getCraftLibraryState("1:A", scopes[1])?.collectionItemId).to.equal(
      "ROW1",
    );
    expect(getCraftLibraryState("1:A", scopes[2])?.collectionItemId).to.equal(
      "ROW2",
    );
    expect(getCraftLibraryState("2:A", scopes[0])?.collectionItemId).to.equal(
      "OTHER-LIBRARY",
    );
    expect(getAllMappings()["1:A"]).to.include({
      noteId: "N1",
      craftDocId: "DETAIL",
    });
    expect(
      JSON.parse(stateText()).mappings["1:A"].craftLibraries,
    ).to.have.all.keys(scopes);
  });

  it("persists pending creation before resolving and restores it after restart", async function () {
    await initMappingPersistence();
    await setCraftLibraryState("A", "scope", "COL", {
      pendingCreate: true,
      outcome: "unknown",
      detailDocumentId: "DETAIL",
    });
    expect(
      JSON.parse(stateText()).mappings["1:A"].craftLibraries.scope
        .pendingCreate,
    ).to.equal(true);
    expect(
      JSON.parse(String(globals.prefs.get("syncMapping")))["1:A"].craftLibraries
        .scope.pendingCreate,
    ).to.equal(true);
    await initMappingPersistence();
    expect(getCraftLibraryState("A", "scope")).to.include({
      pendingCreate: true,
      detailDocumentId: "DETAIL",
    });
  });

  it("retains pending creation in prefs when the mirror is unavailable", async function () {
    const originalNow = Date.now;
    Date.now = () => 1000;
    try {
      await initMappingPersistence();
      (globalThis as any).IOUtils.write = async () => {
        throw new Error("disk full");
      };
      await setCraftLibraryState("A", "scope", "COL", {
        pendingCreate: true,
        outcome: "unknown",
      });
      const pref = JSON.parse(String(globals.prefs.get("syncMapping")));
      expect(pref["1:A"].craftLibraries.scope.pendingCreate).to.equal(true);
      const meta = JSON.parse(String(globals.prefs.get("syncMappingMeta")));
      expect(meta.prefSavedAt).to.be.greaterThan(
        JSON.parse(stateText()).savedAt,
      );
      await initMappingPersistence();
      expect(getCraftLibraryState("A", "scope")?.pendingCreate).to.equal(true);
      expect(getAllMappings()["1:A"].noteId).to.equal("N1");
    } finally {
      Date.now = originalNow;
    }
  });

  it("rejects pending creation if preference persistence fails", async function () {
    await initMappingPersistence();
    globals.zotero.Prefs.set = () => {
      throw new Error("prefs unavailable");
    };
    let failure: unknown;
    try {
      await setCraftLibraryState("A", "scope", "COL", { pendingCreate: true });
    } catch (error) {
      failure = error;
    }
    expect(String(failure)).to.include("prefs unavailable");
  });

  it("falls back to prefs (with a timestamp) when file writes fail", async function () {
    await initMappingPersistence();
    (globalThis as any).IOUtils.write = async () => {
      throw new Error("disk full");
    };

    recordSyncResult("C", { success: true, noteId: "N3" });
    await flushMappingMirror();

    const pref = String(globals.prefs.get("syncMapping"));
    expect(pref).to.include("N3");
    const meta = JSON.parse(String(globals.prefs.get("syncMappingMeta")));
    expect(meta.v).to.equal(2);
    expect(meta.prefSavedAt).to.be.greaterThan(0);
  });
});
