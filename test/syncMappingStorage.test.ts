import { expect } from "chai";
import {
  initMappingPersistence,
  recordSyncResult,
  getAllMappings,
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
