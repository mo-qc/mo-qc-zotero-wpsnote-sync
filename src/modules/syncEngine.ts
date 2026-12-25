/** Coordinate item batches and route each item to the enabled sync targets. */
import { readReadingTemplate } from "../utils/readingTemplate";
import {
  readReleasedBody,
  remoteLibraryValidator,
  remoteSurfaceValidator,
  revokeReleasedBodies,
  takeRemoteReview,
} from "./analysis/previewStore";
import type { ComposeTree } from "../types/pko";
import { pkoStore } from "./pko/store";
import { persistApprovedComposeTree } from "./pko";
import { getSelectedItems, getSelectedCollectionItems } from "./zoteroItem";
import {
  getPref,
  getSyncTargets,
  getCraftConfig,
  getCraftConfigurationRevision,
} from "../utils/prefs";
import { getString } from "../utils/locale";
import { getCraftClient } from "./craftClient";
import {
  prepareCraftLibraryIntent,
  upsertCraftLibrary,
  type CraftLibraryIntent,
  type CraftLibraryConfig,
  type CraftLibraryResult,
} from "./craftLibrary";
import { syncItemCraft } from "./craftSync";
import {
  getAllMappings,
  getCraftLibraryState,
  mappingKeyFor,
  recordSyncResult,
  setCraftLibraryState,
} from "./syncMapping";
import { computeContentHash } from "../utils/contentHash";
import { runWithConcurrency } from "../utils/concurrencyHelper";
import { operationLock, withOperationLock } from "../utils/operationLock";
import { checkCancelled } from "../utils/cancellation";
import { markSelfSave, consumeSelfSaveEvent } from "../utils/selfSave";
import type { SyncOptions, SyncResult } from "./syncTypes";
import { prepareSyncPaper } from "./syncPaper";
import { getPendingCraftWrite } from "./sync/craftJournal";
import { prepareCraftRowDestination } from "./sync/craftRowDestination";
import { mergeSyncResults, toTargetResult } from "./sync/results";
import { getClient } from "./sync/wpsDestination";
import { syncItemWps } from "./sync/wpsWriter";

export {
  captureAnalysisSyncTarget,
  resolveAnalysisCraftTarget,
  resolveAnalysisWpsTarget,
} from "./sync/targetReview";
export { mergeSyncResults } from "./sync/results";
export {
  classifyError,
  clearNoteIdFromExtra,
  getClient,
  getVisibleNoteIds,
  isMappingInvalidError,
  pickWpsSearchMatch,
  readNoteIdFromExtra,
  writeNoteIdToExtra,
  type WpsSearchCandidate,
} from "./sync/wpsDestination";

// 协议类型与自写标记：定义已迁至 syncTypes / utils/selfSave，
// 此处 re-export 保持既有 import 路径（hooks、ui、agentTools、测试）不变。
export type {
  ConflictResolution,
  ConflictKind,
  SyncOptions,
  SyncErrorType,
  TargetSyncResult,
  SyncResult,
} from "./syncTypes";
export { markSelfSave, consumeSelfSaveEvent };

// 操作互斥锁：同步 / 回流 / 轮询检测 / 外部 API 共用一个槽位，
// 防止并发写同一篇笔记或轮询读到同步中途的基准造成误报。
// 状态机在 utils/operationLock.ts（纯函数，便于单测），此处仅做代理。
export function beginOperation(kind: string): boolean {
  return operationLock.begin(kind);
}

export function endOperation(): void {
  operationLock.end();
}

export function currentOperation(): string | null {
  return operationLock.current();
}

/**
 * 供外部 API（addon.api.syncItem）使用的带锁单条同步入口。
 *
 * 注意：绝不能给 syncItem 本体加锁——syncSelectedItems / agentTools /
 * UI 重试路径都是在已持锁状态下调用它，内层再加锁会立即自锁。
 */
export async function syncItemWithLock(
  item: Zotero.Item,
  options?: SyncOptions,
): Promise<SyncResult> {
  return withOperationLock(operationLock, "api.syncItem", () =>
    syncItem(item, options),
  );
}

