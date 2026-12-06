import { expect } from "chai";
import { WpsMcpClient } from "../src/modules/wpsMcpClient";
import { syncItem } from "../src/modules/syncEngine";
import {
  getAllMappings,
  getMappedEntry,
  recordSyncResult,
  removeMappedNote,
  clearTargetMapping,
} from "../src/modules/syncMapping";
import { installTestGlobals, type TestGlobals } from "./testGlobals";

const NO_CONTENT = {
  includeAbstract: false,
  includeAttachments: false,
  includeAnnotations: false,
  includeTags: false,
  includeNotes: false,
};

function makeItem(key: string) {
  const fields: Record<string, string> = {
    title: "Demo Paper",
    dateModified: "2026-01-01T00:00:00Z",
    extra: "",
  };
  return {
    key,
    id: 1,
    itemTypeID: 1,
    libraryID: 1,
    getField: (n: string) => fields[n] ?? "",
    setField: (n: string, v: string) => {
      fields[n] = v;
    },
    getCreators: () => [],
    getTags: () => [],
    getNotes: () => [],
    getAttachments: () => [],
    saveTx: async () => 1,
  } as any;
}

/** 映射缓存是模块级状态：每个用例都通过公开 API 重建，而不是靠 pref 注入 */
function resetMapping() {
  for (const key of Object.keys(getAllMappings())) removeMappedNote(key);
}

function seedMappedEntry() {
  recordSyncResult("ITEMKEY1", {
    success: true,
    title: "Demo Paper",
    noteId: "N1",
    noteUrl: "u1",
    itemModified: "2025-01-01T00:00:00.000Z",
    noteModified: "100",
    wpsContentHash: "oldhash",
  });
}

describe("syncItem WPS state safety", function () {
  let globals: TestGlobals;
  const originals: Record<string, any> = {};
  let calls: Record<string, number>;

  const STUBBED = [
    "listNotes",
    "searchNotes",
    "readNote",
    "getNoteInfo",
    "createNote",
    "getNoteOutline",
    "editBlock",
    "appendMarkerBlock",
    "replaceZoteroRegion",
    "addNoteTags",
  ];

  beforeEach(function () {
    calls = {};
    const proto = WpsMcpClient.prototype as any;
    for (const name of STUBBED) {
      originals[name] = proto[name];
      proto[name] = async function (..._args: any[]) {
        calls[name] = (calls[name] || 0) + 1;
        switch (name) {
          case "listNotes":
          case "searchNotes":
            return [];
          case "readNote":
            return { title: "" };
          case "getNoteInfo":
            return { updateTime: "300" };
          case "createNote":
            return { noteId: "N9", noteUrl: "u9" };
          case "getNoteOutline":
            return { blocks: [{ id: "b1" }] };
          case "appendMarkerBlock":
            return "M1";
          case "replaceZoteroRegion":
            return {
              markerBlockId: "M1",
              imageAnchorId: "b1",
              imageAnchorPosition: "after",
            };
          default:
            return {};
        }
      };
    }

    globals = installTestGlobals({
      prefs: {
        mcpInterfaceType: "cloud",
        wpsMcpEndpoint: "http://127.0.0.1:0/mcp",
        wpsMcpApiKey: "test-key",
        updateExisting: true,
        incrementalSync: false,
        promptOnConflict: false,
        syncTargetWps: true,
        syncTargetCraft: false,
        syncMapping: "{}",
      },
      zotero: {
        ItemTypes: { getName: () => "journalArticle" },
      },
    });
    resetMapping();
  });

  afterEach(function () {
    const proto = WpsMcpClient.prototype as any;
    for (const name of STUBBED) proto[name] = originals[name];
    resetMapping();
    globals?.restore();
  });

  it("aborts instead of overwriting when the remote state cannot be read", async function () {
    seedMappedEntry();
    (WpsMcpClient.prototype as any).listNotes = async () => [{ note_id: "N1" }];
    (WpsMcpClient.prototype as any).getNoteInfo = async () => {
      throw new Error("connection reset");
    };

    const result = await syncItem(makeItem("ITEMKEY1"), {
      include: NO_CONTENT,
    });

    expect(result.success).to.equal(false);
    expect(result.errorCode).to.equal("REMOTE_CHECK_FAILED");
    expect(calls.replaceZoteroRegion).to.equal(undefined);
    expect(calls.createNote).to.equal(undefined);
    const entry = getMappedEntry("ITEMKEY1")!;
    expect(entry.wpsContentHash).to.equal("oldhash");
    expect(entry.noteModified).to.equal("100");
  });

  it("keeps every baseline untouched when the user skips a conflict", async function () {
    seedMappedEntry();
    (WpsMcpClient.prototype as any).listNotes = async () => [{ note_id: "N1" }];
    globals.prefs.set("promptOnConflict", true);

    const result = await syncItem(makeItem("ITEMKEY1"), {
      include: NO_CONTENT,
      onConflict: async () => "skip",
    });

    expect(result.success).to.equal(true);
    const entry = getMappedEntry("ITEMKEY1")!;
    // 旧行为会把 noteModified 对齐到 300，让未解决的冲突在下一轮退化成可覆盖
    expect(entry.noteModified).to.equal("100");
    expect(entry.itemModified).to.equal("2025-01-01T00:00:00.000Z");
    expect(entry.wpsContentHash).to.equal("oldhash");
  });

  it("does not commit a full content baseline when tags fail", async function () {
    (WpsMcpClient.prototype as any).addNoteTags = async () => {
      throw new Error("tag api down");
    };

    const result = await syncItem(makeItem("NEWKEY1"), {
      include: NO_CONTENT,
      addTags: ["Zotero"],
    });

    expect(result.success).to.equal(true);
    expect(result.partialWarning).to.include("标签");
    const entry = getAllMappings()["1:NEWKEY1"];
    expect(entry.noteId).to.equal("N9");
    expect(entry.wpsContentHash).to.equal(undefined);
    expect(entry.noteModified).to.equal("300");
  });

  it("registers a freshly created note id even if the sync later fails", async function () {
    (WpsMcpClient.prototype as any).getNoteOutline = async () => {
      throw new Error("outline unavailable");
    };

    const result = await syncItem(makeItem("NEWKEY2"), {
      include: NO_CONTENT,
    });

    expect(result.success).to.equal(false);
    const entry = getAllMappings()["1:NEWKEY2"];
    expect(entry.noteId).to.equal("N9");
    expect(entry.lastSuccess).to.equal(false);
  });

  it("clears only the WPS side of a dual-target mapping", async function () {
    recordSyncResult("DUALKEY1", {
      success: true,
      noteId: "N1",
      noteUrl: "u1",
      craftDocId: "C1",
      craftNoteUrl: "cu1",
      craftContentHash: "chash",
    });

    clearTargetMapping("DUALKEY1", "wps");
    let entry = getAllMappings()["1:DUALKEY1"];
    expect(entry.noteId).to.equal(undefined);
    expect(entry.craftDocId).to.equal("C1");
    expect(entry.craftContentHash).to.equal("chash");

    clearTargetMapping("DUALKEY1", "craft");
    entry = getAllMappings()["1:DUALKEY1"];
    expect(entry).to.equal(undefined);
  });
});
