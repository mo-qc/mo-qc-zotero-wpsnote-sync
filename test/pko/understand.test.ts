import { expect } from "chai";
import type { AnalysisOutcome } from "../../src/modules/analysis/runner";

const outcome: AnalysisOutcome = {
  ok: true,
  markdown: "## Result\n\n  Host claim [[cite:Q_1]]\n",
  body: {
    kind: "agent-context",
    text: "",
    pages: 0,
    attachmentId: null,
    attachmentName: "",
  },
  elapsedMs: 12,
  quotes: [{ id: "Q_1", anchorMatch: "passage" }],
  sources: { webPages: 2 },
};

describe("PKO host outcome bridge", function () {
  it("preserves the host claim and keeps academic evidence separate from web counts", async function () {
    const { mapAnalysisOutcome } =
      await import("../../src/modules/pko/understand");
    const finding = await mapAnalysisOutcome(outcome, {
      sectionId: "results",
      sourceHash: "source",
      skillId: "reading",
      skillVersion: "1:revision",
    });
    expect(finding).to.include({
      claim: outcome.markdown,
      sectionId: "results",
      sourceHash: "source",
      citeState: "passage",
      skillId: "reading",
      skillVersion: "1:revision",
    });
    expect(finding?.quoteIds).to.deep.equal(["Q_1"]);
    expect(finding?.quoteCitations).to.deep.equal(outcome.quotes);
    expect(finding?.webAnchorIds).to.deep.equal([]);
    expect(finding?.usage).to.equal(undefined);
  });

  it("maps all four citation states using the selected attachment fingerprint", async function () {
    const { mapAnalysisOutcome } =
      await import("../../src/modules/pko/understand");
    const binding = {
      sectionId: "results",
      sourceHash: "source",
      attachmentId: 12,
      attachmentFingerprint: "120:300",
    };
    const quote = { id: "Q_1", contextItemId: 12 };
    const verified = {
      ...quote,
      pageHintIndex: 0,
      attachmentFingerprint: binding.attachmentFingerprint,
    };
    for (const [citeState, entry] of [
      ["verified", verified],
      ["passage", { ...quote, anchorMatch: "passage" }],
      ["conservative", quote],
      ["unverified", { ...verified, attachmentFingerprint: "120:301" }],
    ] as const) {
      const finding = await mapAnalysisOutcome(
        { ...outcome, quotes: [entry] },
        binding,
      );
      expect(finding?.citeState).to.equal(citeState);
      expect(finding?.sectionId).to.equal("results");
    }
  });

  it("produces no finding for failed or empty outcomes", async function () {
    const { mapAnalysisOutcome } =
      await import("../../src/modules/pko/understand");
    const binding = { sectionId: "results", sourceHash: "source" };
    expect(
      await mapAnalysisOutcome({ ...outcome, ok: false }, binding),
    ).to.equal(undefined);
    expect(
      await mapAnalysisOutcome({ ...outcome, markdown: " \n" }, binding),
    ).to.equal(undefined);
  });
});
