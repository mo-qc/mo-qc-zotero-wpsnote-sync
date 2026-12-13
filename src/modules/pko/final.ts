import {
  assertCommit,
  authorizeFinalizedRemoteReview,
  type RemoteReviewBody,
  assertActiveApproval,
  consumePreview,
  releasePreview,
} from "../analysis/previewStore";
import type { OriginSurface, SurfaceId } from "../../types/pko";
import { archiveVersion } from "./reauthor";
import { pkoStore, type PkoStore } from "./store";

export function finalPreviewText(
  tree: import("../../types/pko").ComposeTree,
): string {
  return tree.slots
    .map((slot) => `${slot.heading}\n${slot.rendered}`)
    .join("\n\n");
}

/** Commit the reviewed local version; only a dedicated preview can also release remote bodies. */
export async function finalizePaper(
  id: string,
  revision: number,
  previewId: string,
  surface: SurfaceId,
  origin: OriginSurface,
  store: PkoStore = pkoStore,
  signal?: AbortSignal,
  distribution?: {
    item: Zotero.Item;
    bodies: readonly RemoteReviewBody[];
    tree: import("../../types/pko").ComposeTree;
    validateTarget: (surface?: RemoteReviewBody["surface"]) => Promise<void>;
    sync: (grant: object) => Promise<void>;
  },
) {
  const approved = await assertCommit(previewId);
  let finalizedVersion: number | undefined;
  let finalizedAt: number | undefined;
  const surfaceFromApproval = surface;
  try {
    if (
      Boolean(distribution) !==
      (approved.finalization?.distribution === "remote")
    )
      throw new Error("Finalization approval purpose mismatch");
    const grant =
      distribution &&
      authorizeFinalizedRemoteReview(
        approved,
        distribution.item,
        distribution.bodies,
        async (surface) => {
          await distribution.validateTarget(surface);
          const current = await store.readOnly(id);
          if (
            signal?.aborted ||
            finalizedVersion === undefined ||
            !current?.final?.locked ||
            current.final.version !== finalizedVersion ||
            current.final.finalizedAt !== finalizedAt ||
            current.final.composeDigest !== approved.compose?.payloadDigest ||
            current.final.finalizedFrom !== surfaceFromApproval ||
            current.final.originSurface !== origin ||
            !current.composeTree ||
            finalPreviewText(current.composeTree) !== approved.markdown
          )
            throw new Error("Finalized draft changed; review again");
        },
        distribution.tree,
      );
    if (distribution) await distribution.validateTarget();
    const result = await store.update(
      id,
      (pko) => {
        if (signal?.aborted) throw new Error("Finalization cancelled");
        assertActiveApproval(approved);
        const binding = approved.finalization;
        if (
          !binding ||
          binding.surface !== surface ||
          binding.origin !== origin ||
          binding.revision !== revision
        )
          throw new Error(
            "Finalization approval does not match the explicitly selected source or draft revision",
          );
        const tree = pko.composeTree;
        if (
          !tree ||
          pko.final?.locked ||
          approved.markdown !== finalPreviewText(tree) ||
          approved.compose?.pkoId !== id ||
          approved.compose.payloadDigest !== tree.payloadDigest ||
          JSON.stringify(
            approved.compose.slots.map(({ slotId, blockIds, digest }) => [
              slotId,
              blockIds,
              digest,
            ]),
          ) !==
            JSON.stringify(
              tree.slots.map(({ slotId, blockIds, digest }) => [
                slotId,
                blockIds,
                digest,
              ]),
            ) ||
          approved.libraryID !== pko.libraryID ||
          approved.itemIds.length !== 1 ||
          !approved.itemIds.includes(pko.itemId)
        )
          throw new Error(
            "Finalization approval does not match the current draft",
          );
        if (
          pko.candidates.some((candidate) => candidate.decision === "pending")
        )
          throw new Error(
            "Resolve or explicitly skip pending candidates first",
          );
        if (
          !surface ||
          !origin ||
          ![
            "zotero",
            "craft",
            "wps",
            "obsidian",
            "docx",
            "latex",
            "freemind",
            "mcp",
          ].includes(surface) ||
          !["craft-ai", "wps-ai", "manual", "zotero", "agent"].includes(origin)
        )
          throw new Error("Finalization source must be selected explicitly");
        const version = archiveVersion(pko, "finalized");
        pko.final = {
          pkoId: id,
          version,
          composeDigest: tree.payloadDigest,
          finalizedFrom: surface,
          originSurface: origin,
          finalizedAt: Date.now(),
          slotDigests: tree.slots.map((slot) => slot.digest),
          locked: true,
        };
      },
      revision,
    );
    finalizedVersion = result.final?.version;
    finalizedAt = result.final?.finalizedAt;
    if (distribution && grant) await distribution.sync(grant);
    consumePreview(previewId);
    return result;
  } catch (error) {
    if (finalizedVersion !== undefined) consumePreview(previewId);
    else releasePreview(previewId);
    throw error;
  }
}
