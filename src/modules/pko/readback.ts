import { parseReadback, readbackFailureMessage } from "./readbackAdapter";
import type { ReauthoringCandidate, SurfaceId } from "../../types/pko";
import {
  classifyChanges,
  type ReadBlock,
  type VerifiedReadBaseline,
} from "./reflect";
import { pkoStore } from "./store";
import { getCraftConfig } from "../../utils/prefs";
import { getCraftClient } from "../craftClient";

export async function recordVerifiedBaseline(
  id: string,
  surface: SurfaceId,
  target: string,
  baseline: VerifiedReadBaseline,
) {
  const mapKeys = Object.keys(baseline.envelope.blockMap);
  const mapIds = Object.values(baseline.envelope.blockMap);
  if (
    baseline.envelope.pkoId !== id ||
    !baseline.envelope.surfaces.includes(surface) ||
    !baseline.envelope.composeDigest ||
    !baseline.envelope.writerTag ||
    !Number.isFinite(baseline.envelope.writtenAt) ||
    !baseline.anchorId ||
    mapKeys.length === 0 ||
    new Set(mapKeys).size !== mapKeys.length ||
    new Set(mapIds).size !== mapIds.length ||
    mapIds.length !== Object.keys(baseline.blocks).length ||
    mapIds.some((remoteId) => !baseline.blocks[remoteId])
  )
    throw new Error("Baseline target mismatch");
  return pkoStore.update(id, (draft) => {
    if (
      draft.pkoId !== id ||
      draft.composeTree?.payloadDigest !== baseline.envelope.composeDigest
    )
      throw new Error(
        "PKO must contain the approved ComposeTree before binding the remote baseline",
      );
    const current = draft.views[surface];
    if (
      current?.target === target &&
      current.envelopeId === baseline.envelope.envelopeId &&
      JSON.stringify(current.readBaseline) === JSON.stringify(baseline)
    )
      return false;
    draft.views[surface] = {
      surface,
      target,
      envelopeId: baseline.envelope.envelopeId,
      lastRenderedHash: baseline.envelope.composeDigest,
      lastSyncAt: baseline.envelope.writtenAt,
      readBaseline: JSON.parse(JSON.stringify(baseline)),
    };
  });
}

