import { openFinalSyncReview } from "../ui/finalSyncReview";
import {
  prepareAnalysisDistribution,
  prepareReadOnlyPaperKnowledge,
  recordPaperAnalysis,
} from "../pko";
import { composeBinding } from "../ui/readingPreviewController";
import {
  assertCommit,
  assertActiveApproval,
  authorizeRemoteReview,
  type AnalysisPreview,
  consumePreview,
  savePreview,
  type ComposePreviewBinding,
} from "./previewStore";
import { dispatchAction, type UiOperation } from "../ui/dispatcher";
import { prepareRemoteLayoutPayload } from "../pko/layout/payload";
import {
  getSyncTargets,
  getSyncTargetsLabel,
  getCraftConfig,
} from "../../utils/prefs";
import {
  probeMarkdownExport,
  resolveExportDirectory,
  resolveExportImagesFolder,
} from "../exportDirectory";
import { exportMarkdown } from "../exportSuite";
import {
  captureAnalysisSyncTarget,
  resolveAnalysisCraftTarget,
  resolveAnalysisWpsTarget,
} from "../sync/targetReview";
import { syncItemWithLock } from "../syncEngine";
import { getCraftClient } from "../craftClient";
import { prepareCraftLibraryIntent } from "../craftLibrary";
import { bindRemoteTarget } from "../pko/layout/payload";
import { getString } from "../../utils/locale";
import {
  runAnalysis,
  type AnalysisSources,
  type AnalysisUsage,
} from "./runner";
import {
  writeAnalysisNote,
  bodyKindLabel,
  approveAnalysisWrite,
  snapshotAnalysisTarget,
  renderCitations,
} from "./notes";
import { getDefaultAnalysisPrompt, type AnalysisPrompt } from "./prompts";
async function exportWrittenAnalysis(
  item: Zotero.Item,
  noteKey: string,
  directory: string,
  imagesFolder: string,
  signal: AbortSignal,
): Promise<string> {
  if (signal.aborted) throw new Error("Analysis cancelled");
  await probeMarkdownExport(directory, imagesFolder);
  if (signal.aborted) throw new Error("Analysis cancelled");
  const note = Zotero.Items.getByLibraryAndKey(item.libraryID, noteKey);
  if (!note || note.parentID !== item.id)
    throw new Error("The saved analysis note could not be located");
  const name = `${noteKey}-${Zotero.Utilities.randomString(12)}.md`;
  await exportMarkdown(note, PathUtils.join(directory, name), imagesFolder);
  return name;
}

