import type { PkoFinding } from "../../types/pko";
import type { AnalysisOutcome } from "../analysis/runner";
import { hashPkoText } from "./ingest";

interface FindingBinding {
  sectionId: string;
  sourceHash: string;
  skillId?: string;
  skillVersion?: string;
  attachmentFingerprint?: string;
  attachmentId?: number;
  itemId?: number;
}

export async function mapAnalysisOutcome(
  outcome: AnalysisOutcome,
  binding: FindingBinding,
): Promise<PkoFinding | undefined> {
  if (!outcome.ok || !outcome.markdown.trim()) return undefined;

  const quoteCitations = outcome.quotes ?? [];
  const rows = new Map<string, Record<string, unknown>>();
  for (const entry of quoteCitations) {
    if (!entry || typeof entry !== "object") continue;
    const quote = entry as Record<string, unknown>;
    if (typeof quote.id === "string") rows.set(quote.id, quote);
  }
  const quoteIds = new Set<string>();
  for (const [, ids] of outcome.markdown.matchAll(
    /\[\[(?:cite|quote):([^\]]+)\]\]/g,
  )) {
    for (const rawId of ids.split(",")) {
      const id = rawId.trim();
      if (/^Q_[\w-]+$/.test(id)) quoteIds.add(id);
    }
  }
  const states = [...quoteIds].map((id): PkoFinding["citeState"] => {
    const quote = rows.get(id);
    if (
      !quote ||
      (quote.itemId != null && quote.itemId !== binding.itemId) ||
      (quote.contextItemId != null &&
        quote.contextItemId !== binding.attachmentId)
    )
      return "unverified";
    const fingerprint = binding.attachmentFingerprint;
    const sourceFingerprint =
      typeof quote.sourceFingerprint === "string" &&
      /^\d+:\d+(?:\.\d+)?$/.test(quote.sourceFingerprint)
        ? quote.sourceFingerprint
        : undefined;
    if (
      fingerprint &&
      ((sourceFingerprint && sourceFingerprint !== fingerprint) ||
        (quote.attachmentFingerprint != null &&
          quote.attachmentFingerprint !== fingerprint))
    )
      return "unverified";
    if (
      fingerprint &&
      quote.contextItemId === binding.attachmentId &&
      (quote.attachmentFingerprint === fingerprint ||
        sourceFingerprint === fingerprint) &&
      typeof quote.pageHintIndex === "number" &&
      Number.isSafeInteger(quote.pageHintIndex) &&
      quote.pageHintIndex >= 0
    )
      return "verified";
    if (
      quote.anchorMatch === "passage" ||
      quote.sourceMatchSource === "context-text"
    )
      return "passage";
    return "conservative";
  });
  const citeState =
    (["unverified", "conservative", "passage", "verified"] as const).find(
      (state) => states.includes(state),
    ) ?? "unverified";
  const { usage } = outcome;
  return {
    id: await hashPkoText(
      JSON.stringify([
        binding.sectionId,
        binding.sourceHash,
        binding.skillId,
        binding.skillVersion,
        outcome.markdown,
      ]),
    ),
    sectionId: binding.sectionId,
    sourceHash: binding.sourceHash,
    claim: outcome.markdown,
    quoteIds: [...quoteIds],
    quoteCitations,
    citeState,
    webAnchorIds: [
      ...new Set(
        (outcome.webSourceAnchors ?? []).flatMap((anchor) => {
          if (!anchor || typeof anchor !== "object" || !("id" in anchor))
            return [];
          return typeof anchor.id === "string" && anchor.id ? [anchor.id] : [];
        }),
      ),
    ],
    ...(outcome.webSourceAnchors
      ? { webSourceAnchors: outcome.webSourceAnchors }
      : {}),
    ...(outcome.sources ? { sources: outcome.sources } : {}),
    ...(binding.skillId ? { skillId: binding.skillId } : {}),
    ...(binding.skillVersion ? { skillVersion: binding.skillVersion } : {}),
    ...(usage
      ? {
          usage: {
            inputTokens: usage.inputTokens,
            outputTokens: usage.outputTokens,
            contextTokens: usage.contextTokens,
            contextWindow: usage.contextWindow,
            authoritative: usage.contextWindowIsAuthoritative,
          },
        }
      : {}),
    originSurface: "agent",
    createdAt: Date.now(),
    stale: false,
  };
}
