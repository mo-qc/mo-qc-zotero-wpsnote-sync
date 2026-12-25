import { expect } from "chai";
import { CraftError, type CraftBlock } from "../src/modules/craftClient";
import {
  buildCraftIndexSchema,
  createCraftIndexTemplate,
  parseCraftIndexTemplate,
  verifyCraftIndexTemplate,
  type CraftIndexCreation,
} from "../src/modules/craftIndexTemplate";

const template = parseCraftIndexTemplate({
  version: 1,
  name: "阅读进度",
  title: "文献标题",
  columns: [
    { source: "year", name: "年份" },
    { source: "identity", name: "Zotero Key" },
  ],
});
const draft = { scope: "connection-a", pageId: "page", template };
const verifyConnection = () => {};
const schema = {
  name: template.name,
  contentPropDetails: { name: "文献标题 · Title", key: "title" },
  properties: [
    { name: "年份 · Year", key: "actual_year_key", type: "text" },
    { name: "Zotero Key", key: "actual_identity_key", type: "text" },
  ],
};
const page = (content: CraftBlock[] = []): CraftBlock => ({
  id: "page",
  type: "page",
  content,
});

describe("Craft index template", function () {
  it("keeps the selected order and appends writable suffixes where Craft needs them", function () {
    expect(buildCraftIndexSchema(template)).to.deep.equal({
      name: "阅读进度",
      contentPropDetails: { name: "文献标题 · Title" },
      properties: [
        { name: "年份 · Year", type: "text" },
        { name: "Zotero Key", type: "text" },
      ],
    });
  });

  it("requires a unique Zotero identity, column labels and known sources", function () {
    for (const columns of [
      [],
      [{ source: "identity", name: "文献标题" }],
      [...template.columns, { source: "identity", name: "Other" }],
      [...template.columns, { source: "authors", name: " zotero key " }],
      [...template.columns, { source: "unknown", name: "Custom" }],
      [{ source: "identity", name: " " }],
    ]) {
      expect(() => parseCraftIndexTemplate({ ...template, columns })).to.throw(
        "invalid",
      );
    }
  });

  it("keeps a checkpoint before writing and maps keys verified by the Craft schema", async function () {
    const checkpoints: Array<CraftIndexCreation | null> = [];
    const result = await createCraftIndexTemplate(
      {
        fetchBlocks: async () => page([{ id: "existing" }]),
        async createCollection(input, pageId) {
          expect(pageId).to.equal("page");
          expect(input).to.deep.equal(buildCraftIndexSchema(template));
          expect(checkpoints).to.deep.equal([
            { ...draft, existingBlocks: ["existing"] },
          ]);
          return { collectionBlockId: "verified" };
        },
        async getCollectionSchema(id) {
          expect(id).to.equal("verified");
          expect(checkpoints.at(-1)?.collectionId).to.equal("verified");
          return schema;
        },
      },
      draft,
      (next) => checkpoints.push(next),
      verifyConnection,
    );
    expect(result).to.deep.equal({
      id: "verified",
      fields: { year: "actual_year_key", identity: "actual_identity_key" },
    });
  });

  it("recovers a new matching Collection by readback without another create request", async function () {
    const inspected: string[] = [];
    const pending = { ...draft, existingBlocks: ["old"] };
    const result = await verifyCraftIndexTemplate(
      {
        fetchBlocks: async () =>
          page([
            { id: "old", type: "collection" },
            { id: "new", type: "collection" },
            { id: "paragraph", type: "text" },
          ]),
        createCollection: async () => {
          throw new Error("unexpected POST");
        },
        getCollectionSchema: async (id) => {
          inspected.push(id);
          return schema;
        },
      },
      pending,
      () => {},
      verifyConnection,
    );
    expect(inspected).to.deep.equal(["new"]);
    expect(result.id).to.equal("new");
  });

  it("only clears the creation checkpoint for a definite write refusal", async function () {
    for (const status of [400, 503]) {
      const checkpoints: Array<CraftIndexCreation | null> = [];
      try {
        await createCraftIndexTemplate(
          {
            fetchBlocks: async () => page(),
            createCollection: async () => {
              throw new CraftError("failure", status);
            },
            getCollectionSchema: async () => {
              throw new Error("unexpected readback");
            },
          },
          draft,
          (next) => checkpoints.push(next),
          verifyConnection,
        );
        expect.fail("Expected a creation failure");
      } catch (error) {
        expect(error).to.be.instanceOf(Error);
        expect(checkpoints.at(-1) === null).to.equal(status === 400);
      }
    }
  });
});