// per-item 同步互斥：手动 api.syncItem 与自动同步可并发触发同一文献，
// 两次全量替换的 delete/insert 交错会造成双套正文（真机复现过）
const syncingItemKeys = new Set<string>();

export async function syncItem(
  item: Zotero.Item,
  options?: SyncOptions,
): Promise<SyncResult> {
  if (syncingItemKeys.has(mappingKeyFor(item))) {
    return {
      success: false,
      itemKey: item.key,
      title: String(item.getField("title") || ""),
      error: getString("err-item-busy"),
      errorType: "other",
    };
  }
  syncingItemKeys.add(mappingKeyFor(item));
  try {
    return await syncItemUnlocked(item, options);
  } finally {
    syncingItemKeys.delete(mappingKeyFor(item));
  }
}

/** Observation only: reachability does not establish whether a write committed. */
async function observeUnknownTarget(
  target: "craft" | "wps",
  id: string | undefined,
  options?: SyncOptions,
): Promise<SyncResult["readback"]> {
  if (!id) return "no-target";
  if (options?.signal?.aborted) return "unavailable";
  try {
    if (target === "craft") {
      const cfg = getCraftConfig();
      const root = await getCraftClient(
        cfg.link,
        cfg.token,
        options?.signal,
      ).fetchBlocks(id);
      if (root?.id !== id) return "unavailable";
    } else if (!(await getClient(options).readNoteFull(id)).trim()) {
      return "unavailable";
    }
    return options?.signal?.aborted ? "unavailable" : "reachable";
  } catch {
    return "unavailable";
  }
}

async function syncCraftLibraryIndex(
  item: Zotero.Item,
  detail: SyncResult,
  approved: CraftLibraryIntent | undefined,
  validateApproval: (() => Promise<void>) | undefined,
  signal?: AbortSignal,
): Promise<CraftLibraryResult | undefined> {
  let intent: CraftLibraryIntent | undefined;
  let collectionId = approved?.config.collectionId || "";
  let previous: ReturnType<typeof getCraftLibraryState>;
  let latestState: ReturnType<typeof getCraftLibraryState>;
  let latestResult: CraftLibraryResult | undefined;
  let scope = "";
  let key = "";
  let result: CraftLibraryResult;
  try {
    intent = prepareCraftLibraryIntent(item);
    if (!intent && !approved) return undefined;
    collectionId = (approved ?? intent)!.config.collectionId;
    const cfg = getCraftConfig();
    scope = JSON.stringify([
      cfg.link,
      computeContentHash(cfg.token),
      collectionId,
    ]);
    key = mappingKeyFor(item);
    previous = getCraftLibraryState(key, scope);
    latestState = previous;
    const stopped = (message: string): CraftLibraryResult => ({
      ...previous,
      collectionId,
      outcome: "not-attempted",
      lastIndexError: message,
    });
    if (!approved || !validateApproval)
      result = stopped("文献库索引需在远端同步预览中确认，本次未写入索引");
    else if (JSON.stringify(intent) !== JSON.stringify(approved))
      result = stopped("文献库配置或元数据已改变，请重新预览");
    else if (!detail.noteId || !detail.noteUrl)
      result = stopped("正文未返回可用的详情文档地址");
    else {
      const revision = getCraftConfigurationRevision();
      const beforeWrite = async () => {
        checkCancelled(signal);
        await validateApproval();
        if (
          revision !== getCraftConfigurationRevision() ||
          JSON.stringify(prepareCraftLibraryIntent(item)) !==
            JSON.stringify(approved) ||
          JSON.stringify(getCraftConfig()) !== JSON.stringify(cfg)
        )
          throw new Error("文献库目标或字段已改变，请重新预览");
      };
      await beforeWrite();
      result = await upsertCraftLibrary(
        getCraftClient(cfg.link, cfg.token, signal),
        approved,
        { id: detail.noteId, url: detail.noteUrl },
        previous,
        beforeWrite,
        (state) => {
          latestState = state;
          return setCraftLibraryState(key, scope, collectionId, state);
        },
      );
    }
    latestResult = result;
    await setCraftLibraryState(key, scope, collectionId, result);
    return result;
  } catch (error) {
    // Index failure must never undo or misreport a successful detail write.
    const retained = latestResult || latestState || previous;
    return {
      ...(retained || {}),
      collectionId,
      outcome:
        latestResult?.outcome ??
        latestState?.outcome ??
        (retained?.pendingCreate ? "unknown" : "failed"),
      lastIndexError: error instanceof Error ? error.message : String(error),
    };
  }
}

