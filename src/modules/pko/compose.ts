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

function composeAnnotation(
  block: PaperKnowledgeObject["blocks"][string],
): string {
  const parts = [block.md ?? block.text];
  const comment = block.annotationComment?.trim();
  if (comment) parts.push(`💬 ${comment}`);
  const metadata = [
    block.pageLabel?.trim() ? `第 ${block.pageLabel.trim()} 页` : "",
    block.annotationType?.trim() ?? "",
    ...(block.annotationTags ?? []).map((tag) => tag.trim()).filter(Boolean),
  ].filter(Boolean);
  if (metadata.length) parts.push(`📄 ${metadata.join(" · ")}`);
  return parts.filter(Boolean).join("\n");
}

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
  const validFindings = Object.values(pko.findings).filter(
    (finding) => !finding.stale,
  );
  const findingStates = {
    verified: 0,
    passage: 0,
    conservative: 0,
    unverified: 0,
  };
  for (const finding of validFindings) {
    const state = Object.hasOwn(findingStates, finding.citeState)
      ? finding.citeState
      : "unverified";
    findingStates[state]++;
  }
  const unprocessed = validFindings.length === 0;
  const quoteCitations = validFindings.flatMap(
    (finding) => finding.quoteCitations ?? [],
  );
  const blocks = pko.blockOrder.map((id) => pko.blocks[id]);
  for (const strategy of presets[specId]) {
    const findings = strategy === "evidence-ledger" ? validFindings : [];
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
      if (strategy === "user-annotations" && block.kind === "annotation") {
        return composeAnnotation(block);
      }
      if (
        strategy === "figure-cards" &&
        (block.kind === "figure" ||
          block.kind === "table" ||
          block.kind === "image")
      ) {
        const label = block.label || (block.kind === "table" ? "表格" : "图表");
        const page =
          Number.isSafeInteger(block.page) && (block.page ?? 0) > 0
            ? `第 ${block.page} 页`
            : "页码未提供";
        const asset = block.assetPath
          ? "本地素材已登记；远端预览未验证"
          : "素材不可用，保留图注";
        return [label, page, block.caption || block.text, asset]
          .filter(Boolean)
          .join(" · ");
      }
      const override = pko.reauthoringOverrides?.find(
        (entry) => entry.blockId === block.blockId && entry.slotId === strategy,
      );
      return override?.text ?? block.md ?? block.text;
    });
    fragments.push(
      ...findings.map(
        (finding) =>
          `${finding.citeState === "unverified" ? "[未核实] " : ""}${finding.claim}`,
      ),
    );
    if (strategy === "evidence-ledger" && unprocessed) fragments.push("未加工");
    const rendered = fragments.join("\n\n");
    const slot = {
      slotId: strategy,
      heading: headings[strategy],
      owner:
        strategy === "user-annotations" ? ("user" as const) : ("ai" as const),
      blockIds: [
        ...selected.map((block) => block.blockId),
        ...findings.map((finding) => finding.id),
      ],
      evidenceRefs,
      rendered,
    };
    slots.push({ ...slot, digest: await hashPkoText(JSON.stringify(slot)) });
  }
  return {
    pkoId: pko.pkoId,
    specId,
    slots,
    unprocessed,
    findingStates,
    quoteCitations,
    payloadDigest: await hashPkoText(
      JSON.stringify([
        pko.pkoId,
        specId,
        unprocessed,
        findingStates,
        quoteCitations,
        slots.map((slot) => slot.digest),
      ]),
    ),
  };
}
