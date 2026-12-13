import { PARTITION_PHRASE } from "../../../utils/partition";
import type { LayoutBlock, ReauthoringEnvelope } from "../../../types/layout";
import type { SurfaceId } from "../../../types/pko";

interface EnvelopeBinding {
  pkoId: string;
  composeDigest: string;
  surface: SurfaceId;
  profileId: string;
  envelopeId: string;
  writerTag: string;
  writtenAt: number;
  blocks: readonly LayoutBlock[];
  /** Ordered IDs of verified synchronized blocks, excluding envelope and anchor. */
  synchronizedIds: readonly string[];
  syncStart: number;
  /**
   * Verified anchor index. Omit when an envelope block is written between the
   * synchronized slice and the anchor (then anchor = syncStart + len + 1).
   * Pass the verified marker index when the document has no envelope block.
   */
  anchorIndex?: number;
}

/** Bind only an already verified synchronized slice. Never pass an entire document. */
export function bindLayoutEnvelope(
  input: EnvelopeBinding,
): ReauthoringEnvelope {
  const { blocks, synchronizedIds, syncStart } = input;
  const anchor =
    input.anchorIndex !== undefined
      ? input.anchorIndex
      : syncStart + blocks.length + 1;
  const keys = blocks.map((block) => block.idempotencyKey);
  if (
    blocks.length === 0 ||
    blocks.length !== synchronizedIds.length ||
    !Number.isSafeInteger(syncStart) ||
    syncStart < 0 ||
    (input.anchorIndex !== undefined &&
      input.anchorIndex !== syncStart + blocks.length &&
      input.anchorIndex !== syncStart + blocks.length + 1) ||
    !Number.isSafeInteger(anchor + 1) ||
    new Set(keys).size !== keys.length ||
    new Set(synchronizedIds).size !== synchronizedIds.length ||
    synchronizedIds.some((id) => !id.trim()) ||
    keys.some(
      (key) =>
        !key.startsWith(`${input.pkoId}:`) ||
        !key.endsWith(`:${input.surface}`),
    )
  )
    throw new Error("Invalid synchronized layout binding");
  return {
    envelopeId: input.envelopeId,
    pkoId: input.pkoId,
    composeDigest: input.composeDigest,
    surfaces: [input.surface],
    zones: { syncStart, anchor, userStart: anchor + 1 },
    blockMap: Object.fromEntries(
      keys.map((key, index) => [key, synchronizedIds[index]]),
    ),
    writerTag: input.writerTag,
    writtenAt: input.writtenAt,
    layoutProfileId: input.profileId,
  };
}

interface CraftReadbackBinding extends Omit<
  EnvelopeBinding,
  "synchronizedIds" | "surface"
> {
  readback: readonly { id?: string; markdown?: string }[];
  anchorId: string;
  envelopeBlockId: string;
}

/** Recognize an exact top-level synchronized slice, never a handwritten lookalike. */
export function bindVerifiedCraftReadback(input: CraftReadbackBinding) {
  const { readback, anchorId, envelopeBlockId, syncStart, blocks } = input;
  const frequency = new Map<string, number>();
  for (const { id } of readback) {
    if (id) frequency.set(id, (frequency.get(id) ?? 0) + 1);
  }
  const envelopeIndex = syncStart + blocks.length;
  const anchorIndex = envelopeIndex + 1;
  if (
    !anchorId.trim() ||
    !envelopeBlockId.trim() ||
    anchorId === envelopeBlockId ||
    readback[anchorIndex]?.id !== anchorId ||
    !readback[anchorIndex]?.markdown?.includes(PARTITION_PHRASE) ||
    readback[envelopeIndex]?.id !== envelopeBlockId ||
    readback
      .slice(0, anchorIndex)
      .some((row) => row.markdown?.includes(PARTITION_PHRASE)) ||
    frequency.get(anchorId) !== 1 ||
    frequency.get(envelopeBlockId) !== 1
  )
    throw new Error("Unverified Craft partition boundary");
  const synchronizedIds = blocks.map((block, index) => {
    const row = readback[syncStart + index];
    if (
      !row?.id ||
      row.markdown !== block.markdown ||
      frequency.get(row.id) !== 1
    )
      throw new Error("Craft synchronized content mismatch");
    return row.id;
  });
  return bindLayoutEnvelope({ ...input, surface: "craft", synchronizedIds });
}
