import {
  prepareExistingNotesDistribution,
  initializePersistentPaperKnowledge,
} from "../pko";
import {
  prepareRemoteLayoutPayload,
  bindRemoteTarget,
} from "../pko/layout/payload";
import { composeBinding } from "./readingPreviewController";
import { openFinalSyncReview } from "./finalSyncReview";
import {
  captureAnalysisSyncTarget,
  resolveAnalysisCraftTarget,
  resolveAnalysisWpsTarget,
} from "../syncEngine";
import {
  savePreview,
  assertCommit,
  assertActiveApproval,
  authorizeRemoteReview,
  consumePreview,
} from "../analysis/previewStore";
import { getSyncTargets } from "../../utils/prefs";
import { extractItemData } from "../zoteroItem";
import { renderCitations } from "../analysis/notes";
import { prepareCraftLibraryIntent } from "../craftLibrary";

export async function reviewExistingSync(
  item: Zotero.Item,
  signal: AbortSignal,
) {
  const ensureActive = () => {
    if (signal.aborted || item.deleted || !addon.data.alive)
      throw new Error("同步已取消");
  };
  const prepare = async (only?: "craft" | "wps") => {
    ensureActive();
    const source = JSON.stringify(extractItemData(item));
    const distribution = await prepareExistingNotesDistribution(item);
    const remote = await Promise.all(
      getSyncTargets()
        .filter((surface) => !only || surface === only)
        .map(async (surface) => {
          const body = await prepareRemoteLayoutPayload(
            distribution.plan,
            surface,
          );
          return bindRemoteTarget(
            body,
            (surface === "craft"
              ? resolveAnalysisCraftTarget(item)
              : resolveAnalysisWpsTarget(item)) ?? "",
            surface === "craft" ? prepareCraftLibraryIntent(item) : undefined,
          );
        }),
    );
    ensureActive();
    return {
      ...distribution,
      source,
      remote,
      binding: {
        ...composeBinding(distribution.tree),
        craftLibrary: remote.find((body) => body.surface === "craft")
          ?.craftLibrary,
        remoteLayoutDigests: Object.fromEntries(
          remote.map((body) => [body.surface, body.digest]),
        ),
        remoteTargetIds: Object.fromEntries(
          remote.map((body) => [body.surface, body.targetId]),
        ),
      },
    };
  };
  const reviewed = await prepare();
  const validateTarget = await captureAnalysisSyncTarget(item, signal);
  const target = { libraryID: item.libraryID, itemIds: [item.id] };
  const markdown = reviewed.tree.slots
    .map((slot) => `## ${slot.heading}\n\n${slot.rendered}`)
    .join("\n\n");
  const preview = await savePreview({
    ...target,
    markdown,
    quotes: [],
    compose: reviewed.binding,
  });
  let handedOff = false;
  try {
    const result = await openFinalSyncReview({
      item,
      rendered: await renderCitations(item, markdown, []),
      approval: preview.compose,
      remote: reviewed.remote,
      signal,
      target: reviewed.remote
        .map((body) => body.surface.toUpperCase())
        .join(" / "),
      allowSync: true,
      allowSave: false,
      allowExport: false,
      title: "同步现有笔记/批注 · 最终确认",
      craftTargetLabel: reviewed.binding.remoteTargetIds.craft || "新建文档",
    });
    if (result.action !== "sync" || signal.aborted) return;
    const validateSource = async (surface?: "craft" | "wps") => {
      const current = await prepare(surface);
      const expectedRemote = reviewed.remote.filter(
        (body) => !surface || body.surface === surface,
      );
      if (
        current.source !== reviewed.source ||
        JSON.stringify(composeBinding(current.tree)) !==
          JSON.stringify(composeBinding(reviewed.tree)) ||
        current.remote.length !== expectedRemote.length ||
        current.remote.some(
          (body, index) =>
            body.surface !== expectedRemote[index].surface ||
            body.digest !== expectedRemote[index].digest ||
            body.targetId !== expectedRemote[index].targetId ||
            JSON.stringify(body.craftLibrary) !==
              JSON.stringify(expectedRemote[index].craftLibrary),
        )
      )
        throw new Error("来源、同步内容或目标已变化，请重新预览后确认。");
    };
    await validateSource();
    await validateTarget();
    ensureActive();
    const approved = await assertCommit(preview.id, {
      ...target,
      compose: reviewed.binding,
      commitDigest: preview.commitDigest,
    });
    const remoteReview = authorizeRemoteReview(
      approved,
      item,
      reviewed.remote,
      async (surface) => {
        ensureActive();
        assertActiveApproval(approved);
        await validateSource(surface);
        await validateTarget(surface);
        ensureActive();
      },
      reviewed.binding.remoteTargetIds,
      reviewed.tree,
    );
    ensureActive();
    await initializePersistentPaperKnowledge(reviewed.pko);
    handedOff = true;
    return { remoteReview, dispose: () => consumePreview(preview.id) };
  } finally {
    if (!handedOff) consumePreview(preview.id);
  }
}