/** interactive=false never changes disk or notification state. */
export async function reflectReadback(
  id: string,
  surface: SurfaceId,
  blocks: readonly ReadBlock[],
  interactive: boolean,
  expected?: {
    target: string;
    baseline: VerifiedReadBaseline;
    signal?: AbortSignal;
  },
) {
  if (expected?.signal?.aborted) return [];
  const pko = await pkoStore.readOnly(id);
  const baseline = pko?.views[surface]?.readBaseline;
  if (!pko || !baseline)
    throw new Error(
      "No verified readback baseline; synchronize an approved preview first",
    );
  const target = pko.views[surface]?.target;
  if (
    expected &&
    (target !== expected.target ||
      JSON.stringify(baseline) !== JSON.stringify(expected.baseline))
  )
    throw new Error("Readback target or baseline changed during fetch");
  if (baseline.envelope.zones.syncStart !== 0)
    throw new Error(
      "Unsupported readback geometry; manual reconciliation required",
    );
  const mappedIds = new Set(Object.values(baseline.envelope.blockMap));
  if (
    mappedIds.size !== Object.keys(baseline.envelope.blockMap).length ||
    mappedIds.size !== Object.keys(baseline.blocks).length ||
    [...mappedIds].some((remoteId) => !baseline.blocks[remoteId])
  )
    throw new Error("Incomplete or ambiguous verified readback baseline");
  const anchorIndex = blocks.findIndex(
    (block) => block.id === baseline.anchorId,
  );
  if (anchorIndex < 0) throw new Error("Readback anchor is missing");
  const supplied = blocks.slice(baseline.envelope.zones.syncStart, anchorIndex);
  if (
    supplied.length !== mappedIds.size ||
    supplied.some((block) => !mappedIds.has(block.id))
  )
    throw new Error(
      "Synchronized blocks changed structure; manual reconciliation required",
    );
  const incoming = await classifyChanges(pko, surface, blocks, baseline);
  if (incoming.some((candidate) => !candidate.blockId))
    throw new Error("Readback block cannot be mapped to a PKO source block");
  if (!interactive) return incoming;
  const changedIds = new Set(
    incoming.map((candidate) => candidate.remoteBlockId),
  );
  if (
    changedIds.size &&
    (!target ||
      !baseline.envelope.writerTag ||
      supplied.some(
        (block) =>
          changedIds.has(block.id) &&
          (!block.writerTag?.trim() ||
            !block.lastModifiedBy?.trim() ||
            !Number.isFinite(block.lastModifiedAt) ||
            (block.lastModifiedAt ?? 0) <= 0),
      ))
  )
    throw new Error(
      "Readback source metadata is incomplete; no candidates were saved",
    );
  let newlyAdded: ReauthoringCandidate[] = [];
  await pkoStore.update(id, (draft) => {
    if (expected?.signal?.aborted) return false;
    if (
      draft.views[surface]?.target !== target ||
      JSON.stringify(draft.userZoneBlockIds) !==
        JSON.stringify(pko.userZoneBlockIds) ||
      draft.sourceFingerprint !== pko.sourceFingerprint ||
      draft.composeTree?.payloadDigest !== pko.composeTree?.payloadDigest ||
      JSON.stringify(draft.views[surface]?.readBaseline) !==
        JSON.stringify(baseline)
    )
      throw new Error(
        "PKO or synchronization baseline changed during readback",
      );
    const existing = new Map(
      draft.candidates.map((candidate) => [candidate.id, candidate]),
    );
    newlyAdded = incoming.filter((candidate) => !existing.has(candidate.id));
    if (newlyAdded.length) draft.candidates.push(...newlyAdded);
    let metadataChanged = false;
    for (const candidate of incoming) {
      const stored = existing.get(candidate.id);
      if (!stored || stored.decision !== "pending") continue;
      if (!stored.modifiedBy && candidate.modifiedBy) {
        stored.modifiedBy = candidate.modifiedBy;
        metadataChanged = true;
      }
      if (!stored.modifiedAt && candidate.modifiedAt) {
        stored.modifiedAt = candidate.modifiedAt;
        metadataChanged = true;
      }
    }
    if (!newlyAdded.length && !metadataChanged) return false;
    draft.views[surface]!.lastReadAt = Date.now();
  });
  return newlyAdded;
}

/** Explicit read-only Craft adapter. Missing or ambiguous baselines fail closed. */
export async function reflectCraftReadback(
  id: string,
  interactive = true,
  signal?: AbortSignal,
) {
  if (signal?.aborted) return [];
  const pko = await pkoStore.readOnly(id);
  const baseline = pko?.views.craft?.readBaseline;
  const target = pko?.views.craft?.target;
  if (!pko || !baseline || !target)
    throw new Error(
      "Craft has no verified envelope baseline; synchronize an approved layout first",
    );
  if (baseline.envelope.envelopeId !== pko.views.craft?.envelopeId)
    throw new Error(
      "Craft envelope identity changed; manual reconciliation required",
    );
  const config = getCraftConfig();
  if (!config.link || !config.token) throw new Error("Craft is not configured");
  const client = getCraftClient(config.link, config.token);
  const root = await client.fetchBlocks(target, {
    maxDepth: -1,
    fetchMetadata: true,
  });
  if (signal?.aborted) return [];
  const parsed = parseReadback("craft", root);
  if (!parsed.ok) throw new Error(readbackFailureMessage(parsed.reason));
  if (root.id !== target)
    throw new Error("Craft root document identity or geometry is not verified");
  return reflectReadback(id, "craft", parsed.blocks, interactive, {
    target,
    baseline,
    signal,
  });
}
