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
});
