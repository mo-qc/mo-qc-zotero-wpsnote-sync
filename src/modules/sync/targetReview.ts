import { checkCancelled } from "../../utils/cancellation";
import { computeContentHash } from "../../utils/contentHash";
import {
  getCraftConfig,
  getCraftConfigurationRevision,
  getMcpConfig,
  getPref,
  getSyncTargets,
} from "../../utils/prefs";
import { getCraftClient } from "../craftClient";
import { prepareCraftLibraryIntent } from "../craftLibrary";
import { readCraftDocIdFromExtra } from "./craftDestination";
import {
  getCraftLibraryState,
  getCraftMappedEntry,
  getMappedEntry,
  mappingKeyFor,
} from "../syncMapping";
import { partitionFingerprint } from "./craftPartition";
import { getClient, readNoteIdFromExtra } from "./wpsDestination";

export function resolveAnalysisCraftTarget(
  item: Zotero.Item,
): string | undefined {
  const mapped = getCraftMappedEntry(mappingKeyFor(item));
  const library = prepareCraftLibraryIntent(item);
  if (library) {
    const cfg = getCraftConfig();
    const scope = JSON.stringify([
      cfg.link,
      computeContentHash(cfg.token),
      library.config.collectionId,
    ]);
    const row = getCraftLibraryState(mappingKeyFor(item), scope);
    return mapped?.craftDocId === row?.collectionItemId
      ? mapped?.craftDocId
      : undefined;
  }
  if (!getPref("updateExisting")) return undefined;
  return (
    mapped?.craftDocId ??
    (mapped?.craftTargetExplicit ? undefined : readCraftDocIdFromExtra(item))
  );
}

export function resolveAnalysisWpsTarget(
  item: Zotero.Item,
): string | undefined {
  if (!getPref("updateExisting")) return undefined;
  return (
    getMappedEntry(mappingKeyFor(item))?.noteId ?? readNoteIdFromExtra(item)
  );
}

export async function captureAnalysisSyncTarget(
  item: Zotero.Item,
  signal: AbortSignal,
) {
  const capture = async (only?: "craft" | "wps") => {
    const update = Boolean(getPref("updateExisting"));
    return Promise.all(
      getSyncTargets()
        .filter((surface) => !only || only === surface)
        .map(async (surface) => {
          checkCancelled(signal);
          if (surface === "craft") {
            const config = getCraftConfig();
            const id = resolveAnalysisCraftTarget(item);
            const client = getCraftClient(config.link, config.token, signal);
            const snapshot = id
              ? partitionFingerprint([await client.fetchBlocks(id)])
              : undefined;
            return {
              surface,
              update,
              config,
              id,
              snapshot,
              archiveByTag: getPref("craftArchiveByTag"),
              library: prepareCraftLibraryIntent(item),
              configurationRevision: getCraftConfigurationRevision(),
            };
          }
          const config = getMcpConfig();
          const id = resolveAnalysisWpsTarget(item);
          const client = getClient();
          const snapshot = id ? await client.readNoteFull(id) : undefined;
          return { surface, update, config, id, snapshot };
        }),
    );
  };
  const reviewed = await capture();
  return async (surface?: "craft" | "wps") => {
    if (
      JSON.stringify(
        reviewed.filter((entry) => !surface || entry.surface === surface),
      ) !== JSON.stringify(await capture(surface))
    )
      throw new Error("Remote sync destination changed; review again");
    checkCancelled(signal);
  };
}
