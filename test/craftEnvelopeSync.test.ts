import { expect } from "chai";
import { syncItemCraft } from "../src/modules/craftSync";
import {
  assertCommit,
  authorizeRemoteReview,
  savePreview,
  takeRemoteReview,
  remoteSurfaceValidator,
  clearPreviews,
} from "../src/modules/analysis/previewStore";
import { prepareRemoteLayoutPayload } from "../src/modules/pko/layout/payload";
import { PARTITION_PHRASE } from "../src/utils/partition";
import { getAllMappings, removeMappedNote } from "../src/modules/syncMapping";
import { installTestGlobals } from "./testGlobals";
import type { layout } from "../src/modules/pko/layout";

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

async function prepareGrant(item: any) {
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
          items: [{ id: "doc1", title: "Envelope Paper" }],
        });
      }
      if (u.pathname === "/api/v1/blocks") {
        if (method === "GET") {
          fetchCalls += 1;
          // 第 1 次：replaceDocumentContent 初始读取（空文档）
          // 第 2 次：写后验证回读（正文块 + 分区锚点）
          return Response.json({
            content:
              fetchCalls === 1
                ? []
                : [
                    {
                      id: "b1",
                      markdown: "# Envelope Paper",
                    },
                    {
                      id: "m1",
                      markdown: `✍️ ${PARTITION_PHRASE}（Zotero 同步不会覆盖此区域）`,
                    },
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
    expect(result.success).to.equal(true);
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
    expect(getAllMappings()["1:CRAFTENV1"]?.craftDocId).to.equal("new-doc");
    expect(getAllMappings()["1:CRAFTENV1"]?.lastSuccess).to.equal(false);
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
          items: [{ id: "doc1", title: "Envelope Paper" }],
        });
      }
      if (u.pathname === "/api/v1/blocks") {
        if (method === "GET") {
          fetchCalls += 1;
          return Response.json({
            content:
              fetchCalls === 1
                ? []
                : [
                    {
                      id: "bX",
                      markdown: "# Craft 端规范化后的不同正文",
                    },
                    {
                      id: "m1",
                      markdown: `✍️ ${PARTITION_PHRASE}（Zotero 同步不会覆盖此区域）`,
                    },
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
