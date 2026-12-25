import { expect } from "chai";
import {
  getAllMappings,
  initMappingPersistence,
  recordSyncResult,
  mappingKeyFor,
  parseMappingKey,
  removeMappedNote,
} from "../src/modules/syncMapping";
import { pollOnce } from "../src/modules/changePoller";
import { installTestGlobals, type TestGlobals } from "./testGlobals";

describe("library-scoped mapping identity", function () {
  let globals: TestGlobals;

  afterEach(function () {
    for (const key of Object.keys(getAllMappings())) {
      removeMappedNote(key);
    }
    globals?.restore();
  });

  it("scopes keys by library and keeps same-key items in different libraries apart", function () {
    globals = installTestGlobals({ prefs: { syncMapping: "{}" } });

    expect(mappingKeyFor({ key: "K", libraryID: 1 })).to.equal("1:K");
    expect(mappingKeyFor({ key: "K", libraryID: 2 })).to.equal("2:K");

    recordSyncResult(mappingKeyFor({ key: "K", libraryID: 1 }), {
      success: true,
      noteId: "USER-NOTE",
    });
    recordSyncResult(mappingKeyFor({ key: "K", libraryID: 2 }), {
      success: true,
      noteId: "GROUP-NOTE",
    });

    const all = getAllMappings();
    expect(all["1:K"].noteId).to.equal("USER-NOTE");
    expect(all["2:K"].noteId).to.equal("GROUP-NOTE");
  });

  it("migrates legacy bare keys onto the user library", async function () {
    globals = installTestGlobals({
      prefs: {
        syncMapping: JSON.stringify({ LEGACY1: { noteId: "N1", lastSync: 1 } }),
      },
    });
    await initMappingPersistence();
    const all = getAllMappings();
    expect(Object.keys(all)).to.include("1:LEGACY1");
    expect(Object.keys(all)).to.not.include("LEGACY1");
  });

  it("parses scoped and legacy keys", function () {
    globals = installTestGlobals({});
    expect(parseMappingKey("2:ABCD2345")).to.deep.equal({
      libraryID: 2,
      itemKey: "ABCD2345",
    });
    expect(parseMappingKey("ABCD2345")).to.deep.equal({
      libraryID: 1,
      itemKey: "ABCD2345",
    });
  });

  it("no longer treats group-library items as orphans during polling", async function () {
    const originalFetch = globalThis.fetch;
    globalThis.fetch = async () => new Response(null, { status: 403 });
    const lookups: Array<[number, string]> = [];
    globals = installTestGlobals({
      prefs: {
        mcpInterfaceType: "cloud",
        wpsMcpEndpoint: "http://127.0.0.1:0/mcp",
        wpsMcpApiKey: "test-key",
        syncMapping: JSON.stringify({
          "2:GROUPKEY": {
            noteId: "note-g",
            lastSuccess: true,
            noteModified: "1700000000000",
          },
        }),
      },
      zotero: {
        Libraries: { userLibraryID: 1 },
        Items: {
          getByLibraryAndKey: (libraryID: number, key: string) => {
            lookups.push([libraryID, key]);
            // 群组库条目实际存在：只有按 libraryID=2 查询才找得到
            if (libraryID !== 2) return undefined;
            return { key, libraryID, deleted: false, getField: () => "Group" };
          },
        },
        HTTP: {
          request: async () => {
            throw new Error("offline in test");
          },
        },
      },
    });

    try {
      await initMappingPersistence();
      await pollOnce();
      expect(lookups[0]).to.deep.equal([2, "GROUPKEY"]);
      // 旧实现固定查用户库 → 找不到 → 当孤儿删掉映射（群组库数据丢失）
      expect(Object.keys(getAllMappings())).to.include("2:GROUPKEY");
    } finally {
      globalThis.fetch = originalFetch;
    }
  });
});
