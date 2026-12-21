import { expect } from "chai";
import { CraftError, type CraftClient } from "../src/modules/craftClient";
import {
  getCraftLibraryConfig,
  libraryFields,
  parseCollections,
  parseLibrarySchema,
  prepareCraftLibraryIntent,
  standardLibrarySchema,
  upsertCraftLibrary,
  type CraftLibraryIntent,
  type LibraryState,
} from "../src/modules/craftLibrary";
import { installTestGlobals } from "./testGlobals";

const detail = { id: "document-1", url: "https://example.invalid/detail-1" };

function makeIntent(): CraftLibraryIntent {
  return {
    config: {
      enabled: true,
      collectionId: "collection-1",
      fields: Object.fromEntries(libraryFields.map((field) => [field, field])),
    },
    title: "A paper",
    values: {
      identity: "1:ITEM1",
      authors: "Ada Lovelace",
      year: "2026",
      publication: "Journal",
      doi: "10.example/paper",
      sourceUrl: "https://example.invalid/source",
      tags: "one; two",
      detailUrl: "（详情同步成功后填入）",
      readingStatus: "未读",
    },
  };
}

type Row = { id: string; title: string; properties: Record<string, unknown> };
type Client = Pick<
  CraftClient,
  | "getCollectionSchema"
  | "listCollectionItems"
  | "addCollectionItems"
  | "updateCollectionItems"
>;

function makeRow(intent = makeIntent()): Row {
  return {
    id: "row-1",
    title: intent.title,
    properties: {
      ...intent.values,
      detailUrl: detail.url,
      readingStatus: "已读",
    },
  };
}

function mockClient(initial: Row[] = []) {
  const rows = initial.map((row) => ({
    ...row,
    properties: { ...row.properties },
  }));
  const creates: Array<{ title: string; properties: Record<string, unknown> }> =
    [];
  const updates: Array<{
    id: string;
    title?: string;
    properties: Record<string, unknown>;
  }> = [];
  let lists = 0;
  const client: Client = {
    getCollectionSchema: async () => standardLibrarySchema("Papers"),
    listCollectionItems: async () => {
      lists++;
      return { items: rows };
    },
    addCollectionItems: async (_id, items) => {
      creates.push(...items);
      rows.push(
        ...items.map((item) => ({ id: `row-${rows.length + 1}`, ...item })),
      );
      return { items: [{ id: "untrusted-write-response" }] };
    },
    updateCollectionItems: async (_id, items) => {
      updates.push(...items);
      for (const item of items) {
        const row = rows.find((candidate) => candidate.id === item.id)!;
        if (item.title !== undefined) row.title = item.title;
        Object.assign(row.properties, item.properties);
      }
      return {};
    },
  };
  return { client, rows, creates, updates, listCount: () => lists };
}