/** The existing dialog helper keeps generated text inert and requires an explicit action. */
async function approveAnalysis(
  item: Zotero.Item,
  markdown: string,
  quotes: unknown[] | undefined,
  usage: AnalysisUsage | undefined,
  sources: AnalysisSources | undefined,
  signal: AbortSignal,
  validateApproval: () => Promise<AnalysisPreview | undefined>,
  approval?: ComposePreviewBinding,
  baseline?: ComposePreviewBinding,
  findingStates?: import("../../types/pko").ComposeTree["findingStates"],
  remote: Awaited<ReturnType<typeof prepareDistributionReview>>["remote"] = [],
  composeTree?: import("../../types/pko").ComposeTree,
): Promise<{
  kind: "save" | "sync";
  token: object;
  validateLocalApproval: () => void;
  remoteReview?: object;
  target: string;
  directory?: string;
  imagesFolder: string;
} | null> {
  const snapshot = await snapshotAnalysisTarget(item);
  if (signal.aborted) return null;
  const rendered = await renderCitations(
    item,
    markdown,
    quotes,
    true,
    usage,
    sources,
  );
  if (signal?.aborted) return null;
  const target = getSyncTargetsLabel();
  let directory: string | undefined;
  let imagesFolder = "";
  let exportError = "";
  try {
    const targetDirectory = await resolveExportDirectory();
    imagesFolder = resolveExportImagesFolder();
    directory = targetDirectory;
  } catch (error) {
    exportError = error instanceof Error ? error.message : String(error);
  }
  if (signal?.aborted) return null;
  const assertReviewedTargets = (only?: "craft" | "wps") => {
    for (const { surface, targetId } of remote) {
      if (only && only !== surface) continue;
      const current =
        surface === "craft"
          ? resolveAnalysisCraftTarget(item)
          : resolveAnalysisWpsTarget(item);
      if ((current ?? "") !== (targetId ?? ""))
        throw new Error("Remote sync destination changed; review again");
    }
  };
  const validateRemoteTarget = remote.length
    ? await (async () => {
        assertReviewedTargets();
        const validate = await captureAnalysisSyncTarget(item, signal);
        assertReviewedTargets();
        return validate;
      })().catch(() => undefined)
    : undefined;
  const validateTarget = validateRemoteTarget
    ? async (surface?: "craft" | "wps") => {
        assertReviewedTargets(surface);
        await validateRemoteTarget(surface);
        assertReviewedTargets(surface);
      }
    : undefined;
  let craftTargetLabel = "未指定";
  const craftTargetId = resolveAnalysisCraftTarget(item);
  if (craftTargetId) {
    try {
      const config = getCraftConfig();
      if (config.link && config.token) {
        const documents = await getCraftClient(
          config.link,
          config.token,
          signal,
        ).listDocuments({ fetchMetadata: true });
        const match = documents.items.find(
          (document) => document.id === craftTargetId,
        );
        craftTargetLabel = match?.title
          ? `${match.title} · ${craftTargetId}`
          : craftTargetId;
      } else craftTargetLabel = craftTargetId;
    } catch {
      craftTargetLabel = `${craftTargetId}（标题暂不可读）`;
    }
  }
  if (signal.aborted) return null;
  const { action, exportFile } = await openFinalSyncReview({
    item,
    rendered,
    approval,
    baseline,
    findingStates,
    remote,
    signal,
    target,
    allowSync: Boolean(validateTarget),
    allowSave: true,
    craftTargetLabel,
    directory,
    exportError,
  });
  if (signal?.aborted) return null;
  const approved =
    action === "save" || action === "sync"
      ? await validateApproval()
      : undefined;
  if (!approved) return null;
  if (action === "sync") {
    if (!validateTarget)
      throw new Error("Remote sync destination is unavailable");
    await validateTarget();
    assertActiveApproval(approved);
  }
  const remoteReview =
    action === "sync"
      ? authorizeRemoteReview(
          approved,
          item,
          remote,
          validateTarget,
          approved.compose?.remoteTargetIds,
          composeTree,
        )
      : undefined;
  if (signal?.aborted) return null;
  return action === "save" || action === "sync"
    ? {
        kind: action,
        validateLocalApproval: () => assertActiveApproval(approved),
        remoteReview,
        target,
        directory: exportFile ? directory : undefined,
        imagesFolder,
        token: approveAnalysisWrite(item, markdown, snapshot, rendered, true),
      }
    : null;
}

async function indexApprovedAnalysis(
  item: Zotero.Item,
  prepared: Awaited<ReturnType<typeof prepareReadOnlyPaperKnowledge>>,
  outcome: Parameters<typeof recordPaperAnalysis>[2],
  binding?: Parameters<typeof recordPaperAnalysis>[3],
) {
  try {
    await recordPaperAnalysis(item, prepared.pko, outcome, binding);
  } catch (error) {
    ztoolkit.log("PKO analysis indexing failed", error);
  }
}

async function prepareDistributionReview(
  ...args: Parameters<typeof prepareAnalysisDistribution>
) {
  const { tree, plan } = await prepareAnalysisDistribution(...args);
  const remote = await Promise.all(
    getSyncTargets().map(async (target) => {
      const body = await prepareRemoteLayoutPayload(plan, target);
      const id =
        target === "craft"
          ? resolveAnalysisCraftTarget(args[0])
          : resolveAnalysisWpsTarget(args[0]);
      return bindRemoteTarget(
        body,
        id ?? "",
        target === "craft" ? prepareCraftLibraryIntent(args[0]) : undefined,
      );
    }),
  );
  const remoteLayoutDigests = Object.fromEntries(
    remote.map(({ surface, digest }) => [surface, digest]),
  );
  const remoteTargetIds = Object.fromEntries(
    remote.map(({ surface, targetId }) => [surface, targetId]),
  );
  return {
    tree,
    remote,
    binding: {
      ...composeBinding(tree),
      remoteLayoutDigests,
      remoteTargetIds,
      craftLibrary: remote.find((body) => body.surface === "craft")
        ?.craftLibrary,
    },
  };
}

async function createApprovalPreview(
  ...args: Parameters<typeof prepareAnalysisDistribution>
) {
  const [item] = args;
  const { tree, remote, binding } = await prepareDistributionReview(...args);
  const preview = await savePreview({
    libraryID: item.libraryID,
    itemIds: [item.id],
    compose: binding,
    markdown: tree.slots
      .map((slot) => `## ${slot.heading}\n\n${slot.rendered}`)
      .join("\n\n"),
    quotes: tree.quoteCitations ?? [],
    usage: args[2].usage,
    sources: args[2].sources,
  });
  return { tree, preview, remote };
}