async function syncItemUnlocked(
  item: Zotero.Item,
  options?: SyncOptions,
): Promise<SyncResult> {
  const enabled = getSyncTargets();
  const targets = options?.targets ? [...new Set(options.targets)] : enabled;
  if (!targets.length || targets.some((target) => !enabled.includes(target))) {
    return {
      success: false,
      itemKey: item.key,
      title: String(item.getField("title") || ""),
      error: "请选择已启用的同步目标 / Select an enabled sync destination",
      outcome: "not-attempted",
      targetResults: [],
    };
  }
  (typeof Services === "undefined"
    ? undefined
    : Services.console
  )?.logStringMessage("[zws-sync-trace] sync-engine.targets: start");
  const bodies = options?.remoteReview
    ? await takeRemoteReview(options.remoteReview, item, targets)
    : undefined;
  (typeof Services === "undefined"
    ? undefined
    : Services.console
  )?.logStringMessage(
    `[zws-sync-trace] sync-engine.review-consumed: ${bodies ? "approved" : "none"}`,
  );
  const runTarget = async (target: "wps" | "craft"): Promise<SyncResult> => {
    const notify = (stage: "running" | "done" | "partial" | "failed") => {
      try {
        if (!options?.signal?.aborted)
          options?.onTargetProgress?.(target, stage);
      } catch {
        /* UI observers must not change sync outcomes. */
      }
    };
    notify("running");
    (typeof Services === "undefined"
      ? undefined
      : Services.console
    )?.logStringMessage(`[zws-sync-trace] ${target}.writer-preflight: start`);
    let enteredWriter = false;
    try {
      checkCancelled(options?.signal);
      const body = bodies?.find((entry) => entry.surface === target);
      const priorPaper =
        getAllMappings()[mappingKeyFor(item)]?.paperSources?.[target];
      const approvedPaperConflict =
        body && priorPaper
          ? "同步此审批正文会替换已同步的文献原文，请通过普通同步更新或移除原文。"
          : undefined;
      const paperKey =
        target === "craft"
          ? getPendingCraftWrite(mappingKeyFor(item))?.paperKey
          : getAllMappings()[mappingKeyFor(item)]?.wpsPending?.paperKey;
      const fullText = body
        ? undefined
        : await prepareSyncPaper(
            item,
            target,
            readReadingTemplate(target)?.includePaper === true,
            options?.paperSource === undefined ? paperKey : options.paperSource,
          );
      const paperBlocked = approvedPaperConflict ?? fullText?.blocked;
      if (paperBlocked) {
        notify("failed");
        return {
          success: false,
          itemKey: item.key,
          title: String(item.getField("title") || ""),
          error: paperBlocked,
          outcome: "not-attempted",
        };
      }
      if (target === "craft" && body?.approvedComposeTree && !body.finalized) {
        const tree = body.approvedComposeTree as ComposeTree;
        const existing = await pkoStore.readOnly(tree.pkoId);
        if (!existing)
          throw new Error(
            "Approved PKO has no durable source snapshot; initialize it from the approved preparation before synchronization",
          );
        await persistApprovedComposeTree(tree.pkoId, tree);
        const current = await pkoStore.readOnly(tree.pkoId);
        if (
          !current ||
          current.itemId !== item.id ||
          current.final?.locked ||
          (current.composeTree?.payloadDigest &&
            current.composeTree.payloadDigest !== tree.payloadDigest)
        )
          throw new Error(
            "Approved ComposeTree no longer matches the current PKO",
          );
      }
      // 在消费正文之前取「首写前复核」闭包：writer 紧贴第一个写请求前
      // 再验一次目标与审批，填平许可消费到首写之间的异步变更窗口。
      const validateAtWrite = body
        ? remoteSurfaceValidator(body, target)
        : undefined;
      const validateLibrary =
        target === "craft" && body?.craftLibrary
          ? remoteLibraryValidator(body)
          : undefined;
      const wpsBody =
        target === "wps" && body
          ? await readReleasedBody(body, "wps")
          : undefined;
      checkCancelled(options?.signal);
      let rowDestination:
        | { id: string; url: string; fields: CraftLibraryConfig["fields"] }
        | undefined;
      let rowLibrary: CraftLibraryResult | undefined;
      let beforeCraftWrite = validateAtWrite;
      if (
        target === "craft" &&
        (body?.craftLibrary ||
          (options?.indexCraft !== false && getPref("craftLibraryEnabled")))
      ) {
        const intent = prepareCraftLibraryIntent(item);
        if (!intent || (body && !body.craftLibrary))
          throw new Error(getString("craft-row-review-changed"));
        const configuration = getCraftConfig();
        const revision = getCraftConfigurationRevision();
        beforeCraftWrite = async () => {
          checkCancelled(options?.signal);
          await validateAtWrite?.();
          await validateLibrary?.();
          if (
            getCraftConfigurationRevision() !== revision ||
            JSON.stringify(configuration) !==
              JSON.stringify(getCraftConfig()) ||
            JSON.stringify(intent) !==
              JSON.stringify(prepareCraftLibraryIntent(item))
          )
            throw new Error(getString("craft-row-review-changed"));
        };
        rowLibrary = await prepareCraftRowDestination(
          item,
          intent,
          beforeCraftWrite,
          options?.signal,
        );
        if (
          rowLibrary.outcome !== "success" ||
          !rowLibrary.collectionItemId ||
          rowLibrary.detailDocumentId !== rowLibrary.collectionItemId ||
          !rowLibrary.detailDocumentUrl
        ) {
          const error =
            rowLibrary.lastIndexError || getString("craft-row-unavailable");
          const outcome =
            rowLibrary.outcome === "success" ? "failed" : rowLibrary.outcome;
          const title = String(item.getField("title") || "");
          recordSyncResult(mappingKeyFor(item), {
            target: "craft",
            success: false,
            outcome,
            title,
            error,
          });
          notify("failed");
          return {
            success: false,
            itemKey: item.key,
            title,
            error,
            outcome,
            craftLibrary: rowLibrary,
          };
        }
        rowDestination = {
          id: rowLibrary.collectionItemId,
          url: rowLibrary.detailDocumentUrl,
          fields: rowLibrary.verifiedFields ?? {},
        };
      }
      (typeof Services === "undefined"
        ? undefined
        : Services.console
      )?.logStringMessage(`[zws-sync-trace] ${target}.writer-entry: start`);
      enteredWriter = true;
      const result = await (target === "craft"
        ? syncItemCraft(
            item,
            options,
            body,
            beforeCraftWrite,
            rowDestination,
            fullText,
          )
        : syncItemWps(
            item,
            options,
            wpsBody,
            validateAtWrite,
            body?.targetId,
            fullText,
          ));
      if (rowLibrary) {
        result.craftLibrary = rowLibrary;
        result.unchanged = Boolean(result.unchanged && rowLibrary.unchanged);
      }
      notify(
        !result.success ? "failed" : result.partialWarning ? "partial" : "done",
      );
      return bodies && !result.success && result.errorType === "network"
        ? {
            ...result,
            outcome: "unknown" as const,
            readback: await observeUnknownTarget(
              target,
              result.noteId ?? body?.targetId,
              options,
            ),
          }
        : result;
    } catch (error) {
      notify("failed");
      if (!bodies && target !== "craft") throw error;
      if (!bodies) {
        const title = String(item.getField("title") || "");
        const message =
          error instanceof Error ? error.message : getString("err-unknown");
        const outcome = options?.signal?.aborted ? "not-attempted" : "failed";
        recordSyncResult(mappingKeyFor(item), {
          target: "craft",
          success: false,
          title,
          outcome,
          error: message,
        });
        return {
          success: false,
          itemKey: item.key,
          title,
          error: message,
          outcome,
        };
      }
      return {
        success: false,
        itemKey: item.key,
        title: item.getField("title") as string,
        error:
          error instanceof Error ? error.message : getString("err-unknown"),
        ...(enteredWriter ? { readback: "unavailable" as const } : {}),
        outcome: enteredWriter
          ? ("unknown" as const)
          : options?.signal?.aborted
            ? ("not-attempted" as const)
            : ("failed" as const),
      };
    }
  };
  try {
    // 双目标：串行执行各自完整流程（Craft 独立执行路径，模板/锁/触发机制共用），聚合结果
    if (targets.length > 1) {
      const results: SyncResult[] = [];
      for (const t of targets) {
        if (bodies && results.some((result) => result.outcome === "unknown")) {
          results.push({
            success: false,
            itemKey: item.key,
            title: item.getField("title") as string,
            outcome: "not-attempted",
          });
        } else {
          results.push(await runTarget(t));
        }
      }
      return mergeSyncResults(results, targets);
    }
    const target = targets[0] === "craft" ? "craft" : "wps";
    const result = await runTarget(target);
    return {
      ...result,
      targetResults: [toTargetResult(result, target)],
    };
  } finally {
    if (bodies) revokeReleasedBodies(bodies);
  }
}

