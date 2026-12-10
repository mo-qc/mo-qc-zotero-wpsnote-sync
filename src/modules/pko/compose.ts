import type { ComposeTree, PaperKnowledgeObject } from "../../types/pko";
import { hashPkoText } from "./ingest";

const presets = {
  "reading-ledger": [
    "extract",
    "evidence-ledger",
    "figure-cards",
    "user-annotations",
  ],
  "annotation-first": ["user-annotations", "extract", "evidence-ledger"],
  "figure-notes": ["figure-cards", "extract", "evidence-ledger"],
  "comparative-review": ["extract", "evidence-ledger", "user-annotations"],
  "peer-review": ["evidence-ledger", "verbatim", "user-annotations"],
} as const;

const headings = {
  extract: "章节要点",
  verbatim: "章节原文",
  "evidence-ledger": "证据台账",
  "figure-cards": "图表",
  "user-annotations": "批注与手写",
};

export async function composePaper(
  pko: PaperKnowledgeObject,
  specId: keyof typeof presets,
): Promise<ComposeTree> {
  const slots: ComposeTree["slots"] = [];
  const blocks = pko.blockOrder.map((id) => pko.blocks[id]);
  for (const strategy of presets[specId]) {
    const findings =
      strategy === "evidence-ledger"
        ? Object.values(pko.findings).filter((finding) => !finding.stale)
        : [];
    const selected = blocks.filter((block) => {
      switch (strategy) {
        case "verbatim":
          return block.owner === "source" && block.md !== undefined;
        case "extract":
          return (
            block.owner === "source" &&
            (block.kind === "heading" || block.kind === "paragraph")
          );
        case "user-annotations":
          return block.kind === "annotation" || block.owner === "user";
        case "figure-cards":
          return ["figure", "table", "image", "caption"].includes(block.kind);
        case "evidence-ledger":
          return block.kind === "citation";
      }
    });
    const evidenceRefs = [
      ...new Set([
        ...selected.flatMap((block) => block.evidence?.quoteIds ?? []),
        ...findings.flatMap((finding) => finding.quoteIds),
      ]),
    ];
    const fragments = selected.map((block) => {
      if (
        strategy === "figure-cards" &&
        block.kind === "figure" &&
        !block.assetPath
      )
        return `${block.text}（图像不可用）`;
      return block.md ?? block.text;
    });
    fragments.push(
      ...findings.map(
        (finding) =>
          `${finding.quoteIds.length ? "" : "[未核实] "}${finding.claim}`,
      ),
    );
    const rendered = fragments.join("\n\n");
    const slot = {
      slotId: strategy,
      heading: headings[strategy],
      owner:
        strategy === "user-annotations" ? ("user" as const) : ("ai" as const),
      blockIds: selected.map((block) => block.blockId),
      evidenceRefs,
      rendered,
    };
    slots.push({ ...slot, digest: await hashPkoText(JSON.stringify(slot)) });
  }
  return {
    pkoId: pko.pkoId,
    specId,
    slots,
    payloadDigest: await hashPkoText(
      JSON.stringify(slots.map((slot) => slot.digest)),
    ),
  };
}
