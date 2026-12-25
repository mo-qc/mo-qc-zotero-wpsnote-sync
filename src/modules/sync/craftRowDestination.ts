import { getCraftConfig } from "../../utils/prefs";
import { computeContentHash } from "../../utils/contentHash";
import { getString } from "../../utils/locale";
import { CraftError, getCraftClient } from "../craftClient";
import {
  upsertCraftLibrary,
  verifyCraftLibraryRow,
  type CraftLibraryIntent,
  type CraftLibraryResult,
} from "../craftLibrary";
import { discardPendingCraftWrite } from "./craftJournal";
import {
  getCraftLibraryState,
  mappingKeyFor,
  setCraftLibraryState,
} from "../syncMapping";
import { getPendingCraftWrite } from "./craftJournal";

export async function prepareCraftRowDestination(
  item: Zotero.Item,
  intent: CraftLibraryIntent,
  validate: () => Promise<void>,
  signal?: AbortSignal,
): Promise<CraftLibraryResult> {
  const { collectionId } = intent.config;
  const cfg = getCraftConfig();
  const scope = JSON.stringify([
    cfg.link,
    computeContentHash(cfg.token),
    collectionId,
  ]);
  const key = mappingKeyFor(item);
  let saved = getCraftLibraryState(key, scope);
  const checkpoint = async (state: NonNullable<typeof saved>) => {
    saved = state;
    await setCraftLibraryState(key, scope, collectionId, state);
  };

  try {
    await validate();
    const client = getCraftClient(cfg.link, cfg.token, signal);
    const pending = getPendingCraftWrite(key);
    if (
      pending &&
      (!pending.docId ||
        !(pending.phase.startsWith("row-") || pending.rowTarget) ||
        pending.scope !==
          computeContentHash(cfg.link.trim().replace(/\/+$/, "")))
    ) {
      return {
        collectionId,
        outcome: "unknown",
        lastIndexError: getString("craft-row-pending-document"),
      };
    }
    const pendingRowId = pending?.docId;
    const rowVerified = pending?.phase === "row-verified";
    if (rowVerified && pendingRowId && pending.noteUrl) {
      const verified = await verifyCraftLibraryRow(
        client,
        intent,
        pendingRowId,
        pending.noteUrl,
      );
      if (verified.outcome === "success") {
        await checkpoint(verified);
        return verified;
      }
    }
    return await upsertCraftLibrary(
      client,
      intent,
      undefined,
      saved,
      validate,
      checkpoint,
      await client.getSpaceId(),
      pendingRowId
        ? {
            rowId: pendingRowId,
            onMissing: rowVerified
              ? async () => {
                  try {
                    await client.fetchBlocks(pendingRowId, { maxDepth: 0 });
                    return false;
                  } catch (error) {
                    if (!(error instanceof CraftError) || error.status !== 404)
                      return false;
                  }
                  await validate();
                  const active = getPendingCraftWrite(key);
                  if (
                    active?.docId !== pendingRowId ||
                    active.phase !== "row-verified"
                  )
                    return false;
                  discardPendingCraftWrite(key);
                  return true;
                }
              : undefined,
          }
        : undefined,
    );
  } catch (error) {
    return {
      ...saved,
      collectionId,
      outcome:
        saved?.pendingCreate || getPendingCraftWrite(key)
          ? "unknown"
          : "failed",
      lastIndexError: error instanceof Error ? error.message : String(error),
    };
  }
}
