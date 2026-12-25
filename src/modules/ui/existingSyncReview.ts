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
} from "../sync/targetReview";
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
  onReview?: () => void,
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
  const trace = async <T>(stage: string, run: () => Promise<T>) => {
    (typeof Services === "undefined"
      ? undefined
      : Services.console
    )?.logStringMessage(`[zws-sync-trace] ${stage}: start`);
    try {
      const value = await run();
      (typeof Services === "undefined"
        ? undefined
        : Services.console
      )?.logStringMessage(`[zws-sync-trace] ${stage}: ok`);
      return value;
    } catch (error) {
      const name = error instanceof Error ? error.name : typeof error;
      const code =
        error &&
        typeof error === "object" &&
        "code" in error &&
        typeof error.code === "string" &&
        /^[A-Z0-9_-]{1,48}$/.test(error.code)
          ? ` code=${error.code}`
          : "";
      (typeof Services === "undefined"
        ? undefined
        : Services.console
      )?.logStringMessage(`[zws-sync-trace] ${stage}: failed ${name}${code}`);
      throw error;
    }
  };
  const reviewed = await trace("prepare", () => prepare());
  const validateTarget = await trace("target", () =>
    captureAnalysisSyncTarget(item, signal),
  );
  const target = { libraryID: item.libraryID, itemIds: [item.id] };
  const markdown = reviewed.tree.slots
    .map((slot) => `## ${slot.heading}\n\n${slot.rendered}`)
    .join("\n\n");
  const preview = await trace("preview", () =>
    savePreview({
      ...target,
      markdown,
      quotes: [],
      compose: reviewed.binding,
    }),
  );
  let handedOff = false;
  try {
    const rendered = await trace("dialog", () =>
      renderCitations(item, markdown, []),
    );
    onReview?.();
    const result = await trace("dialog", async () =>
      openFinalSyncReview({
        item,
        rendered,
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
      }),
    );
    if (result.action !== "sync" || signal.aborted) {
      (typeof Services === "undefined"
        ? undefined
        : Services.console
      )?.logStringMessage(
        `[zws-sync-trace] confirmation: ${signal.aborted ? "aborted" : "not-approved"}`,
      );
      return;
    }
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
    await trace("post-confirm.source-validation", () => validateSource());
    await trace("post-confirm.target-validation", () => validateTarget());
    ensureActive();
    const approved = await trace("post-confirm.commit-approval", () =>
      assertCommit(preview.id, {
        ...target,
        compose: reviewed.binding,
        commitDigest: preview.commitDigest,
      }),
    );
    const remoteReview = await trace(
      "post-confirm.remote-authorization",
      async () =>
        authorizeRemoteReview(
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
        ),
    );
    ensureActive();
    await trace("post-confirm.pko-initialize", () =>
      initializePersistentPaperKnowledge(reviewed.pko),
    );
    handedOff = true;
    (typeof Services === "undefined"
      ? undefined
      : Services.console
    )?.logStringMessage("[zws-sync-trace] post-confirm.handoff: ok");
    return { remoteReview, dispose: () => consumePreview(preview.id) };
  } finally {
    if (!handedOff) consumePreview(preview.id);
  }
}
