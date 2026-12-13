import type { ComposeTree, PaperKnowledgeObject } from "../../types/pko";
import { hashPkoText } from "./ingest";

function formatWebSourceAnchor(
  value: unknown,
  findingId: string,
  anchorIndex: number,
): string {
  if (!value || typeof value !== "object" || Array.isArray(value))
    return `网页来源 ${anchorIndex} · 结论 ${findingId}\n来源结构不可识别`;
  const anchor = value as Record<string, unknown>;
  const id =
    typeof anchor.id === "string" && /^[A-Za-z0-9_-]{1,128}$/.test(anchor.id)
      ? anchor.id
      : undefined;
  const placement =
    anchor.placement === "inline" || anchor.placement === "end"
      ? anchor.placement
      : undefined;
  const phrases = Array.isArray(anchor.phrases)
    ? anchor.phrases
        .filter(
          (phrase): phrase is string =>
            typeof phrase === "string" && phrase.trim().length > 0,
        )
        .slice(0, 20)
    : [];
  const sources = Array.isArray(anchor.sources) ? anchor.sources : [];
  const urls = sources.flatMap((source) => {
    if (!source || typeof source !== "object" || Array.isArray(source))
      return [];
    const raw = (source as Record<string, unknown>).url;
    if (typeof raw !== "string" || raw.length > 2048) return [];
    try {
      const parsed = new URL(raw);
      if (
        (parsed.protocol !== "https:" && parsed.protocol !== "http:") ||
        !parsed.hostname ||
        parsed.username ||
        parsed.password
      )
        return [];
      return [parsed.toString()];
    } catch {
      return [];
    }
  });
  const label = id
    ? `网页来源 ${id}`
    : `网页来源 ${anchorIndex}（宿主未提供标识）`;
  const lines = [
    `${label} · 结论 ${findingId}${placement ? ` · ${placement}` : ""}`,
  ];
  if (phrases.length) lines.push(...phrases.map((phrase) => `摘录：${phrase}`));
  if (urls.length)
    lines.push(...[...new Set(urls)].map((url) => `来源：${url}`));
  else lines.push("来源 URL 未提供或不符合安全格式");
  return lines.join("\n");
}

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
  const webAnchors = validFindings.flatMap((finding) =>
    (finding.webSourceAnchors ?? []).map((anchor, index) => ({
      finding,
      anchor,
      index: index + 1,
    })),
  );
  const webSlot = {
    slotId: "web-sources",
    heading: "网页来源",
    owner: "ai" as const,
    blockIds: webAnchors.map(({ finding }) => finding.id),
    evidenceRefs: webAnchors.map(({ finding }) => finding.id),
    rendered: webAnchors.length
      ? webAnchors
          .map(({ finding, anchor, index }) =>
            formatWebSourceAnchor(anchor, finding.id, index),
          )
          .join("\n\n")
      : unprocessed
        ? "未加工：宿主未提供网页来源"
        : "宿主未提供网页来源",
  };
  slots.push({
    ...webSlot,
    digest: await hashPkoText(JSON.stringify(webSlot)),
  });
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
