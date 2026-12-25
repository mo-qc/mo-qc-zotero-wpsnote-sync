import { expect } from "chai";
import {
  computeContentHash,
  partitionFingerprint,
  syncItemCraft,
} from "../src/modules/craftSync";
import {
  captureAnalysisSyncTarget,
  resolveAnalysisCraftTarget,
  syncItem,
} from "../src/modules/syncEngine";
import { prepareCraftLibraryIntent } from "../src/modules/craftLibrary";
import {
  assertCommit,
  authorizeRemoteReview,
  savePreview,
  takeRemoteReview,
  remoteSurfaceValidator,
  clearPreviews,
} from "../src/modules/analysis/previewStore";
import {
  bindRemoteTarget,
  prepareRemoteLayoutPayload,
} from "../src/modules/pko/layout/payload";
import { PARTITION_PHRASE } from "../src/utils/partition";
import {
  getAllMappings,
  recordSyncResult,
  removeMappedNote,
} from "../src/modules/syncMapping";
import { installTestGlobals } from "./testGlobals";
import { getPref, setPref } from "../src/utils/prefs";
import { parseCraftTemplates } from "../src/utils/craftLayout";
import type { layout } from "../src/modules/pko/layout";
import type { CraftBlock } from "../src/modules/craftClient";
import { isCraftPipeTable, splitTopLevelBlocks } from "../src/utils/blockDiff";

const link = "https://example.invalid/api/v1";

