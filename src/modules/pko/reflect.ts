import type { ReauthoringEnvelope } from "../../types/layout";
import type {
  PaperKnowledgeObject,
  ReauthoringCandidate,
  SurfaceId,
} from "../../types/pko";
import { hashPkoText } from "./ingest";

export interface ReadBlock {
  id: string;
  markdown: string;
  lastModifiedBy?: string;
  lastModifiedAt?: number;
  writerTag?: string;
}

export interface VerifiedReadBaseline {
  envelope: ReauthoringEnvelope;
  anchorId: string;
  /** Exact text captured after a verified write, indexed by remote block ID. */
  blocks: Record<
    string,
    { text: string; pkoBlockId?: string; sectionId?: string }
  >;
}

/** Pure classification: absent identities/baselines are conflicts, never guessed mappings. */
export async function classifyChanges(
  pko: PaperKnowledgeObject,
  surface: SurfaceId,
  read: readonly ReadBlock[],
  baseline: VerifiedReadBaseline,
): Promise<ReauthoringCandidate[]> {
  const env = baseline.envelope;
  if (env.pkoId !== pko.pkoId || !env.surfaces.includes(surface))
    throw new Error("Readback envelope mismatch");
  const anchors = read.flatMap((block, index) =>
    block.id === baseline.anchorId ? [index] : [],
  );
  if (anchors.length !== 1)
    throw new Error("Readback anchor is missing or ambiguous");
  const ids = read.map(({ id }) => id);
  if (ids.some((id) => !id) || new Set(ids).size !== ids.length)
    throw new Error("Ambiguous readback block identities");
  const expectedOrder = Object.values(env.blockMap);
  const mapped = new Set(expectedOrder);
  const managed = read.slice(env.zones.syncStart, anchors[0]);
  if (
    managed.length !== mapped.size ||
    managed.some((block, index) => block.id !== expectedOrder[index])
  )
    throw new Error(
      "Synchronized blocks were inserted, deleted or moved; manual reconciliation required",
    );
  if (mapped.size !== Object.keys(baseline.blocks).length)
    throw new Error("Incomplete verified read baseline");
  const protectedIds = new Set(pko.userZoneBlockIds);
  const out: ReauthoringCandidate[] = [];
  for (const block of managed) {
    if (!mapped.has(block.id)) continue;
    const before = baseline.blocks[block.id];
    if (!before) throw new Error("Verified block baseline is missing");
    if (before.pkoBlockId && protectedIds.has(before.pkoBlockId)) continue;
    const afterHash = await hashPkoText(block.markdown);
    const beforeHash = await hashPkoText(before.text);
    if (afterHash === beforeHash) continue;
    const id = `rc_${await hashPkoText(JSON.stringify([env.envelopeId, surface, block.id, beforeHash, afterHash]))}`;
    out.push({
      id,
      pkoId: pko.pkoId,
      blockId: before.pkoBlockId,
      sectionId: before.sectionId,
      surface,
      beforeHash,
      beforeText: before.text,
      afterText: block.markdown,
      afterHash,
      modifiedBy: block.lastModifiedBy,
      modifiedAt: block.lastModifiedAt,
      guessedOrigin: "unknown",
      decision: "pending",
      envelopeId: env.envelopeId,
      remoteBlockId: block.id,
    });
  }
  return out;
}

/** Preserve processed and pending decisions when a readback is observed again. */
export function mergeCandidates(
  existing: readonly ReauthoringCandidate[],
  incoming: readonly ReauthoringCandidate[],
): ReauthoringCandidate[] {
  const merged = new Map(
    existing.map((candidate) => [candidate.id, candidate]),
  );
  for (const candidate of incoming) {
    if (!merged.has(candidate.id)) merged.set(candidate.id, candidate);
  }
  return [...merged.values()];
}
