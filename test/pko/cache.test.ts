import { expect } from "chai";
import { createPaperKnowledgePreparer } from "../../src/modules/pko";
import type { PaperKnowledgeObject } from "../../src/types/pko";

const pko = {
  pkoId: "1:CACHE",
  sourceFingerprint: "source",
  cacheFingerprint: "same",
  attachmentId: 7,
  totalChars: 42,
  title: "Cache",
  sections: [],
  blocks: {},
  blockOrder: [],
  source: {
    kind: "mineru-cache",
    attachmentId: 7,
    fullMdPath: "/cache/full.md",
  },
} as unknown as PaperKnowledgeObject;

describe("PKO ingestion cache", function () {
  it("returns a cached PKO without reading full text or saving it again", async function () {
    let reads = 0;
    let saves = 0;
    const prepare = createPaperKnowledgePreparer({
      load: async () => pko,
      save: async () => void (saves += 1),
      fingerprint: async () => "same",
      sourceFingerprint: async () => undefined,
      ingest: async () => {
        reads += 1;
        throw new Error("full text should not be read");
      },
      assemble: async () => pko,
      compose: async () => ({
        pkoId: pko.pkoId,
        specId: "reading-ledger",
        slots: [],
        payloadDigest: "cached",
      }),
    });
    const result = await prepare({
      libraryID: 1,
      key: "CACHE",
      getField: () => "Cache",
    } as Zotero.Item);
    expect(result.pko).to.equal(pko);
    expect(result.preview.payloadDigest).to.equal("cached");
    expect(reads).to.equal(0);
    expect(saves).to.equal(0);
  });

  describe("PKO abstract cache", function () {
    const abstractPko = {
      ...pko,
      pkoId: "1:ABSTRACT",
      title: "Abstract paper",
      sourceFingerprint: "abstract-fingerprint",
      cacheFingerprint: undefined,
      source: { kind: "abstract", attachmentId: 0 },
    } as unknown as PaperKnowledgeObject;

    it("refreshes the abstract PKO when a MinerU cache appears", async function () {
      let ingests = 0;
      const prepare = createPaperKnowledgePreparer({
        load: async () => abstractPko,
        fingerprint: async () => "new-mineru-cache",
        sourceFingerprint: async () => "abstract-fingerprint",
        ingest: async () => {
          ingests++;
          return {} as never;
        },
        assemble: async () => abstractPko,
        compose: async () => ({
          pkoId: abstractPko.pkoId,
          specId: "reading-ledger",
          slots: [],
          payloadDigest: "refreshed-abstract",
        }),
      });
      await prepare({
        libraryID: 1,
        key: "ABSTRACT",
        getField: () => "Abstract paper",
      } as Zotero.Item);
      expect(ingests).to.equal(1);
    });

    it("returns an unchanged abstract PKO without ingesting or saving it again", async function () {
      let ingests = 0;
      let saves = 0;
      let fingerprints = 0;
      const prepare = createPaperKnowledgePreparer({
        load: async () => abstractPko,
        save: async () => void (saves += 1),
        fingerprint: async () => undefined,
        sourceFingerprint: async () => {
          fingerprints++;
          return "abstract-fingerprint";
        },
        ingest: async () => {
          ingests++;
          throw new Error("abstract should not be ingested again");
        },
        assemble: async () => abstractPko,
        compose: async () => ({
          pkoId: abstractPko.pkoId,
          specId: "reading-ledger",
          slots: [],
          payloadDigest: "cached-abstract",
        }),
      });
      const result = await prepare({
        libraryID: 1,
        key: "ABSTRACT",
        getField: () => "Abstract paper",
      } as Zotero.Item);
      expect(result.pko).to.equal(abstractPko);
      expect(result.preview.payloadDigest).to.equal("cached-abstract");
      expect({ ingests, saves, fingerprints }).to.deep.equal({
        ingests: 0,
        saves: 0,
        fingerprints: 1,
      });
    });

    it("ingests again when the abstract source fingerprint changes", async function () {
      let ingests = 0;
      let saves = 0;
      const prepare = createPaperKnowledgePreparer({
        load: async () => abstractPko,
        save: async () => void (saves += 1),
        fingerprint: async () => undefined,
        sourceFingerprint: async () => "changed-fingerprint",
        ingest: async () => {
          ingests++;
          return {} as never;
        },
        assemble: async () => abstractPko,
        compose: async () => ({
          pkoId: abstractPko.pkoId,
          specId: "reading-ledger",
          slots: [],
          payloadDigest: "refreshed-abstract",
        }),
      });
      const result = await prepare({
        libraryID: 1,
        key: "ABSTRACT",
        getField: () => "Abstract paper",
      } as Zotero.Item);
      expect(result.preview.payloadDigest).to.equal("refreshed-abstract");
      expect({ ingests, saves }).to.deep.equal({ ingests: 1, saves: 1 });
    });
  });
});
