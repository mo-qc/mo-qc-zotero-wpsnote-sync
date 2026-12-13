import { expect } from "chai";
import { composePaper } from "../../src/modules/pko/compose";
import { assemblePaper } from "../../src/modules/pko/ingest";
import { resolveSections } from "../../src/modules/pko/structure";
import type { PkoFinding } from "../../src/types/pko";

async function paper() {
  const markdown = "# Results\n\nSource paragraph.";
  return assemblePaper(
    {
      id: 1,
      libraryID: 1,
      key: "COMPOSE",
      getField: () => "Title",
    } as unknown as Zotero.Item,
    {
      ...resolveSections(markdown, undefined),
      markdown,
      source: { kind: "abstract", attachmentId: 0 },
      sourceFingerprint: "source",
      totalPages: 0,
      parseQueued: false,
    },
  );
}

describe("PKO compose", function () {
  it("figure-card slot preserves labels, source pages and missing-asset degradation", async function () {
    const pko = await paper();
    const blockId = `${pko.pkoId}:figure:source`;
    pko.blocks[blockId] = {
      blockId,
      sectionId: "syn0",
      sectionPath: "Results",
      kind: "figure",
      owner: "source",
      stale: false,
      sourceHash: "hash",
      text: "Yield curve",
      label: "Figure 2",
      caption: "Yield curve by treatment",
      page: 7,
    };
    pko.blockOrder.push(blockId);
    pko.sections[0].blockIds.push(blockId);
    const tree = await composePaper(pko, "reading-ledger");
    const slot = tree.slots.find(({ slotId }) => slotId === "figure-cards");
    expect(slot?.rendered).to.include("Figure 2");
    expect(slot?.rendered).to.include("第 7 页");
    expect(slot?.rendered).to.include("Yield curve by treatment");
    expect(slot?.rendered).to.include("素材不可用");
    expect(slot?.blockIds).to.include(blockId);
  });

  it("annotation-first preset puts primary annotations first without dropping text", async function () {
    const pko = await paper();
    const blockId = `${pko.pkoId}:annotation:ABCDEFGH`;
    pko.blocks[blockId] = {
      blockId,
      sectionId: "syn0",
      sectionPath: "Results",
      kind: "annotation",
      owner: "source",
      stale: false,
      sourceHash: "annotation-source",
      text: "Highlighted sentence",
      annotationComment: "Check cohort size",
      annotationType: "highlight",
      annotationTags: ["methods"],
      pageLabel: "4",
    };
    pko.blockOrder.push(blockId);
    const tree = await composePaper(pko, "annotation-first");
    expect(tree.slots[0].slotId).to.equal("user-annotations");
    expect(tree.slots[0].rendered).to.include("Highlighted sentence");
    expect(tree.slots[0].rendered).to.include("💬 Check cohort size");
    expect(tree.slots[0].rendered).to.include("第 4 页 · highlight · methods");
    expect(tree.slots[0].blockIds).to.include(blockId);
  });

  it("renders host web anchors in a separate traceable source slot", async function () {
    const pko = await paper();
    const finding: PkoFinding = {
      id: "finding-web",
      sectionId: "syn0",
      claim: "Host claim",
      quoteIds: [],
      citeState: "conservative",
      webAnchorIds: ["W-1"],
      sourceHash: "source",
      createdAt: 1,
      stale: false,
      webSourceAnchors: [
        {
          offset: 22,
          placement: "inline",
          phrases: ["supporting phrase"],
          sources: [
            { url: "https://example.org/paper" },
            { url: "javascript:alert(1)" },
          ],
        },
        { sources: [{ url: "https://user:secret@example.org/private" }] },
      ],
    };
    pko.findings = { [finding.id]: finding };
    const tree = await composePaper(pko, "reading-ledger");
    const web = tree.slots.find((slot) => slot.slotId === "web-sources");
    const academic = tree.slots.find(
      (slot) => slot.slotId === "evidence-ledger",
    );
    expect(web?.rendered).to.include("supporting phrase");
    expect(web?.rendered).to.include("https://example.org/paper");
    expect(web?.rendered).not.to.include("javascript:");
    expect(web?.rendered).to.include("未提供标识");
    expect(web?.rendered).to.include("来源 URL 未提供或不符合安全格式");
    expect(web?.blockIds).to.deep.equal(["finding-web", "finding-web"]);
    expect(academic?.rendered).not.to.include("https://example.org/paper");
    expect(tree.payloadDigest).to.be.a("string");
  });

  it("leaves an unprocessed PKO unchanged and invents no evidence", async function () {
    const pko = await paper();
    const before = JSON.stringify(pko);
    const tree = await composePaper(pko, "reading-ledger");
    const ledger = tree.slots.find((slot) => slot.slotId === "evidence-ledger");
    expect(tree.unprocessed).to.be.true;
    expect(ledger?.rendered).to.equal("未加工");
    expect(ledger?.evidenceRefs).to.deep.equal([]);
    expect(tree.quoteCitations).to.deep.equal([]);
    expect(JSON.stringify(pko)).to.equal(before);
  });

  it("keeps current citations traceable and excludes stale findings", async function () {
    const pko = await paper();
    const current: PkoFinding = {
      id: "current",
      sectionId: "",
      claim: "Host result [[cite:Q_1]]",
      quoteIds: ["Q_1"],
      quoteCitations: [{ id: "Q_1", anchorMatch: "passage" }],
      citeState: "passage",
      webAnchorIds: [],
      sourceHash: "source",
      createdAt: 1,
      stale: false,
    };
    pko.findings = {
      current,
      stale: {
        ...current,
        id: "stale",
        claim: "old",
        quoteIds: ["Q_2"],
        stale: true,
      },
    };
    const tree = await composePaper(pko, "reading-ledger");
    const ledger = tree.slots.find((slot) => slot.slotId === "evidence-ledger");
    expect(tree.unprocessed).to.be.false;
    expect(ledger?.rendered).to.equal(current.claim);
    expect(ledger?.blockIds).to.deep.equal(["current"]);
    expect(ledger?.evidenceRefs).to.deep.equal(["Q_1"]);
    expect(tree.quoteCitations).to.deep.equal(current.quoteCitations);
    expect(pko.findings.current.usage).to.equal(undefined);
    current.stale = true;
    const invalidated = await composePaper(pko, "reading-ledger");
    expect(invalidated.unprocessed).to.be.true;
    expect(invalidated.quoteCitations).to.deep.equal([]);
    expect(invalidated.payloadDigest).not.to.equal(tree.payloadDigest);
  });
});
