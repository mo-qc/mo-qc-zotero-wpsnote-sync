import { expect } from "chai";
import { CraftClient } from "../src/modules/craftClient";
import { syncItemCraft } from "../src/modules/craftSync";
import {
  recordSyncResult,
  removeMappedNote,
  getAllMappings,
  mappingKeyFor,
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
    title: "Shared Title",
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

describe("craft search fallback ownership", function () {
  let globals: TestGlobals;
  const originals: Record<string, any> = {};
  const STUBBED = [
    "probeGet",
    "searchDocuments",
    "createDocuments",
    "fetchBlocks",
    "insertBlocks",
    "deleteBlocks",
  ];
  let calls: Record<string, number>;

  beforeEach(function () {
    calls = {};
    const proto = CraftClient.prototype as any;
    for (const name of STUBBED) {
      originals[name] = proto[name];
      proto[name] = async () => {
        calls[name] = (calls[name] || 0) + 1;
        if (name === "probeGet") return { status: 200 };
        if (name === "searchDocuments") {
          return { items: [{ id: "OTHER-DOC", title: "Shared Title" }] };
        }
        if (name === "createDocuments") {
          return { items: [{ id: "NEW-DOC" }] };
        }
        // 后续写入细节与本次断言无关，直接中止流程
        throw new Error("stop here");
      };
    }
    globals = installTestGlobals({
      prefs: {
        craftApiLink: "https://example.test/api/v1",
        craftApiToken: "test-token",
        syncMapping: "{}",
        updateExisting: true,
        incrementalSync: false,
        craftArchiveByTag: false,
      },
      zotero: { ItemTypes: { getName: () => "journalArticle" } },
    });
    for (const key of Object.keys(getAllMappings())) removeMappedNote(key);
  });

  afterEach(function () {
    const proto = CraftClient.prototype as any;
    for (const name of STUBBED) proto[name] = originals[name];
    for (const key of Object.keys(getAllMappings())) removeMappedNote(key);
    globals?.restore();
  });

  it("uses an explicitly mapped Craft target instead of the legacy Extra id", async function () {
    const item = makeItem("EXPLICIT1");
    const extra = "ZWS-Craft-Id: LEGACY-EXTRA-DOC";
    item.setField("extra", extra);
    recordSyncResult(mappingKeyFor({ key: item.key, libraryID: 1 }), {
      success: true,
      noteId: "WPS-ONLY-MAPPING",
    });
    const observedIds: string[] = [];
    const proto = CraftClient.prototype as any;
    proto.listDocuments = async () => ({ items: [] });
    proto.fetchBlocks = async (id: string) => {
      observedIds.push(id);
      throw new Error("stop after target lookup");
    };

    await syncItemCraft(item, {
      include: NO_CONTENT,
      bodyTemplate: "{{#if hasAnnotations}}<p>x</p>{{/if}}",
    });

    expect(observedIds[0]).to.equal("LEGACY-EXTRA-DOC");
    expect(item.getField("extra")).to.equal(extra);
  });

  it("restores the legacy Extra target when no explicit per-item target exists", async function () {
    const item = makeItem("LEGACY001");
    item.setField("extra", "ZWS-Craft-Id: LEGACY-EXTRA-DOC");
    const observedIds: string[] = [];
    const proto = CraftClient.prototype as any;
    proto.listDocuments = async () => ({ items: [] });
    proto.fetchBlocks = async (id: string) => {
      observedIds.push(id);
      throw new Error("stop after target lookup");
    };

    await syncItemCraft(item, {
      include: NO_CONTENT,
      bodyTemplate: "{{#if hasAnnotations}}<p>x</p>{{/if}}",
    });

    expect(observedIds[0]).to.equal("LEGACY-EXTRA-DOC");
  });

  it("never adopts a document already mapped to another item", async function () {
    const item = makeItem("SELFKEY1");
    // 另一篇文献已经占用 OTHER-DOC；旧代码用裸 key 比较，永远判不中归属
    recordSyncResult(mappingKeyFor({ key: "OTHERKEY", libraryID: 1 }), {
      success: true,
      craftDocId: "OTHER-DOC",
    });

    const result = await syncItemCraft(item, {
      include: NO_CONTENT,
      // 空正文模板：本用例只关心搜索兜底的归属判定，
      // 避免语义 XML → Craft Markdown 转换在 Node 下需要 DOMParser
      bodyTemplate: "{{#if hasAnnotations}}<p>x</p>{{/if}}",
    });

    expect(calls.createDocuments).to.equal(1);
    expect(result.noteId).to.not.equal("OTHER-DOC");
  });
});