/** 供右键快捷方式：用默认指令跑单篇，结果写子笔记并同步。 */
export async function analyzeItemsQuick(
  items: Zotero.Item[],
  mode?: AnalysisPrompt["mode"],
): Promise<{
  ok: number;
  failed: number;
  errors: string[];
  syncResults?: import("../syncTypes").SyncResult[];
}> {
  const configured = getDefaultAnalysisPrompt();
  const prompt = configured && mode ? { ...configured, mode } : configured;
  if (!prompt) {
    return {
      ok: 0,
      failed: items.length,
      errors: [getString("analysis-no-default-prompt")],
    };
  }
  let ok = 0;
  let failed = 0;
  const syncResults: import("../syncTypes").SyncResult[] = [];
  const errors: string[] = [];
  const registry = addon.data.ui.operations;
  const controller = registry.begin();
  if (!controller) return { ok, failed, errors };
  const { signal } = controller;
  try {
    for (const item of items) {
      if (signal.aborted) break;
      const operation: UiOperation = { phase: "idle", controller };
      let previewId: string | undefined;
      try {
        dispatchAction(operation, { to: "selecting" });
        dispatchAction(operation, { to: "ingesting" });
        const prepared = await prepareReadOnlyPaperKnowledge(item);
        if (!dispatchAction(operation, { to: "structuring" })) break;
        if (!dispatchAction(operation, { to: "understanding" })) break;
        const outcome = await runAnalysis(item, prompt, { signal });
        if (signal.aborted) break;
        if (!outcome.ok) {
          dispatchAction(operation, { to: "failed" });
          failed += 1;
          errors.push(
            `${String(item.getField("title") || "").slice(0, 30)}: ${outcome.error}`,
          );
          continue;
        }
        dispatchAction(operation, { to: "composing" });
        const { tree, preview, remote } = await createApprovalPreview(
          item,
          prepared.pko,
          outcome,
        );
        previewId = preview.id;
        if (!dispatchAction(operation, { to: "previewing" })) break;
        const action = await approveAnalysis(
          item,
          preview.markdown,
          preview.quotes,
          preview.usage,
          preview.sources,
          signal,
          async () => {
            dispatchAction(operation, { to: "awaiting-approval" });
            const current = await prepareDistributionReview(
              item,
              prepared.pko,
              outcome,
            );
            return assertCommit(preview.id, {
              libraryID: item.libraryID,
              itemIds: [item.id],
              compose: current.binding,
              commitDigest: preview.commitDigest,
            });
          },
          preview.compose,
          composeBinding(prepared.preview),
          tree.findingStates,
          remote,
          tree,
        );
        if (signal.aborted) break;
        if (!action) {
          dispatchAction(operation, { to: "idle" });
          continue;
        }
        if (
          !dispatchAction(operation, {
            to: "distributing",
            approval: action.token,
          })
        )
          break;
        const written = await writeAnalysisNote(item, preview.markdown, {
          approval: action.token,
          validateAtCommit: action.validateLocalApproval,
          signal,
          quotes: preview.quotes,
          usage: preview.usage,
          sources: preview.sources,
          promptName: prompt.name,
          bodyKind: bodyKindLabel(outcome.body.kind),
          elapsedMs: outcome.elapsedMs,
        });
        if (signal.aborted) break;
        await indexApprovedAnalysis(item, prepared, outcome);
        if (signal.aborted) break;
        if (action.directory) {
          try {
            await exportWrittenAnalysis(
              item,
              written.noteKey,
              action.directory,
              action.imagesFolder,
              signal,
            );
          } catch (error) {
            errors.push(
              getString("analysis-file-failed", {
                args: { error: String(error) },
              }),
            );
          }
        }
        if (signal.aborted) break;
        if (action.kind === "sync") {
          if (action.target !== getSyncTargetsLabel())
            throw new Error("Sync targets changed; review again");
          const result = await syncItemWithLock(item, {
            signal,
            remoteReview: action.remoteReview,
          });
          if (!signal.aborted) syncResults.push(result);
          if (!result.success) throw new Error(result.error || "Sync failed");
        }
        if (!dispatchAction(operation, { to: "done" })) break;
        ok += 1;
      } catch (error) {
        if (signal.aborted) break;
        dispatchAction(operation, { to: "failed" });
        failed += 1;
        errors.push(
          `${String(item.getField("title") || "").slice(0, 30)}: ${String(
            (error as any)?.message || error,
          ).slice(0, 80)}`,
        );
      } finally {
        if (previewId) consumePreview(previewId);
      }
    }
  } finally {
    registry.finish(controller);
  }
  return { ok, failed, errors, syncResults };
}