const DEFAULT_SYNC_CONCURRENCY = 2;

export async function syncSelectedItems(
  options?: SyncOptions,
): Promise<SyncResult[]> {
  if (!beginOperation("sync")) {
    throw new Error(getString("err-busy-lock"));
  }
  try {
    return await syncSelectedItemsLocked(options);
  } finally {
    endOperation();
  }
}

async function syncSelectedItemsLocked(
  options?: SyncOptions,
): Promise<SyncResult[]> {
  const selected = options?.items ?? getSelectedItems(options?.pane);
  let items = selected.filter(
    (item) => !item.deleted && (item.isRegularItem?.() || item.isNote?.()),
  );
  // 未选中条目时，尝试同步当前选中的集合/文件夹
  if (!options?.items && !selected.length) {
    items = getSelectedCollectionItems(options?.pane);
  }
  if (!items.length) {
    throw new Error(getString("err-no-selection"));
  }

  const rawConcurrency =
    options?.concurrency ??
    Number(getPref("syncConcurrency") || DEFAULT_SYNC_CONCURRENCY);
  const concurrency =
    Number.isFinite(rawConcurrency) && rawConcurrency >= 1
      ? rawConcurrency
      : DEFAULT_SYNC_CONCURRENCY;

  const selectedNoteIds = items
    .filter((item) => item.isNote?.())
    .map((item) => item.id);
  const batchOptions = { ...options, excludeNoteIds: selectedNoteIds };
  return runWithConcurrency<Zotero.Item, SyncResult>(
    items,
    async (item) => {
      const review = await options?.reviewItem?.(item);
      if (options?.reviewItem && (!review || options.signal?.aborted)) {
        review?.dispose();
        return {
          itemKey: item.key,
          title: String(item.getField("title") || ""),
          success: false,
          error: "同步已取消",
        };
      }
      try {
        return await syncItem(
          item,
          review
            ? {
                ...batchOptions,
                remoteReview: review.remoteReview,
                incrementalSync: false,
              }
            : batchOptions,
        );
      } finally {
        review?.dispose();
      }
    },
    {
      concurrency: options?.reviewItem ? 1 : concurrency,
      signal: options?.signal,
      onAborted: () => ztoolkit.log("Sync cancelled by user"),
      onProgress: (completed, total, _result, _index, item) => {
        options?.onProgress?.(
          completed,
          total,
          String(item.getField("title") || ""),
        );
      },
    },
  );
}
