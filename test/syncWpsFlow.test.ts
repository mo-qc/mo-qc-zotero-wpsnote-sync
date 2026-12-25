import { expect } from "chai";
import { McpError, WpsMcpClient } from "../src/modules/wpsMcpClient";
import { syncItem } from "../src/modules/syncEngine";
import {
  assertCommit,
  authorizeRemoteReview,
  remoteSurfaceValidator,
  savePreview,
} from "../src/modules/analysis/previewStore";
import {
  bindRemoteTarget,
  prepareRemoteLayoutPayload,
} from "../src/modules/pko/layout/payload";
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
    "initialize",
    "extractMarkerBlockId",
    "readNoteFull",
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
          case "readNoteFull":
            return "<p id='b1'></p>";
          case "extractMarkerBlockId":
            return undefined;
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

  it("marks marker insertion failure incomplete and preserves the previous content baseline", async function () {
    seedMappedEntry();
    (WpsMcpClient.prototype as any).listNotes = async () => [{ note_id: "N1" }];
    (WpsMcpClient.prototype as any).getNoteInfo = async () => ({
      updateTime: "100",
    });
    (WpsMcpClient.prototype as any).appendMarkerBlock = async () => undefined;
    (WpsMcpClient.prototype as any).replaceZoteroRegion = async (
      _noteId: string,
      _xml: string,
      _phrase: string,
      _markerXml: string,
      _outline: unknown,
      _requireMarker: boolean,
      beforeFirstWrite: () => Promise<void>,
    ) => {
      await beforeFirstWrite();
      throw new Error("marker insertion failed");
    };
    const result = await syncItem(makeItem("ITEMKEY1"), {
      include: NO_CONTENT,
    });
    expect(result.success).to.equal(false);
    expect(result.error).to.include("SYNC_INCOMPLETE");
    const entry = getMappedEntry("ITEMKEY1")!;
    expect(entry.wpsContentHash).to.equal("oldhash");
    expect(entry.lastSuccess).to.equal(false);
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

  it("does not replay a create whose result was lost", async function () {
    const proto = WpsMcpClient.prototype as any;
    proto.createNote = async () => {
      calls.createNote = (calls.createNote || 0) + 1;
      throw new Error("connection lost after create");
    };
    const item = makeItem("UNKNOWN1");
    const first = await syncItem(item, { include: NO_CONTENT });
    const second = await syncItem(item, { include: NO_CONTENT });
    expect(first.outcome).to.equal("unknown");
    expect(second.outcome).to.equal("unknown");
    expect(calls.createNote).to.equal(1);
  });

  it("keeps the original association until a confirmed replacement finishes", async function () {
    seedMappedEntry();
    const proto = WpsMcpClient.prototype;
    proto.readNote = async () => {
      throw new McpError({ code: 4018000001, message: "Access rejected" });
    };
    const successOutline = proto.getNoteOutline;
    const item = makeItem("ITEMKEY1");
    const options = {
      include: NO_CONTENT,
      endpoint: "http://127.0.0.1:0/replacement",
    };
    const denied = await syncItem(item, {
      ...options,
      confirmWpsReplacement: async () => false,
    });
    expect(denied.errorCode).to.equal("WPS_DESTINATION_UNAVAILABLE");
    expect(calls.createNote).to.equal(undefined);

    proto.getNoteOutline = async () => {
      throw new Error("Interrupted");
    };
    const interrupted = await syncItem(item, {
      ...options,
      confirmWpsReplacement: async () => true,
    });
    expect(interrupted.outcome).to.equal("unknown");
    expect(getMappedEntry("ITEMKEY1")?.noteId).to.equal("N1");
    expect(getMappedEntry("ITEMKEY1")?.wpsPending?.documentId).to.equal("N9");

    proto.getNoteOutline = successOutline;
    const resumed = await syncItem(item, options);
    expect(resumed.success).to.equal(true);
    expect(calls.createNote).to.equal(1);
    expect(getMappedEntry("ITEMKEY1")?.noteId).to.equal("N9");
    expect(getMappedEntry("ITEMKEY1")?.wpsPending).to.equal(undefined);
    expect(item.getField("extra")).to.include("ZWS-Note-Id: N9");
  });

  describe("审批链路首写前最后复核", function () {
    async function prepareGrant(
      item: any,
      validateTarget?: (surface?: string) => Promise<void>,
      targetId?: string,
    ) {
      const body = await prepareRemoteLayoutPayload(
        {
          pkoId: `1:${item.key}`,
          composeDigest: "tree",
          profileId: "native-v1",
          surfaces: {
            craft: { surface: "craft", diagnostics: [], blocks: [] },
            wps: {
              surface: "wps",
              diagnostics: [],
              blocks: [
                {
                  layer: "L2",
                  role: "title",
                  idempotencyKey: "title",
                  markdown: "# Demo Paper",
                },
              ],
            },
            zotero: { surface: "zotero", diagnostics: [], blocks: [] },
          },
        },
        "wps",
      );
      const preview = await savePreview({
        libraryID: 1,
        itemIds: [item.id],
        markdown: "review",
        quotes: [],
        compose: {
          pkoId: `1:${item.key}`,
          payloadDigest: "tree",
          slots: [],
          remoteLayoutDigests: { wps: body.digest },
          remoteTargetIds:
            targetId === undefined ? undefined : { wps: targetId },
        },
      });
      const approved = await assertCommit(preview.id, preview);
      return authorizeRemoteReview(
        approved,
        item,
        [targetId === undefined ? body : bindRemoteTarget(body, targetId)],
        validateTarget as any,
        targetId === undefined ? undefined : { wps: targetId },
      );
    }

    it("审批时选定的 WPS 笔记与实际映射不同时零写入", async function () {
      seedMappedEntry();
      const item = makeItem("ITEMKEY1");
      const grant = await prepareGrant(item, undefined, "OTHER-NOTE");
      const result = await syncItem(item, {
        include: NO_CONTENT,
        remoteReview: grant,
      });
      expect(result.success).to.equal(false);
      expect(String(result.error)).to.include("WPS destination changed");
      expect(calls.createNote).to.equal(undefined);
      expect(calls.editBlock).to.equal(undefined);
      expect(calls.replaceZoteroRegion).to.equal(undefined);
    });

    it("新建路径在 createNote 前重验目标，失效则零写退出", async function () {
      const item = makeItem("LASTMILE1");
      const events: string[] = [];
      const grant = await prepareGrant(item, async (surface) => {
        events.push(`validate:${surface ?? "all"}`);
      });
      const origCreate = (WpsMcpClient.prototype as any).createNote;
      (WpsMcpClient.prototype as any).createNote = async function (
        ...args: any[]
      ) {
        events.push("createNote");
        return origCreate.apply(this, args);
      };
      try {
        const result = await syncItem(item, {
          include: NO_CONTENT,
          remoteReview: grant,
        });
        expect(result.success).to.equal(true);
        // 消费许可的逐端复核之后，紧贴首个写请求（createNote）前还有一次重验
        const createIdx = events.indexOf("createNote");
        const lastValidateBefore = events
          .slice(0, createIdx)
          .lastIndexOf("validate:wps");
        expect(createIdx).to.be.at.least(1);
        expect(lastValidateBefore).to.be.greaterThan(0);
      } finally {
        (WpsMcpClient.prototype as any).createNote = origCreate;
      }
    });

    it("新建路径目标复核失败时不创建任何笔记", async function () {
      const item = makeItem("LASTMILE2");
      let checks = 0;
      const grant = await prepareGrant(item, async () => {
        checks++;
        if (checks >= 3) throw new Error("destination changed");
      });
      const result = await syncItem(item, {
        include: NO_CONTENT,
        remoteReview: grant,
      });
      expect(result.success).to.equal(false);
      expect(String(result.error)).to.include("destination changed");
      expect(calls.createNote).to.equal(undefined);
      expect(calls.editBlock).to.equal(undefined);
    });

    it("新建笔记返回后审批失效时不写正文块", async function () {
      const item = makeItem("LASTMILE3");
      let checks = 0;
      const grant = await prepareGrant(item, async () => {
        checks++;
        if (calls.createNote)
          throw new Error("destination changed after create");
      });
      const result = await syncItem(item, {
        include: NO_CONTENT,
        remoteReview: grant,
      });
      expect(result.success).to.equal(false);
      expect(String(result.error)).to.include(
        "destination changed after create",
      );
      expect(calls.createNote).to.equal(1);
      expect(calls.editBlock).to.equal(undefined);
      expect(calls.appendMarkerBlock).to.equal(undefined);
      expect(getMappedEntry("1:LASTMILE3")?.noteId).to.equal("N9");
      expect(getMappedEntry("1:LASTMILE3")?.lastSuccess).to.equal(false);
    });

    it("覆盖路径在 replaceZoteroRegion 前重验目标，失效则零写退出", async function () {
      seedMappedEntry();
      (WpsMcpClient.prototype as any).listNotes = async () => [
        { note_id: "N1" },
      ];
      const item = makeItem("ITEMKEY1");
      let checks = 0;
      const grant = await prepareGrant(item, async () => {
        checks++;
        if (checks >= 3) throw new Error("destination changed");
      });
      const result = await syncItem(item, {
        include: NO_CONTENT,
        remoteReview: grant,
      });
      expect(result.success).to.equal(false);
      expect(String(result.error)).to.include("destination changed");
      expect(calls.replaceZoteroRegion).to.equal(undefined);
      expect(calls.editBlock).to.equal(undefined);
    });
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