function makeItem() {
  const fields: Record<string, string> = {
    title: "Envelope Paper",
    dateModified: "2026-01-01T00:00:00Z",
    extra: "",
  };
  return {
    key: "CRAFTENV1",
    id: 99,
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

const NO_CONTENT = {
  includeAbstract: false,
  includeAttachments: false,
  includeAnnotations: false,
  includeTags: false,
  includeNotes: false,
};

async function prepareGrant(item: any, paragraphs: string[] = []) {
  const plan: ReturnType<typeof layout> = {
    pkoId: `1:${item.key}`,
    composeDigest: "compose-env",
    profileId: "native-v1",
    surfaces: {
      craft: {
        surface: "craft",
        diagnostics: [],
        blocks: [
          {
            layer: "L2" as const,
            role: "title",
            idempotencyKey: `1:${item.key}:title:craft`,
            markdown: "# Envelope Paper",
          },
          ...paragraphs.map((markdown, index) => ({
            layer: "L2" as const,
            role: "paragraph" as const,
            idempotencyKey: `1:${item.key}:paragraph:${index}:craft`,
            markdown,
          })),
        ],
      },
      wps: { surface: "wps", diagnostics: [], blocks: [] },
      zotero: { surface: "zotero", diagnostics: [], blocks: [] },
    },
  };
  const body = await prepareRemoteLayoutPayload(plan, "craft");
  const preview = await savePreview({
    libraryID: 1,
    itemIds: [item.id],
    markdown: "review",
    quotes: [],
    compose: {
      pkoId: plan.pkoId,
      payloadDigest: plan.composeDigest,
      slots: [],
      remoteLayoutDigests: { craft: body.digest },
    },
  });
  const approved = await assertCommit(preview.id, preview);
  const grant = authorizeRemoteReview(approved, item, [body]);
  const [released] = await takeRemoteReview(grant, item, ["craft"]);
  return released;
}

const originalFetch = globalThis.fetch;

describe("craftSync approved readback envelope", function () {
  let originalAddon: any;
  let globals: ReturnType<typeof installTestGlobals>;

  beforeEach(function () {
    originalAddon = (globalThis as any).addon;
    (globalThis as any).addon = {
      data: {
        locale: {
          current: {
            formatMessagesSync: (msgs: Array<{ id: string }>) =>
              msgs.map(() => ({ value: null, attributes: null })),
          },
        },
      },
    };
    globals = installTestGlobals({
      prefs: {
        craftApiLink: link,
        craftApiToken: "fixture-token",
        updateExisting: false,
        incrementalSync: false,
        craftArchiveByTag: false,
      },
      zotero: {
        HTTP: { request: async () => ({}) },
        ItemTypes: { getName: () => "journalArticle" },
        log: () => {},
      },
    });
  });

  afterEach(function () {
    globalThis.fetch = originalFetch;
    (globalThis as any).addon = originalAddon;
    removeMappedNote("1:CRAFTENV1");
    clearPreviews();
    globals.restore();
  });

  it("uses saved Craft templates in ordinary sync and preserves the user partition", async function () {
    const config = parseCraftTemplates("");
    config.enabled = true;
    const template = config.templates[0];
    template.accent = "forest";
    template.modules.forEach((m) => {
      m.enabled = m.id === "details";
    });
    template.modules.find((m) => m.id === "details")!.heading = "自定义信息";
    setPref("craftTemplatesJson", JSON.stringify(config));
    const content: CraftBlock[] = [];
    globalThis.fetch = async (url, init) => {
      const u = new URL(String(url));
      if (u.pathname.endsWith("/documents") && init?.method === "POST") {
        return Response.json({ items: [{ id: "template-doc" }] });
      }
      if (u.pathname.endsWith("/blocks")) {
        if (init?.method === "POST") {
          const markdown = JSON.parse(String(init.body)).blocks[0].markdown;
          const items = splitTopLevelBlocks(markdown).map(
            (markdown, index) => ({
              id: `template-${content.length + index}`,
              markdown,
              ...(isCraftPipeTable(markdown)
                ? { type: "table", tableFormatting: { headerRow: false } }
                : {}),
            }),
          );
          content.push(...items);
          return Response.json({ items });
        }
        if (init?.method === "PUT") {
          const [{ id, tableFormatting }] = JSON.parse(
            String(init.body),
          ).blocks;
          const table = content.find((block) => block.id === id)!;
          table.tableFormatting = tableFormatting;
          return Response.json({ items: [table] });
        }
        return Response.json({ id: u.searchParams.get("id"), content });
      }
      return Response.json({ items: [] });
    };
    const result = await syncItemCraft(makeItem(), { include: NO_CONTENT });
    expect(result.success, result.error).to.equal(true);
    const body = content
      .slice(0, -1)
      .map((block) => block.markdown)
      .join("\n\n");
    expect(body).to.include("自定义信息").and.include('color="#d6f5f0"');
    expect(body).not.to.match(/^# <highlight/m);
    expect(content.at(-1)?.markdown).to.include(PARTITION_PHRASE);
    expect(
      content.find((block) => block.type === "table")?.tableFormatting,
    ).to.deep.equal({ headerRow: true });
    expect(getAllMappings()["1:CRAFTENV1"].craftDocId).to.equal("template-doc");
  });

  it("keeps Craft document sync independent when indexing is not requested", async function () {
    const item = makeItem();
    setPref("craftPendingWrites", "{}");
    item.setField("url", "https://example.org/paper_a?x=1&y=2");
    setPref("syncTargetWps", false);
    setPref("syncTargetCraft", true);
    setPref("craftLibraryEnabled", true);
    setPref("craftLibraryCollectionId", "collection1");
    setPref(
      "craftLibraryFields",
      JSON.stringify({ identity: "zid", detailUrl: "link" }),
    );
    const config = parseCraftTemplates("");
    config.enabled = true;
    config.templates[0].modules.forEach((module) => {
      module.enabled = module.id === "details";
    });
    setPref("craftTemplatesJson", JSON.stringify(config));

    const content: CraftBlock[] = [];
    let documentCreates = 0;
    globalThis.fetch = async (url, init) => {
      const request = new URL(String(url));
      const method = String(init?.method || "GET");
      if (request.pathname.endsWith("/connection"))
        return Response.json({ space: { id: "space1" } });
      if (request.pathname.endsWith("/internal-links"))
        return Response.json({});
      if (request.pathname.endsWith("/documents")) {
        if (method === "POST") {
          documentCreates++;
          return Response.json({ items: [{ id: "direct-doc" }] });
        }
        return Response.json({ items: [] });
      }
      if (request.pathname.endsWith("/blocks")) {
        if (method === "POST") {
          const markdown = JSON.parse(String(init?.body)).blocks[0].markdown;
          const blocks = splitTopLevelBlocks(markdown).map((part, index) => ({
            id: `direct-${content.length + index}`,
            markdown: part,
            ...(isCraftPipeTable(part)
              ? { type: "table", tableFormatting: { headerRow: false } }
              : {}),
          }));
          content.push(...blocks);
          return Response.json({ items: blocks });
        }
        if (method === "PUT") {
          const [{ id, tableFormatting }] = JSON.parse(
            String(init?.body),
          ).blocks;
          const table = content.find((block) => block.id === id)!;
          table.tableFormatting = tableFormatting;
          return Response.json({ items: [table] });
        }
        const readback = content.map((block) => ({
          ...block,
          ...(block.type === "table"
            ? {
                markdown: block.markdown.replace(
                  /https?:\/\/[^ \n|]+/g,
                  (url) => {
                    const normalized = url.replaceAll("\\", "\\\\");
                    return `[${normalized}](${normalized})`;
                  },
                ),
              }
            : {}),
        }));
        return Response.json({
          id: request.searchParams.get("id"),
          content: readback,
        });
      }
      return Response.json({});
    };

    const result = await syncItem(item, {
      include: NO_CONTENT,
      directCraft: true,
      indexCraft: false,
      incrementalSync: false,
    });

    expect(result.success, result.error).to.equal(true);
    expect(result.noteId).to.equal("direct-doc");
    expect(result.partialWarning).to.equal(undefined);
    expect(result.craftLibrary).to.equal(undefined);
    expect(documentCreates).to.equal(1);
    expect(
      content.some((block) => block.markdown.includes(PARTITION_PHRASE)),
    ).to.equal(true);
  });

  it("rebuilds an ambiguous ordinary update only after confirmation and reread", async function () {
    const item = makeItem();
    const config = parseCraftTemplates("");
    config.enabled = true;
    config.templates[0].modules.forEach((module) => {
      module.enabled = module.id === "details";
      if (module.enabled) module.heading = "Recovered managed body";
    });
    setPref("craftTemplatesJson", JSON.stringify(config));
    const old = { id: "old", markdown: "Last verified body" };
    const current = { id: "old", markdown: "Partially changed body" };
    const marker = { id: "marker", markdown: PARTITION_PHRASE };
    const user = { id: "user", markdown: "User notes" };
    const blocks: CraftBlock[] = [current, marker, user];
    recordSyncResult("1:CRAFTENV1", {
      target: "craft",
      success: true,
      craftDocId: "document",
      markerBlockId: marker.id,
      craftOwnership: partitionFingerprint([old]),
    });
    setPref(
      "craftPendingWrites",
      JSON.stringify({
        "1:CRAFTENV1": {
          scope: computeContentHash(link),
          bodyHash: "older-source",
          phase: "updating",
          approved: false,
          docId: "document",
          anchorId: marker.id,
          originalOwnership: partitionFingerprint([old]),
          expectedMarkdown: "Older body",
        },
      }),
    );
    let writes = 0;
    globalThis.fetch = async (url, init) => {
      const path = new URL(String(url)).pathname;
      if (path.endsWith("/connection"))
        return Response.json({ space: { id: "space1" } });
      if (path.endsWith("/documents")) return Response.json({ items: [] });
      if (!path.endsWith("/blocks")) return Response.json({});
      if (init?.method === "POST") {
        writes++;
        const { blocks: payload, position } = JSON.parse(String(init.body));
        const inserted = splitTopLevelBlocks(payload[0].markdown).map(
          (markdown, index) => ({
            id: `new-${index}`,
            markdown,
            ...(isCraftPipeTable(markdown)
              ? { type: "table", tableFormatting: { headerRow: false } }
              : {}),
          }),
        );
        const index = blocks.findIndex(
          (block) => block.id === position.siblingId,
        );
        blocks.splice(index, 0, ...inserted);
        return Response.json({ items: inserted });
      }
      if (init?.method === "DELETE") {
        writes++;
        const { blockIds } = JSON.parse(String(init.body));
        for (const id of blockIds)
          blocks.splice(
            blocks.findIndex((block) => block.id === id),
            1,
          );
        return Response.json({ items: blockIds });
      }
      if (init?.method === "PUT") {
        writes++;
        const [{ id, tableFormatting }] = JSON.parse(String(init.body)).blocks;
        const table = blocks.find((block) => block.id === id)!;
        table.tableFormatting = tableFormatting;
        return Response.json({ items: [table] });
      }
      return Response.json({ id: "document", content: blocks });
    };
    const options = {
      updateExisting: true,
      include: NO_CONTENT,
    };
    const declined = await syncItemCraft(item, {
      ...options,
      confirmCraftRecovery: async () => false,
    });
    expect(declined.errorCode, declined.error).to.equal("CRAFT_PENDING_WRITE");
    const drifted = await syncItemCraft(item, {
      ...options,
      confirmCraftRecovery: async () => {
        current.markdown = "Another remote edit";
        return true;
      },
    });
    expect(drifted.errorCode).to.equal("CRAFT_OWNERSHIP_CONFLICT");
    expect(writes).to.equal(0);

    const recovered = await syncItemCraft(item, {
      ...options,
      confirmCraftRecovery: async () => true,
    });
    expect(recovered.success, recovered.error).to.equal(true);
    expect(
      blocks.some((block) => block.markdown.includes("Recovered managed body")),
    ).to.equal(true);
    expect(blocks.slice(-2)).to.deep.equal([marker, user]);
    expect(getPref("craftPendingWrites")).to.equal("{}");
  });

  it("binds a reauthoring envelope from verified readback IDs after strict compare", async function () {
    const item = makeItem();
    const review = await prepareGrant(item);
    let insertCalls = 0;
    let fetchCalls = 0;
    const posts: Array<Record<string, unknown>> = [];
    globalThis.fetch = async (url, init) => {
      const u = new URL(String(url));
      const method = String(init?.method || "GET");
      if (u.pathname === "/api/v1/connection") {
        return Response.json({ space: { id: "space1" } });
      }
      if (u.pathname === "/api/v1/internal-links") {
        return Response.json({});
      }
      if (u.pathname === "/api/v1/documents") {
        if (method === "GET") return Response.json({ items: [] });
        posts.push(JSON.parse(String(init?.body)));
        return Response.json({
          items: [
            {
              id: "doc1",
              title: "Envelope Paper",
              clickableLink:
                "craftdocs://open?spaceId=space1&documentId=editor1",
            },
          ],
        });
      }
      if (u.pathname === "/api/v1/blocks") {
        if (method === "GET") {
          fetchCalls += 1;
          // 第 1 次：replaceDocumentContent 初始读取（空文档）
          // 第 2 次：写后验证回读（正文块 + 分区锚点）
          return Response.json({
            id: u.searchParams.get("id"),
            content:
              fetchCalls === 1
                ? []
                : [
                    {
                      id: "b1",
                      markdown: "# Envelope Paper",
                    },
                    ...(insertCalls > 1
                      ? [
                          {
                            id: "m1",
                            markdown: `✍️ ${PARTITION_PHRASE}（Zotero 同步不会覆盖此区域）`,
                          },
                        ]
                      : []),
                  ],
          });
        }
        if (method === "POST") {
          insertCalls += 1;
          const parsed = JSON.parse(String(init?.body));
          const md = parsed?.blocks?.[0]?.markdown || "";
          return Response.json({
            items: [
              insertCalls === 1
                ? { id: "b1", markdown: md }
                : { id: "m1", markdown: md },
            ],
          });
        }
      }
      return Response.json({});
    };

    const result = await syncItemCraft(item, { include: NO_CONTENT }, review);
    expect(result.success, result.error).to.equal(true);
    expect(result.noteUrl).to.equal(
      "craftdocs://open?spaceId=space1&documentId=editor1",
    );
    expect(item.getField("extra")).to.equal("");
    expect(insertCalls).to.equal(2);
    const envelope = result.craftEnvelope;
    expect(envelope).to.exist;
    expect(envelope!.surfaces).to.deep.equal(["craft"]);
    expect(envelope!.blockMap).to.deep.equal({
      "1:CRAFTENV1:title:craft": "b1",
    });
    expect(envelope!.zones).to.deep.equal({
      syncStart: 0,
      anchor: 1,
      userStart: 2,
    });
    expect(envelope!.writerTag).to.equal("zws-craft-sync");
    // 信封同时进入映射基准，供后续再加工定位受管块
    const entry = getAllMappings()["1:CRAFTENV1"];
    expect(entry?.craftEnvelope?.blockMap).to.deep.equal({
      "1:CRAFTENV1:title:craft": "b1",
    });
  });

  it("recovers an acknowledged document with a lost body response without reinserting", async function () {
    const item = makeItem();
    const review = await prepareGrant(item);
    let creates = 0;
    let inserts = 0;
    const content: Array<{ id: string; markdown: string }> = [];
    globalThis.fetch = async (url, init) => {
      const u = new URL(String(url));
      if (u.pathname.endsWith("/documents") && init?.method === "POST") {
        creates++;
        return Response.json({ items: [{ id: "doc1" }] });
      }
      if (u.pathname.endsWith("/blocks")) {
        if (init?.method === "POST") {
          const markdown = JSON.parse(String(init.body)).blocks[0].markdown;
          const block = { id: `b${++inserts}`, markdown };
          content.push(block);
          if (inserts === 1) return new Response(null, { status: 502 });
          return Response.json({ items: [block] });
        }
        return Response.json({ id: u.searchParams.get("id"), content });
      }
      return Response.json({ items: [] });
    };
    const first = await syncItemCraft(item, { include: NO_CONTENT }, review);
    expect(first.success).to.equal(false);
    expect(JSON.parse(getPref("craftPendingWrites"))["1:CRAFTENV1"]).to.include(
      { phase: "body", docId: "doc1" },
    );
    const second = await syncItemCraft(
      item,
      { include: NO_CONTENT },
      await prepareGrant(item),
    );
    expect(second.success, second.error).to.equal(true);
    expect(creates).to.equal(1);
    expect(inserts).to.equal(2);
    expect(JSON.parse(getPref("craftPendingWrites"))).to.deep.equal({});
  });

  it("does not repeat document creation when the first response is lost", async function () {
    let creates = 0;
    globalThis.fetch = async (url, init) => {
      if (
        new URL(String(url)).pathname.endsWith("/documents") &&
        init?.method === "POST"
      ) {
        creates++;
        return new Response(null, { status: 502 });
      }
      return Response.json({ items: [] });
    };
    const item = makeItem();
    expect(
      (await syncItemCraft(item, { include: NO_CONTENT })).success,
    ).to.equal(false);
    const retry = await syncItemCraft(item, { include: NO_CONTENT });
    expect(retry.errorCode).to.equal("CRAFT_PENDING_WRITE");
    expect(creates).to.equal(1);
    expect(getAllMappings()["1:CRAFTENV1"]?.craftDocId).to.equal(undefined);
  });

  it("revalidates a newly created destination after the create request before writing content", async function () {
    const item = makeItem();
    let checks = 0;
    const body = await prepareRemoteLayoutPayload(
      {
        pkoId: `1:${item.key}`,
        composeDigest: "compose-env",
        profileId: "native-v1",
        surfaces: {
          craft: {
            surface: "craft",
            diagnostics: [],
            blocks: [
              {
                layer: "L2" as const,
                role: "title",
                idempotencyKey: "title",
                markdown: "# Envelope Paper",
              },
            ],
          },
          wps: { surface: "wps", diagnostics: [], blocks: [] },
          zotero: { surface: "zotero", diagnostics: [], blocks: [] },
        },
      },
      "craft",
    );
    const preview = await savePreview({
      libraryID: 1,
      itemIds: [item.id],
      markdown: "review",
      quotes: [],
      compose: {
        pkoId: `1:${item.key}`,
        payloadDigest: "compose-env",
        slots: [],
        remoteLayoutDigests: { craft: body.digest },
      },
    });
    const approved = await assertCommit(preview.id, preview);
    const grant = authorizeRemoteReview(approved, item, [body], async () => {
      checks += 1;
      if (checks >= 4)
        throw new Error("Craft destination changed; review again");
    });
    const [released] = await takeRemoteReview(grant, item, ["craft"]);
    const validateAtWrite = remoteSurfaceValidator(released, "craft");
    let creates = 0;
    let blockWrites = 0;
    globalThis.fetch = async (url, init) => {
      const u = new URL(String(url));
      const method = String(init?.method || "GET");
      if (u.pathname === "/api/v1/connection")
        return Response.json({ space: { id: "space1" } });
      if (u.pathname === "/api/v1/internal-links") return Response.json({});
      if (u.pathname === "/api/v1/documents" && method === "GET")
        return Response.json({ items: [] });
      if (u.pathname === "/api/v1/documents" && method === "POST") {
        creates += 1;
        return Response.json({
          items: [{ id: "new-doc", title: "Envelope Paper" }],
        });
      }
      if (u.pathname === "/api/v1/blocks" && method === "POST") {
        blockWrites += 1;
        return Response.json({
          items: [{ id: `b${blockWrites}`, markdown: "# Envelope Paper" }],
        });
      }
      return Response.json({ content: [] });
    };

    const result = await syncItemCraft(
      item,
      { include: NO_CONTENT },
      released,
      validateAtWrite,
    );
    expect(result.success).to.equal(false);
    expect(creates).to.equal(1);
    expect(blockWrites).to.equal(0);
    expect(getAllMappings()["1:CRAFTENV1"]?.craftDocId).to.equal(undefined);
    expect(JSON.parse(getPref("craftPendingWrites"))["1:CRAFTENV1"]).to.include(
      {
        docId: "new-doc",
        phase: "empty",
      },
    );
    expect(getAllMappings()["1:CRAFTENV1"]?.lastSuccess).to.equal(false);
  });

  for (const scenario of [
    {
      name: "finalizes Craft's standalone bracket normalization",
      approved: "\\[object Promise\\]",
      actual: "[object Promise]",
      success: true,
    },
    {
      name: "recovers a marker journal without recreating the document or body",
      approved: "\\[object Promise\\]",
      actual: "[object Promise]",
      success: true,
      recover: true,
    },
    {
      name: "accepts unescaped numeric citations outside inline formulas",
      approved: "Study \\[1–3, 5\\]; $\\[2\\]$.",
      actual: "Study [1–3, 5]; $\\[2\\]$.",
      success: true,
    },
    {
      name: "accepts Craft removing an orphan citation escape but preserves adjacent math",
      approved: "Research \\[1–3,5– continued $\\left[1\\right]$.",
      actual: "Research [1–3,5– continued $\\left[1\\right]$.",
      success: true,
    },
    {
      name: "rejects an escaped numeric citation becoming a link",
      approved: "Study \\[1\\](https://example.invalid).",
      actual: "Study [1](https://example.invalid).",
      success: false,
    },
    {
      name: "rejects changed link destinations containing numeric brackets",
      approved: "[Paper](https://example.invalid/\\[1\\])",
      actual: "[Paper](https://example.invalid/[1])",
      success: false,
    },
    {
      name: "finalizes an exact approved address and inline formula",
      approved: "[ada_lee@example.org](mailto:ada_lee@example.org) · $-0.4 V$.",
      actual: "[ada_lee@example.org](mailto:ada_lee@example.org) · $-0.4 V$.",
      success: true,
    },
    {
      name: "rejects Craft linking only the suffix of an approved email",
      approved: "[ada_lee@example.org](mailto:ada_lee@example.org)",
      actual: "ada\\_[lee@example.org](mailto:lee@example.org)",
      success: false,
    },
    {
      name: "accepts Craft returning a standalone display formula with single delimiters",
      approved: "$$E=mc^2$$",
      actual: "$E=mc^2$",
      success: true,
    },
    {
      name: "rejects an altered display formula with single delimiters",
      approved: "$$E=mc^2$$",
      actual: "$E=mc^3$",
      success: false,
    },
    {
      name: "rejects a modified approved formula",
      approved: "Measured $-0.4 V$.",
      actual: "Measured $-0.5 V$.",
      success: false,
    },
    {
      name: "sets native table header separately and verifies it through GET",
      approved: "| 名称 | 状态 |\n| --- | --- |\n| API | 已接入 |",
      actual: "| 名称 | 状态 |\n| --- | --- |\n| API | 已接入 |",
      tableHeader: true,
      success: true,
    },
    {
      name: "does not finalize when table formatting PUT is not persisted",
      approved: "| 名称 | 状态 |\n| --- | --- |\n| API | 已接入 |",
      actual: "| 名称 | 状态 |\n| --- | --- |\n| API | 已接入 |",
      tableHeader: true,
      success: false,
    },
    {
      name: "accepts an independent native caption",
      approved: "<caption>图 1：结果</caption>",
      actual: "<caption>图 1：结果</caption>",
      success: true,
    },
    {
      name: "rejects changed bracket content",
      approved: "\\[approved text\\]",
      actual: "[changed text]",
      success: false,
    },
    {
      name: "rejects an escaped link becoming an active link",
      approved: "\\[label\\](https://example.invalid)",
      actual: "[label](https://example.invalid)",
      success: false,
    },
    {
      name: "rejects bracket changes inside inline code",
      approved: "`\\[literal\\]`",
      actual: "`[literal]`",
      success: false,
    },
    {
      name: "rejects removed emphasis escapes",
      approved: "\\[\\*literal\\*\\]",
      actual: "[*literal*]",
      success: false,
    },
  ]) {
    it(scenario.name, async function () {
      const item = makeItem();
      const paragraphs = [
        "## 章节要点",
        scenario.approved,
        "## 证据台账",
        "未加工",
      ];
      const review = await prepareGrant(item, paragraphs);
      const content: CraftBlock[] = [];
      let created = 0;
      let inserted = 0;
      let formattingCalls = 0;
      let interrupt = scenario.recover;
      globalThis.fetch = async (url, init) => {
        const u = new URL(String(url));
        const method = String(init?.method || "GET");
        if (u.pathname.endsWith("/connection")) {
          return Response.json({ space: { id: "space1" } });
        }
        if (u.pathname.endsWith("/documents")) {
          if (method === "GET") return Response.json({ items: [] });
          created++;
          return Response.json({ items: [{ id: "normalized-doc" }] });
        }
        if (u.pathname.endsWith("/blocks")) {
          if (method === "POST") {
            inserted++;
            const md = JSON.parse(String(init?.body)).blocks[0].markdown;
            const items = md
              .split("\n\n")
              .map((markdown: string, i: number) => ({
                id: `b${content.length + i}`,
                markdown:
                  markdown === scenario.approved ? scenario.actual : markdown,
                ...(scenario.tableHeader && markdown === scenario.approved
                  ? { type: "table", tableFormatting: { headerRow: false } }
                  : markdown.startsWith("<caption>")
                    ? { type: "text", textStyle: "caption" }
                    : {}),
              }));
            content.push(...items);
            return Response.json({ items });
          }
          if (method === "PUT") {
            formattingCalls++;
            const payload = JSON.parse(String(init?.body));
            expect(payload).to.deep.equal({
              blocks: [{ id: "b2", tableFormatting: { headerRow: true } }],
            });
            if (scenario.success)
              content[2].tableFormatting = { headerRow: true };
            return Response.json({
              items: [{ ...content[2], tableFormatting: { headerRow: true } }],
            });
          }
          if (interrupt && content.length === 6) {
            // 模拟正文和标记已成功写入，但最终回读失败。
            return Response.json(
              { message: "readback unavailable" },
              { status: 400 },
            );
          }
          return Response.json({ id: "normalized-doc", content });
        }
        return Response.json({});
      };
      let result = await syncItemCraft(item, { include: NO_CONTENT }, review);
      if (scenario.recover) {
        expect(result.success).to.equal(false);
        expect(
          JSON.parse(String(getPref("craftPendingWrites")))["1:CRAFTENV1"],
        ).to.include({ phase: "marker", docId: "normalized-doc" });
        interrupt = false;
        result = await syncItemCraft(
          item,
          { include: NO_CONTENT },
          await prepareGrant(item, paragraphs),
        );
      }
      expect(result.success).to.equal(scenario.success);
      expect(created).to.equal(1);
      expect(inserted).to.equal(2);
      expect(formattingCalls).to.equal(scenario.tableHeader ? 1 : 0);
      expect(content).to.have.length(6);
      const pending = JSON.parse(String(getPref("craftPendingWrites")));
      if (scenario.success) {
        expect(Object.values(result.craftEnvelope!.blockMap)).to.deep.equal([
          "b0",
          "b1",
          "b2",
          "b3",
          "b4",
        ]);
        expect(getAllMappings()["1:CRAFTENV1"]?.lastSuccess).to.equal(true);
        expect(pending["1:CRAFTENV1"]).to.equal(undefined);
      } else {
        expect(result.errorCode).to.equal("CRAFT_READBACK_MISMATCH");
        expect(result.craftEnvelope).to.equal(undefined);
        expect(pending["1:CRAFTENV1"]?.phase).to.equal("marker");
      }
    });
  }

  for (const scenario of [
    { name: "an approved review" },
    { name: "ordinary sync with an old document mapping", existingRow: true },
    { name: "a removed row with an old verified journal", oldRow: 404 },
    { name: "a still-readable row with an old verified journal", oldRow: 200 },
  ]) {
    // eslint-disable-next-line mocha/no-setup-in-describe -- Names the fixture variant.
    it(`handles the Collection page for ${scenario.name}`, async function () {
      const ordinary = Boolean(scenario.existingRow || scenario.oldRow);
      const item = makeItem();
      const fields = {
        identity: "zid",
        detailUrl: "link",
        readingStatus: "status",
      };
      setPref("syncTarget", "craft");
      setPref("craftLibraryEnabled", true);
      setPref("craftLibraryCollectionId", "collection1");
      setPref("craftLibraryFields", JSON.stringify(fields));
      setPref("updateExisting", true);
      type Block = CraftBlock & { markdown: string };
      const userNote: Block = {
        id: "user1",
        type: "text",
        markdown: "My existing note",
      };
      const content: Block[] = scenario.existingRow ? [userNote] : [];
      const rows: Array<{
        id: string;
        title: string;
        properties: Record<string, string>;
      }> = scenario.existingRow
        ? [
            {
              id: "row1",
              title: "Old title",
              properties: {
                zid: "1:CRAFTENV1",
                link: "https://example.invalid/old",
                status: "In progress",
              },
            },
          ]
        : [];
      if (ordinary) {
        recordSyncResult("1:CRAFTENV1", {
          target: "craft",
          success: true,
          craftDocId: "old-doc",
          craftNoteUrl: "https://example.invalid/old",
          markerBlockId: "old-marker",
          craftOwnership: "old-ownership",
        });
      }
      if (scenario.oldRow) {
        setPref(
          "craftPendingWrites",
          JSON.stringify({
            "1:CRAFTENV1": {
              scope: computeContentHash(link),
              phase: "row-verified",
              docId: "previous-row",
              noteUrl: "craftdocs://previous-row",
              bodyHash: "legacy",
              approved: true,
            },
          }),
        );
      }
      let rejectFirstBody = Boolean(scenario.existingRow);
      const deleted: string[] = [];
      let rowCreates = 0;
      let documentCreates = 0;
      let nextId = 0;
      globalThis.fetch = async (url, init) => {
        const u = new URL(String(url));
        const method = String(init?.method || "GET");
        const body = init?.body ? JSON.parse(String(init.body)) : undefined;
        if (u.pathname.endsWith("/connection"))
          return Response.json({ space: { id: "space1" } });
        if (u.pathname.endsWith("/schema"))
          return Response.json({
            properties: [
              { key: "", name: "作者", type: "text" },
              ...Object.values(fields).map((key) => ({
                key,
                name: key,
                type: "text",
              })),
            ],
          });
        if (u.pathname.endsWith("/collections/collection1/items")) {
          if (method === "POST") {
            rowCreates++;
            rows.push({ id: "row1", ...body.items[0] });
          }
          if (method === "PUT") {
            for (const update of body.itemsToUpdate) {
              const row = rows.find((entry) => entry.id === update.id)!;
              if (update.title !== undefined) row.title = update.title;
              Object.assign(row.properties, update.properties);
            }
          }
          return Response.json({ items: rows });
        }
        if (u.pathname.endsWith("/documents")) {
          if (method === "POST") documentCreates++;
          return Response.json({ items: [] });
        }
        if (u.pathname.endsWith("/blocks")) {
          if (method === "GET") {
            if (u.searchParams.get("id") === "previous-row")
              return Response.json(
                { id: "previous-row", type: "collectionItem" },
                { status: scenario.oldRow },
              );
            expect(u.searchParams.get("id")).to.equal("row1");
            const title = rows[0].title;
            return Response.json({
              id: "row1",
              type: "collectionItem",
              title,
              markdown: title,
              metadata: { lastModifiedAt: "2026-12-01T00:00:00Z" },
              ...(content.length ? { content: structuredClone(content) } : {}),
            });
          }
          if (method === "POST") {
            const desired: string[] = body.blocks.flatMap(
              (block: { markdown: string }) =>
                splitTopLevelBlocks(block.markdown),
            );
            if (
              rejectFirstBody &&
              !desired.some((block) => block.includes(PARTITION_PHRASE))
            ) {
              rejectFirstBody = false;
              return Response.json({ message: "rejected" }, { status: 400 });
            }
            const inserted = desired.map(
              (markdown): Block => ({
                id: "b" + ++nextId,
                type: isCraftPipeTable(markdown) ? "table" : "text",
                markdown,
              }),
            );
            const position = body.position;
            const index =
              position.position === "before"
                ? content.findIndex((block) => block.id === position.siblingId)
                : content.length;
            expect(index).to.be.at.least(0);
            content.splice(index, 0, ...inserted);
            return Response.json({ items: inserted });
          }
          if (method === "PUT") {
            const updated = body.blocks.map((block: Block) => {
              const existing = content.find((entry) => entry.id === block.id)!;
              Object.assign(existing, block);
              return existing;
            });
            return Response.json({ items: updated });
          }
          if (method === "DELETE") {
            for (const id of body.blockIds) {
              deleted.push(id);
              content.splice(
                content.findIndex((block) => block.id === id),
                1,
              );
            }
            return Response.json({ items: body.blockIds });
          }
        }
        throw new Error(`Unexpected Craft request: ${method} ${u.pathname}`);
      };
      const synchronize = async () => {
        if (ordinary)
          return syncItem(item, { include: NO_CONTENT, incrementalSync: true });
        const library = prepareCraftLibraryIntent(item);
        const targetId = resolveAnalysisCraftTarget(item) || "";
        const body = bindRemoteTarget(
          await prepareRemoteLayoutPayload(
            {
              pkoId: `1:${item.key}`,
              composeDigest: "row-compose",
              profileId: "native-v1",
              surfaces: {
                craft: {
                  surface: "craft",
                  diagnostics: [],
                  blocks: [
                    {
                      layer: "L2",
                      role: "title",
                      idempotencyKey: `1:${item.key}:title:craft`,
                      markdown: "# Envelope Paper",
                    },
                  ],
                },
                wps: { surface: "wps", diagnostics: [], blocks: [] },
                zotero: { surface: "zotero", diagnostics: [], blocks: [] },
              },
            },
            "craft",
          ),
          targetId,
          library,
        );
        const preview = await savePreview({
          libraryID: 1,
          itemIds: [item.id],
          markdown: "row review",
          quotes: [],
          compose: {
            pkoId: `1:${item.key}`,
            payloadDigest: "row-compose",
            slots: [],
            remoteLayoutDigests: { craft: body.digest },
            remoteTargetIds: { craft: targetId },
            craftLibrary: library,
          },
        });
        const validate = await captureAnalysisSyncTarget(
          item,
          new AbortController().signal,
        );
        const grant = authorizeRemoteReview(
          await assertCommit(preview.id, preview),
          item,
          [body],
          validate,
          { craft: targetId },
        );
        return syncItem(item, { include: NO_CONTENT, remoteReview: grant });
      };
      if (scenario.existingRow) {
        const interrupted = await synchronize();
        expect(interrupted.success).to.equal(false);
        expect(getAllMappings()["1:CRAFTENV1"]?.craftDocId).to.equal("old-doc");
        expect(
          JSON.parse(getPref("craftPendingWrites"))["1:CRAFTENV1"]?.phase,
        ).to.equal("row-body");
        expect(content.at(-1)).to.deep.equal(userNote);
      }
      const first = await synchronize();
      if (scenario.oldRow === 200) {
        expect(first.outcome).to.equal("unknown");
        expect(rowCreates).to.equal(0);
        expect(documentCreates).to.equal(0);
        expect(content).to.deep.equal([]);
        expect(
          JSON.parse(getPref("craftPendingWrites"))["1:CRAFTENV1"]?.docId,
        ).to.equal("previous-row");
        return;
      }
      expect(first.error).to.equal(undefined);
      expect(first.success).to.equal(true);
      expect(first.noteId).to.equal("row1");
      expect(first.noteUrl).to.equal(
        "craftdocs://open?spaceId=space1&blockId=row1",
      );
      const markerIndex = content.findIndex((block) =>
        block.markdown.includes(PARTITION_PHRASE),
      );
      expect(markerIndex).to.be.greaterThan(0);
      expect(content.slice(markerIndex + 1)).to.deep.equal(
        scenario.existingRow ? [userNote] : [],
      );
      if (!scenario.existingRow) content.push(userNote);
      rows[0].properties.status = "In progress";
      rows[0].properties.custom = "Keep this";
      const second = await synchronize();
      expect(second.error).to.equal(undefined);
      expect(second.success).to.equal(true);
      expect(rowCreates).to.equal(scenario.existingRow ? 0 : 1);
      expect(documentCreates).to.equal(0);
      expect(rows[0].properties.status).to.equal("In progress");
      expect(rows[0].properties.custom).to.equal("Keep this");
      expect(
        content.filter((block) => block.markdown.includes(PARTITION_PHRASE)),
      ).to.have.length(1);
      expect(content.at(-1)).to.deep.equal(userNote);
      expect(deleted).not.to.include("user1");
      expect(getAllMappings()["1:CRAFTENV1"]?.craftDocId).to.equal("row1");
      if (ordinary) expect(second.unchanged).to.equal(true);
      expect(getPref("craftPendingWrites")).to.equal("{}");
    });
  }

  for (const scenario of [
    { name: "new approved body", approved: true },
    { name: "finalization after rewrite", finalize: true },
    { name: "new body and approval state", approved: false },
    { name: "approval state only", approved: false, sameBody: true },
    { name: "row-marker", phase: "row-marker", reject: true },
    { name: "row-body", phase: "row-body", reject: true },
    { name: "body", phase: "body", reject: true },
    { name: "marker", phase: "marker", reject: true },
    { name: "updating", phase: "updating", reject: true },
    { name: "empty", phase: "empty", reject: true },
    { name: "creating", phase: "creating", reject: true },
    { name: "missing row destination", noDestination: true, reject: true },
    { name: "different row destination", differentRow: true, reject: true },
    { name: "duplicate marker", duplicateMarker: true, reject: true },
    { name: "changed managed region", changedManaged: true, reject: true },
    { name: "changed preserved region", changedPreserved: true, reject: true },
    { name: "revoked approval", revoked: true, reject: true },
  ]) {
    // eslint-disable-next-line mocha/no-setup-in-describe -- Uses the current test-matrix scenario.
    it(`recovers row-verified with ${scenario.name} only after ownership and approval checks`, async function () {
      const item = makeItem();
      const review = await prepareGrant(item, ["New approved paragraph"]);
      type Block = { id: string; type: string; markdown: string };
      const managed: Block[] = [
        { id: "title1", type: "text", markdown: "# Envelope Paper" },
        {
          id: "body1",
          type: "text",
          markdown: scenario.sameBody
            ? "New approved paragraph"
            : "Old approved paragraph",
        },
      ];
      const marker: Block = {
        id: "marker1",
        type: "text",
        markdown: `**✍️ ${PARTITION_PHRASE}**`,
      };
      const userNote: Block = {
        id: "user1",
        type: "text",
        markdown: "My preserved note",
      };
      const content = structuredClone([...managed, marker, userNote]);
      const pending = {
        scope: computeContentHash(link),
        bodyHash: computeContentHash(
          managed.map((block) => block.markdown).join("\n\n"),
        ),
        phase: scenario.phase || "row-verified",
        approved: scenario.approved ?? true,
        docId: "row1",
        noteUrl: "craftdocs://open?spaceId=space1&blockId=row1",
        preservedOwnership: partitionFingerprint([userNote]),
        ownership: partitionFingerprint(managed),
        blockIds: [marker.id],
        anchorId: userNote.id,
      };
      setPref("craftPendingWrites", JSON.stringify({ "1:CRAFTENV1": pending }));
      if (scenario.duplicateMarker) content.push({ ...marker, id: "marker2" });
      if (scenario.changedManaged) content[1].markdown = "Edited remotely";
      if (scenario.changedPreserved)
        content.at(-1)!.markdown = "Edited user note";
      const initial = structuredClone(content);
      const writes: string[] = [];
      const deleted: string[] = [];
      let nextId = 0;
      let finalReads = 0;
      globalThis.fetch = async (url, init) => {
        const u = new URL(String(url));
        const method = String(init?.method || "GET");
        const body = init?.body ? JSON.parse(String(init.body)) : undefined;
        if (u.pathname.endsWith("/connection"))
          return Response.json({ space: { id: "space1" } });
        if (u.pathname.endsWith("/documents")) {
          expect(method).to.equal("GET");
          return Response.json({ items: [] });
        }
        if (u.pathname.endsWith("/blocks")) {
          if (method === "GET") {
            expect(u.searchParams.get("id")).to.equal("row1");
            // 保留恢复后的 row-verified，模拟最终严格读回之前连接中断。
            const journal = JSON.parse(getPref("craftPendingWrites"))[
              "1:CRAFTENV1"
            ];
            if (
              !scenario.finalize &&
              u.searchParams.get("maxDepth") === "-1" &&
              u.searchParams.get("fetchMetadata") === "true" &&
              journal.phase === "row-verified" &&
              journal.bodyHash !== pending.bodyHash
            ) {
              finalReads++;
              return Response.json(
                { message: "final readback unavailable" },
                { status: 400 },
              );
            }
            return Response.json({
              id: "row1",
              content: structuredClone(content),
            });
          }
          writes.push(method);
          const journal = JSON.parse(getPref("craftPendingWrites"))[
            "1:CRAFTENV1"
          ];
          expect(journal).to.include({
            phase: "row-body",
            approved: true,
            docId: "row1",
          });
          if (method === "POST") {
            const inserted = body.blocks.flatMap(
              (block: { markdown: string }) =>
                block.markdown.split("\n\n").map((markdown) => ({
                  id: `new${++nextId}`,
                  type: "text",
                  markdown,
                })),
            );
            expect(body.position.position).to.equal("before");
            const index = content.findIndex(
              (block) => block.id === body.position.siblingId,
            );
            expect(index).to.be.at.least(0);
            content.splice(index, 0, ...inserted);
            return Response.json({ items: inserted });
          }
          if (method === "PUT") {
            const updated = body.blocks.map((block: Block) => {
              const existing = content.find((entry) => entry.id === block.id)!;
              existing.markdown = block.markdown;
              return existing;
            });
            return Response.json({ items: updated });
          }
          if (method === "DELETE") {
            for (const id of body.blockIds) {
              deleted.push(id);
              content.splice(
                content.findIndex((block) => block.id === id),
                1,
              );
            }
            return Response.json({ items: body.blockIds });
          }
        }
        throw new Error(`Unexpected Craft request: ${method} ${u.pathname}`);
      };
      const result = await syncItemCraft(
        item,
        { include: NO_CONTENT },
        scenario.noReview ? undefined : review,
        async () => {
          if (scenario.revoked) throw new Error("Approval revoked");
        },
        scenario.noDestination
          ? undefined
          : {
              id: scenario.differentRow ? "row2" : "row1",
              url: pending.noteUrl,
            },
      );
      const journal = JSON.parse(getPref("craftPendingWrites"))["1:CRAFTENV1"];
      if (scenario.reject) {
        expect(result.success).to.equal(false);
        if (!scenario.revoked)
          expect(result.errorCode).to.equal("CRAFT_PENDING_WRITE");
        expect(writes).to.deep.equal([]);
        expect(content).to.deep.equal(initial);
        expect(journal).to.deep.equal(pending);
      } else {
        const markerIndex = content.findIndex(
          (block) => block.id === marker.id,
        );
        expect(
          content.slice(0, markerIndex).map((block) => block.markdown),
        ).to.deep.equal(["# Envelope Paper", "New approved paragraph"]);
        expect(content.slice(markerIndex)).to.deep.equal([marker, userNote]);
        expect(deleted)
          .not.to.include(userNote.id)
          .and.not.to.include(marker.id);
        if (scenario.finalize) {
          expect(result.success, result.error).to.equal(true);
          expect(writes.length).to.be.greaterThan(0);
          expect(journal).to.equal(undefined);
          expect(getAllMappings()["1:CRAFTENV1"].craftDocId).to.equal("row1");
        } else if (!scenario.sameBody) {
          expect(writes.length).to.be.greaterThan(0);
          expect(finalReads).to.equal(1);
          expect(result.success).to.equal(false);
          expect(journal).to.deep.include({
            ...pending,
            phase: "row-verified",
            approved: true,
            bodyHash: computeContentHash(
              "# Envelope Paper\n\nNew approved paragraph",
            ),
            ownership: partitionFingerprint(content.slice(0, markerIndex)),
          });
        } else {
          expect(result.success, result.error).to.equal(true);
          expect(writes).to.deep.equal([]);
          expect(journal).to.equal(undefined);
        }
      }
    });
  }

  it("finishes an ordinary Craft-only row-verified resume without a body write", async function () {
    const item = makeItem();
    const content: CraftBlock[] = [];
    let blockWrites = 0;
    globalThis.fetch = async (url, init) => {
      const u = new URL(String(url));
      const method = String(init?.method || "GET");
      if (u.pathname.endsWith("/documents") && method === "POST")
        return Response.json({ items: [{ id: "ordinary-doc" }] });
      if (u.pathname.endsWith("/blocks")) {
        if (method === "POST") {
          blockWrites++;
          const blocks = splitTopLevelBlocks(
            JSON.parse(String(init?.body)).blocks[0].markdown,
          ).map((markdown, index) => ({
            id: `ordinary-${content.length + index}`,
            markdown,
            ...(isCraftPipeTable(markdown)
              ? { type: "table", tableFormatting: { headerRow: true } }
              : {}),
          }));
          content.push(...blocks);
          return Response.json({ items: blocks });
        }
        return Response.json({
          id: "ordinary-doc",
          content: structuredClone(content),
        });
      }
      return Response.json({ items: [] });
    };

    const first = await syncItemCraft(item, { include: NO_CONTENT });
    expect(first.success, first.error).to.equal(true);
    const entry = getAllMappings()["1:CRAFTENV1"]!;
    const marker = content.find((block) =>
      block.markdown?.includes(PARTITION_PHRASE),
    )!;
    setPref(
      "craftPendingWrites",
      JSON.stringify({
        "1:CRAFTENV1": {
          scope: computeContentHash(link),
          bodyHash: "previous-approved-body-hash",
          phase: "row-verified",
          approved: true,
          docId: "ordinary-doc",
          noteUrl: first.noteUrl,
          preservedOwnership: partitionFingerprint([]),
          ownership: entry.craftOwnership,
          blockIds: [marker.id],
        },
      }),
    );
    const writesBeforeResume = blockWrites;
    const resumed = await syncItemCraft(item, { include: NO_CONTENT });
    expect(resumed.success, resumed.error).to.equal(true);
    expect(blockWrites).to.equal(writesBeforeResume);
    expect(getPref("craftPendingWrites")).to.equal("{}");
  });

  it("keeps an ordinary row-verified pending write on a managed-body conflict", async function () {
    const item = makeItem();
    const content: CraftBlock[] = [
      { id: "body", markdown: "changed remotely" },
      {
        id: "marker",
        markdown: `**✍️ ${PARTITION_PHRASE}**（Zotero 同步不会覆盖此区域）`,
      },
    ];
    setPref(
      "craftPendingWrites",
      JSON.stringify({
        "1:CRAFTENV1": {
          scope: computeContentHash(link),
          bodyHash: "input-only-hash",
          phase: "row-verified",
          approved: true,
          docId: "ordinary-doc",
          noteUrl: "craftdocs://ordinary-doc",
          preservedOwnership: partitionFingerprint([]),
          ownership: partitionFingerprint([
            { id: "body", markdown: "expected" },
          ]),
          blockIds: ["marker"],
        },
      }),
    );
    globalThis.fetch = async (url) => {
      const u = new URL(String(url));
      if (u.pathname.endsWith("/blocks"))
        return Response.json({
          id: "ordinary-doc",
          content: structuredClone(content),
        });
      return Response.json({ items: [] });
    };
    const result = await syncItemCraft(item, { include: NO_CONTENT });
    expect(result.success).to.equal(false);
    expect(result.errorCode).to.equal("CRAFT_PENDING_WRITE");
    expect(
      JSON.parse(getPref("craftPendingWrites"))["1:CRAFTENV1"].phase,
    ).to.equal("row-verified");
  });

  it("does not bind an envelope when the strict readback mismatches", async function () {
    const item = makeItem();
    const review = await prepareGrant(item);
    let fetchCalls = 0;
    globalThis.fetch = async (url, init) => {
      const u = new URL(String(url));
      const method = String(init?.method || "GET");
      if (u.pathname === "/api/v1/connection") {
        return Response.json({ space: { id: "space1" } });
      }
      if (u.pathname === "/api/v1/documents") {
        if (method === "GET") return Response.json({ items: [] });
        return Response.json({
          items: [
            {
              id: "doc1",
              title: "Envelope Paper",
              clickableLink:
                "craftdocs://open?spaceId=space1&documentId=editor1",
            },
          ],
        });
      }
      if (u.pathname === "/api/v1/blocks") {
        if (method === "GET") {
          fetchCalls += 1;
          return Response.json({
            id: u.searchParams.get("id"),
            content:
              fetchCalls === 1
                ? []
                : [
                    {
                      id: "bX",
                      markdown:
                        fetchCalls === 2
                          ? "# Envelope Paper"
                          : "# Craft 端规范化后的不同正文",
                    },
                    ...(fetchCalls > 2
                      ? [
                          {
                            id: "m1",
                            markdown: `✍️ ${PARTITION_PHRASE}（Zotero 同步不会覆盖此区域）`,
                          },
                        ]
                      : []),
                  ],
          });
        }
        if (method === "POST") {
          const parsed = JSON.parse(String(init?.body));
          const md = parsed?.blocks?.[0]?.markdown || "";
          const id = md.includes(PARTITION_PHRASE) ? "m1" : "bX";
          return Response.json({ items: [{ id, markdown: md }] });
        }
      }
      return Response.json({});
    };

    const result = await syncItemCraft(item, { include: NO_CONTENT }, review);
    expect(result.success).to.equal(false);
    expect(result.errorCode).to.equal("CRAFT_READBACK_MISMATCH");
    expect(result.craftEnvelope).to.equal(undefined);
    // 失败不得提交基准或绑定信封
    expect(getAllMappings()["1:CRAFTENV1"]?.craftEnvelope).to.equal(undefined);
  });
});