describe("craftLibrary", function () {
  describe("config and pure metadata", function () {
    let globals: ReturnType<typeof installTestGlobals>;
    beforeEach(function () {
      globals = installTestGlobals({
        prefs: {
          craftLibraryEnabled: true,
          craftLibraryCollectionId: " collection-1 ",
          craftLibraryFields: JSON.stringify(makeIntent().config.fields),
        },
      });
    });
    afterEach(function () {
      globals.restore();
    });

    it("reads validated prefs and prepares string-only metadata without writes", function () {
      const fields: Record<string, string> = {
        title: "A paper",
        date: "2026-12-01",
        bookTitle: "A book",
        DOI: "10.test/a",
        url: "https://example.invalid",
      };
      const item = {
        key: "ITEM1",
        libraryID: 2,
        getField: (key: string) => {
          if (key === "publicationTitle") throw new Error("invalid item field");
          return fields[key] || "";
        },
        getCreators: () => [
          { firstName: "Ada", lastName: "Lovelace" },
          { lastName: "An organization", fieldMode: 1 },
        ],
        getTags: () => [{ tag: "one" }, { tag: "two" }],
      } as unknown as Zotero.Item;
      const intent = prepareCraftLibraryIntent(item)!;
      expect(intent.config.collectionId).to.equal("collection-1");
      expect(intent.values).to.deep.equal({
        identity: "2:ITEM1",
        authors: "Ada Lovelace; An organization",
        year: "2026",
        publication: "A book",
        doi: "10.test/a",
        sourceUrl: "https://example.invalid",
        tags: "one; two",
        detailUrl: "（详情同步成功后填入）",
        readingStatus: "未读",
      });
      expect(intent.title).to.equal("A paper");
    });

    it("does not inspect metadata when disabled, even with malformed mapping prefs", function () {
      globals.prefs.set("craftLibraryEnabled", false);
      globals.prefs.set("craftLibraryFields", "bad json");
      expect(prepareCraftLibraryIntent({} as Zotero.Item)).to.equal(undefined);
    });

    for (const raw of [
      "[]",
      "null",
      "{",
      '{"identity":1}',
      '{"unknown":"key"}',
      '{"identity":" "}',
    ]) {
      it(`rejects invalid field mapping ${raw}`, function () {
        globals.prefs.set("craftLibraryFields", raw);
        expect(getCraftLibraryConfig).to.throw();
      });
    }
  });

  describe("craftLibrary strict parsers", function () {
    it("generates an all-text schema and accepts explicit array variants", function () {
      const schema = standardLibrarySchema("Papers");
      expect(schema.contentPropDetails).to.deep.equal({ name: "标题" });
      expect(schema.properties.map(({ key }) => key)).to.deep.equal(
        libraryFields,
      );
      expect(schema.properties.every(({ type }) => type === "text")).to.equal(
        true,
      );
      expect(parseLibrarySchema(schema)).to.deep.equal(schema.properties);
      expect(
        parseLibrarySchema({ propertyDetails: schema.properties }),
      ).to.deep.equal(schema.properties);
    });

    for (const raw of [
      null,
      {},
      { properties: {} },
      { properties: [], propertyDetails: [] },
      { properties: [{ name: "identity", type: "text" }] },
      {
        properties: [
          { key: "a", name: "A", type: "text" },
          { key: "a", name: "B", type: "text" },
        ],
      },
    ]) {
      it("rejects ambiguous or malformed schema", function () {
        expect(() => parseLibrarySchema(raw)).to.throw();
      });
    }

    it("parses collection IDs without treating malformed data as an empty list", function () {
      expect(
        parseCollections({
          collections: [
            { id: "a", name: "A" },
            { collectionBlockId: "b", name: "B" },
          ],
        }),
      ).to.deep.equal([
        { id: "a", name: "A" },
        { id: "b", name: "B" },
      ]);
      expect(parseCollections({ collections: [] })).to.deep.equal([]);
      for (const raw of [
        {},
        { collections: [null] },
        { collections: [{ id: "a" }] },
        { collections: [{ id: "a", collectionBlockId: "b", name: "A" }] },
      ])
        expect(() => parseCollections(raw)).to.throw();
    });
  });

  describe("craftLibrary mock upsert", function () {
    it("marks pending before create, reads back unique identity and saves verified details", async function () {
      const mock = mockClient();
      const states: LibraryState[] = [];
      const add = mock.client.addCollectionItems;
      mock.client.addCollectionItems = async (...args) => {
        expect(states.at(-1)).to.include({
          pendingCreate: true,
          outcome: "unknown",
        });
        return add(...args);
      };
      const result = await upsertCraftLibrary(
        mock.client,
        makeIntent(),
        detail,
        {},
        undefined,
        async (state) => {
          await Promise.resolve();
          states.push(state);
        },
      );
      expect(result).to.include({
        outcome: "success",
        collectionItemId: "row-1",
        detailDocumentId: detail.id,
        detailDocumentUrl: detail.url,
        pendingCreate: false,
      });
      expect(mock.creates[0].properties).to.include({
        readingStatus: "未读",
        detailUrl: detail.url,
      });
      expect(mock.listCount()).to.equal(2);
      expect(states.at(-1)).to.include({
        outcome: "success",
        pendingCreate: false,
      });
      expect(states.at(-1)).not.to.have.property("collectionId");
    });

    it("does not POST when async pending marker persistence fails", async function () {
      const mock = mockClient();
      let attempts = 0;
      const result = await upsertCraftLibrary(
        mock.client,
        makeIntent(),
        detail,
        {},
        undefined,
        async () => {
          await Promise.resolve();
          if (++attempts === 1) throw new Error("local persistence failed");
        },
      );
      expect(result.outcome).to.equal("failed");
      expect(mock.creates).to.have.length(0);
    });

    it("updates title and mapped fields but preserves user reading status and unmapped data", async function () {
      const row = makeRow();
      row.title = "Old title";
      row.properties.custom = "user note";
      const mock = mockClient([row]);
      const result = await upsertCraftLibrary(
        mock.client,
        makeIntent(),
        detail,
        {
          collectionItemId: row.id,
        },
      );
      expect(result.outcome).to.equal("success");
      expect(mock.updates).to.have.length(1);
      expect(mock.updates[0].properties).not.to.have.property("readingStatus");
      expect(mock.rows[0].properties).to.include({
        readingStatus: "已读",
        custom: "user note",
      });
      expect(mock.creates).to.have.length(0);
    });

    it("treats status-only changes as unchanged and claims a lost local mapping", async function () {
      const mock = mockClient([makeRow()]);
      const result = await upsertCraftLibrary(
        mock.client,
        makeIntent(),
        detail,
      );
      expect(result).to.include({
        outcome: "success",
        unchanged: true,
        collectionItemId: "row-1",
      });
      expect(mock.creates).to.have.length(0);
      expect(mock.updates).to.have.length(0);
    });

    it("claims a matching pending create instead of recreating", async function () {
      const mock = mockClient([makeRow()]);
      const result = await upsertCraftLibrary(
        mock.client,
        makeIntent(),
        detail,
        {
          pendingCreate: true,
        },
      );
      expect(result).to.include({ outcome: "success", pendingCreate: false });
      expect(mock.creates).to.have.length(0);
    });

    it("rejects duplicate identities even if a local row ID matches", async function () {
      const mock = mockClient([makeRow(), { ...makeRow(), id: "row-2" }]);
      const result = await upsertCraftLibrary(
        mock.client,
        makeIntent(),
        detail,
        {
          collectionItemId: "row-1",
        },
      );
      expect(result.outcome).to.equal("failed");
      expect(mock.creates).to.have.length(0);
      expect(mock.updates).to.have.length(0);
    });

    it("rejects a local row whose identity belongs to another Zotero item", async function () {
      const row = makeRow();
      row.properties.identity = "2:OTHER";
      const mock = mockClient([row]);
      const result = await upsertCraftLibrary(
        mock.client,
        makeIntent(),
        detail,
        {
          collectionItemId: row.id,
        },
      );
      expect(result.outcome).to.equal("failed");
      expect(mock.creates).to.have.length(0);
      expect(mock.updates).to.have.length(0);
    });

    it("does not update an absent old ID; a fresh create must be verified by identity", async function () {
      const mock = mockClient();
      const result = await upsertCraftLibrary(
        mock.client,
        makeIntent(),
        detail,
        {
          collectionItemId: "deleted-row",
        },
      );
      expect(result).to.include({
        outcome: "success",
        collectionItemId: "row-1",
      });
      expect(mock.creates).to.have.length(1);
      expect(mock.updates).to.have.length(0);
    });

    it("never recreates an unresolved pending create", async function () {
      const mock = mockClient();
      const result = await upsertCraftLibrary(
        mock.client,
        makeIntent(),
        detail,
        {
          pendingCreate: true,
        },
      );
      expect(result).to.include({ outcome: "unknown", pendingCreate: true });
      expect(mock.creates).to.have.length(0);
    });

    for (const error of [
      new CraftError("unknown", 0, "OUTCOME_UNKNOWN"),
      new TypeError("transport failed"),
      new CraftError("unavailable", 503),
    ]) {
      it("claims a committed write after an uncertain error without replay", async function () {
        const mock = mockClient();
        const add = mock.client.addCollectionItems;
        mock.client.addCollectionItems = async (...args) => {
          await add(...args);
          throw error;
        };
        const result = await upsertCraftLibrary(
          mock.client,
          makeIntent(),
          detail,
        );
        expect(result.outcome).to.equal("success");
        expect(mock.creates).to.have.length(1);
        expect(mock.listCount()).to.equal(2);
      });
    }

    it("retains pending on unknown uncommitted write and prevents blind retry", async function () {
      const mock = mockClient();
      let writes = 0;
      mock.client.addCollectionItems = async () => {
        writes++;
        throw new CraftError("unknown", 0, "OUTCOME_UNKNOWN");
      };
      const result = await upsertCraftLibrary(
        mock.client,
        makeIntent(),
        detail,
      );
      expect(result).to.include({ outcome: "unknown", pendingCreate: true });
      const retry = await upsertCraftLibrary(
        mock.client,
        makeIntent(),
        detail,
        result,
      );
      expect(retry.outcome).to.equal("unknown");
      expect(writes).to.equal(1);
    });

    it("retains pending on explicit HTTP rejection rather than permitting blind replay", async function () {
      const mock = mockClient();
      mock.client.addCollectionItems = async () => {
        throw new CraftError("rejected", 400);
      };
      const result = await upsertCraftLibrary(
        mock.client,
        makeIntent(),
        detail,
      );
      expect(result).to.include({ outcome: "failed", pendingCreate: true });
      expect(mock.listCount()).to.equal(1);
    });

    it("never trusts a successful write response without matching readback", async function () {
      const mock = mockClient();
      mock.client.addCollectionItems = async () => ({
        items: [{ id: "claimed" }],
      });
      const result = await upsertCraftLibrary(
        mock.client,
        makeIntent(),
        detail,
      );
      expect(result).to.include({ outcome: "unknown", pendingCreate: true });
      expect(result.collectionItemId).to.equal(undefined);
    });

    it("reports unknown when an update readback still differs", async function () {
      const row = makeRow();
      row.title = "Old title";
      const mock = mockClient([row]);
      mock.client.updateCollectionItems = async () => ({});
      expect(
        (await upsertCraftLibrary(mock.client, makeIntent(), detail)).outcome,
      ).to.equal("unknown");
    });

    for (const raw of [
      { items: [], hasMore: true },
      { items: [], nextCursor: "next" },
      { items: [], pagination: {} },
      { items: [], pagination: { hasMore: false } },
      {},
      { items: [null] },
      { items: [{ id: "a", title: "A", properties: [] }] },
    ]) {
      it("rejects incomplete or malformed list", async function () {
        const mock = mockClient();
        mock.client.listCollectionItems = async () => raw;
        expect(
          (await upsertCraftLibrary(mock.client, makeIntent(), detail)).outcome,
        ).to.equal("failed");
        expect(mock.creates).to.have.length(0);
      });
    }

    for (const field of ["identity", "detailUrl", "doi"] as const) {
      it(`refuses non-text schema for ${field}`, async function () {
        const mock = mockClient();
        mock.client.getCollectionSchema = async () => ({
          properties: standardLibrarySchema("Papers").properties.map(
            (property) => ({
              ...property,
              type: property.key === field ? "url" : "text",
            }),
          ),
        });
        expect(
          (await upsertCraftLibrary(mock.client, makeIntent(), detail)).outcome,
        ).to.equal("failed");
        expect(mock.creates).to.have.length(0);
      });
    }

    it("rejects missing required, missing remote, and duplicate mappings", async function () {
      for (const fields of [
        { detailUrl: "detailUrl" },
        { identity: "identity" },
        { identity: "identity", detailUrl: "missing" },
        { identity: "identity", detailUrl: "identity" },
      ]) {
        const intent = makeIntent();
        intent.config.fields = fields;
        const mock = mockClient();
        expect(
          (await upsertCraftLibrary(mock.client, intent, detail)).outcome,
        ).to.equal("failed");
        expect(mock.creates).to.have.length(0);
      }
    });

    it("does not read or write a collection before detail success", async function () {
      const mock = mockClient();
      mock.client.getCollectionSchema = async () => {
        throw new Error("must not read");
      };
      expect(
        (
          await upsertCraftLibrary(mock.client, makeIntent(), {
            id: "",
            url: "",
          })
        ).outcome,
      ).to.equal("not-attempted");
      expect(mock.listCount()).to.equal(0);
    });

    it("cancels before write without a pending marker or remote write", async function () {
      for (const error of [
        new CraftError("cancelled", 0, "ABORTED"),
        new Error("approval expired"),
      ]) {
        const mock = mockClient();
        const result = await upsertCraftLibrary(
          mock.client,
          makeIntent(),
          detail,
          {},
          async () => {
            throw error;
          },
        );
        expect(result.outcome).to.equal("not-attempted");
        expect(result.pendingCreate).not.to.equal(true);
        expect(mock.creates).to.have.length(0);
      }
    });

    it("treats cancellation after write starts as unknown and does not read or write again", async function () {
      const mock = mockClient();
      mock.client.addCollectionItems = async () => {
        throw new CraftError("cancelled", 0, "ABORTED");
      };
      const result = await upsertCraftLibrary(
        mock.client,
        makeIntent(),
        detail,
      );
      expect(result).to.include({ outcome: "unknown", pendingCreate: true });
      expect(mock.listCount()).to.equal(1);
      expect(mock.updates).to.have.length(0);
    });
  });
});
