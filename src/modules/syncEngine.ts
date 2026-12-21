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
/**
 * Zotero → WPS/Craft 笔记同步引擎。
 */

import { saveZoteroItem } from "./pko/render/zoteroHtml";
import { WpsMcpClient, NoteOutline } from "./wpsMcpClient";
import {
  getSelectedItems,
  getSelectedCollectionItems,
  extractItemData,
  getAttachmentDataUrlAsync,
  hydrateAttachmentPaths,
  getItemModifiedTime,
} from "./zoteroItem";
import {
  buildNoteTitle,
  buildNoteXml,
  ZoteroNote,
  ZoteroNoteImage,
} from "../utils/xmlBuilder";
import {
  getPref,
  getMcpConfig,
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
  type CraftLibraryResult,
} from "./craftLibrary";
import {
  partitionFingerprint,
  readCraftDocIdFromExtra,
  syncItemCraft,
} from "./craftSync";
import { PARTITION_PHRASE } from "../utils/partition";
import {
  getMappedEntry,
  getCraftMappedEntry,
  getAllMappings,
  getWpsContentHash,
  recordSyncResult,
  clearTargetMapping,
  mappingKeyFor,
  getCraftLibraryState,
  setCraftLibraryState,
} from "./syncMapping";
import { computeContentHash, classifySyncChange } from "../utils/contentHash";
import { runWithConcurrency } from "../utils/concurrencyHelper";
import { operationLock, withOperationLock } from "../utils/operationLock";
import { getDefaultExtractOptions } from "../utils/extractOptions";
import { checkCancelled } from "../utils/cancellation";
import {
  markSelfSave,
  consumeSelfSaveEvent,
  discardSelfSave,
} from "../utils/selfSave";
import type {
  ConflictResolution,
  ConflictKind,
  SyncOptions,
  SyncErrorType,
  TargetSyncResult,
  SyncResult,
} from "./syncTypes";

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

/** WPS 分区 marker（语义 XML 段落）：短语与 Craft 端一致，标记前 = Zotero 区 */
const WPS_MARKER_XML = `<p>✍️ ${PARTITION_PHRASE}（Zotero 同步不会覆盖此区域）</p>`;

function collectSyncImages(notes: ZoteroNote[]) {
  return notes.flatMap((note) => note.images);
}

async function resolveImageSrc(
  img: ZoteroNoteImage,
  libraryID: number,
): Promise<string | undefined> {
  if (img.dataUrl) return img.dataUrl;
  const src = img.src;
  if (!src && !img.attachmentKey) return undefined;
  if (src && (/^https?:\/\//i.test(src) || src.startsWith("data:"))) {
    return src;
  }
  if (img.attachmentKey) {
    const dataUrl = await getAttachmentDataUrlAsync(
      img.attachmentKey,
      libraryID,
    );
    if (dataUrl) return dataUrl;
  }
  return undefined;
}

function isValidWpsTag(tag: string): boolean {
  if (!tag || !tag.trim()) return false;
  // WPS 标签不能包含这些字符或 emoji
  if (/[\\:*?"<>|]/g.test(tag)) return false;
  // 简单 emoji 范围过滤（常见 BMP + 补充面 emoji）
  if (/[\u{1F300}-\u{1F9FF}]/u.test(tag)) return false;
  return true;
}

function sanitizeWpsTag(tag: string): string {
  // 保留有效层级，每级截断至 20 字符，整体最多 10 级
  return tag
    .split("/")
    .map((level) => level.trim().slice(0, 20))
    .filter(Boolean)
    .slice(0, 10)
    .join("/");
}

/**
 * 同步笔记图片，返回插入失败的图片数（0 = 全部成功 / 无图片）。
 * 调用方用它决定能否提交完整内容基准：图片没推全就按未变更跳过，
 * 会让缺失的图片永远没有补试机会。
 */
async function syncNoteImages(
  client: WpsMcpClient,
  noteId: string,
  anchorId: string,
  notes: ZoteroNote[],
  libraryID: number,
  position: "before" | "after" = "after",
): Promise<number> {
  const noteImages = collectSyncImages(notes);
  if (!noteImages.length) return 0;
  let failed = 0;

  const resolvedImages = (
    await Promise.all(
      noteImages.map(async (img) => {
        const src = await resolveImageSrc(img, libraryID);
        return src ? { src, alt: img.alt || "Image" } : null;
      }),
    )
  ).filter(Boolean) as { src: string; alt: string }[];

  if (!resolvedImages.length) return 0;

  try {
    // 先插入一个标题块，作为图片分组的锚点
    const headingRes = await client.editBlock(noteId, "insert", {
      anchor_id: anchorId,
      position,
      content: "<h2>图片</h2>",
    });
    const imageAnchorId =
      (headingRes as any).last_block_id ||
      (headingRes as any).block_id ||
      anchorId;

    // 受控并发插入图片，避免一次性请求过多导致 WPS 服务端限流。
    await runWithConcurrency(
      resolvedImages,
      async (img) => {
        try {
          await client.insertImage(noteId, imageAnchorId, img.src, img.alt);
        } catch (e: any) {
          failed++;
          ztoolkit.log(
            "Sync single image failed",
            img.src.slice(0, 120),
            e?.message || String(e),
          );
        }
      },
      { concurrency: 3 },
    );
  } catch (e: any) {
    // 分组锚点插入失败等整体故障：至少有图片没推上去，按部分失败处理
    failed = Math.max(failed, 1);
    ztoolkit.log("Sync note images failed", e?.message || String(e));
  }
  return failed;
}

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

export function resolveAnalysisCraftTarget(
  item: Zotero.Item,
): string | undefined {
  if (!getPref("updateExisting")) return undefined;
  const mapped = getCraftMappedEntry(mappingKeyFor(item));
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
            const id = update ? resolveAnalysisCraftTarget(item) : undefined;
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

export function getClient(options?: SyncOptions): WpsMcpClient {
  const config = getMcpConfig();

  const interfaceType = options?.interfaceType || config.interfaceType;
  const endpoint = options?.endpoint || config.endpoint;
  const apiKey = options?.apiKey || config.apiKey;

  if (!apiKey) {
    const label =
      interfaceType === "local"
        ? getString("err-auth-local")
        : getString("err-auth-cloud");
    throw new Error(getString("err-not-configured-wps", { args: { label } }));
  }

  return new WpsMcpClient({ interfaceType, endpoint, apiKey });
}

export function isMappingInvalidError(err: any): boolean {
  const msg = String(err?.message || "").toLowerCase();
  const patterns = [
    "note not found",
    "笔记不存在",
    "note 不存在",
    "invalid note_id",
    "note_id 无效",
    "已删除",
    "deleted",
  ];
  return patterns.some((p) => msg.includes(p));
}

export interface WpsSearchCandidate {
  note_id?: string;
  title?: string;
}

/**
 * WPS 标题搜索兑底的候选选择器（纯函数，可单测）。
 *
 * 匹配优先级：
 *   1. 精确等于模板渲染后的完整标题（默认含「[Zotero] 」前缀）；
 *   2. 标题内含唯一 item key（模板变量 {{itemKey}}，全局唯一）；
 *   3. 宽松包含文献标题（旧笔记/自改标题场景，最易误报，放最后）。
 * 每一级都先过滤 isOwnedByOther：同名文献场景下，搜索兑底命中
 * 已映射给其他条目的笔记并接管，会让两篇共写一篇互相覆盖
 * （Craft 侧同型逻辑已早有此校验，见 craftSync 搜索兑底注释）。
 */
export function pickWpsSearchMatch(
  candidates: WpsSearchCandidate[],
  ref: { templateTitle: string; itemTitle: string; itemKey: string },
  isOwnedByOther: (noteId?: string) => boolean,
): WpsSearchCandidate | undefined {
  const norm = (s?: string) =>
    String(s || "")
      .trim()
      .toLowerCase();
  const tpl = norm(ref.templateTitle);
  const dataTitle = norm(ref.itemTitle);
  if (!tpl && !dataTitle) return undefined;

  const available = candidates.filter(
    (c) => c.note_id && !isOwnedByOther(c.note_id),
  );
  return (
    (tpl && available.find((c) => norm(c.title) === tpl)) ||
    available.find((c) => norm(c.title).includes(norm(ref.itemKey))) ||
    (dataTitle && available.find((c) => norm(c.title).includes(dataTitle))) ||
    undefined
  );
}

export function classifyError(err: any): SyncErrorType {
  const code = (err as any)?.code;
  const msg = String(err?.message || "").toLowerCase();

  // 优先根据结构化错误码判断
  if (code !== undefined) {
    if (
      code === 401 ||
      code === 403 ||
      code === "UNAUTHORIZED" ||
      code === "AUTH_ERROR" ||
      code === "INVALID_API_KEY"
    ) {
      return "mcp";
    }
    if (
      code === 429 ||
      code === 500 ||
      code === 502 ||
      code === 503 ||
      code === 504 ||
      code === "RATE_LIMIT" ||
      code === "TIMEOUT" ||
      code === "EMPTY_RESPONSE"
    ) {
      return "network";
    }
    if (
      code === "NOTE_NOT_FOUND" ||
      code === "INVALID_NOTE_ID" ||
      code === "BLOCK_NOT_FOUND" ||
      code === "INVALID_CONTENT" ||
      code === "TOOL_ERROR"
    ) {
      return "mcp";
    }
    if (code === "IMAGE_ERROR" || code === "INSERT_IMAGE_FAILED") {
      return "image";
    }
  }

  if (
    msg.includes("network") ||
    msg.includes("timeout") ||
    msg.includes("abort") ||
    msg.includes("offline") ||
    msg.includes("connection") ||
    msg.includes("enet") ||
    msg.includes("econnrefused") ||
    msg.includes("无法连接") ||
    msg.includes("连接超时")
  ) {
    return "network";
  }
  if (
    msg.includes("mcp error") ||
    msg.includes("mcp tool error") ||
    msg.includes("mcp initialize") ||
    msg.includes("initialize http") ||
    msg.includes("未配置") ||
    msg.includes("未提供") ||
    msg.includes("未返回") ||
    msg.includes("api key") ||
    msg.includes("token") ||
    msg.includes("认证") ||
    msg.includes("鉴权") ||
    msg.includes("unauthorized") ||
    msg.includes("invalid") ||
    msg.includes("expired") ||
    msg.includes("bad request")
  ) {
    return "mcp";
  }
  if (
    msg.includes("image") ||
    msg.includes("图片") ||
    msg.includes("insert_image")
  ) {
    return "image";
  }
  return "other";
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

/**
 * 双目标结果聚合：
 * - 无论成功失败都保留每个目标的独立结果（docId / URL / 错误明细）；
 * - 兼容字段 noteId / noteUrl 取 WPS 结果（保持单目标与旧消费者行为不变）；
 * - 任一目标失败则整体 success=false，并按目标名拼接错误。
 */
export function mergeSyncResults(
  results: SyncResult[],
  targets: ("wps" | "craft")[],
): SyncResult {
  const targetResults: TargetSyncResult[] = results.map((r, i) => ({
    target: targets[i],
    outcome: r.outcome ?? (r.success ? "success" : "failed"),
    ...(r.readback ? { readback: r.readback } : {}),
    success: r.success,
    ...(r.partialWarning ? { partial: true } : {}),
    ...(r.unchanged ? { unchanged: true } : {}),
    ...(r.craftLibrary ? { craftLibrary: r.craftLibrary } : {}),
    noteId: r.noteId,
    noteUrl: r.noteUrl,
    error: r.error,
  }));
  const failedIdx = results
    .map((r, i) => (r.success ? -1 : i))
    .filter((i) => i >= 0);
  const wpsIdx = targets.indexOf("wps");
  const primary = results[wpsIdx >= 0 ? wpsIdx : 0];
  if (!failedIdx.length) {
    return { ...primary, success: true, targetResults };
  }
  const errText = failedIdx
    .map((i) =>
      getString("err-target-failed", {
        args: {
          target: targets[i] === "wps" ? "WPS" : "Craft",
          error: results[i].error || getString("err-unknown"),
        },
      }),
    )
    .join("；");
  return {
    ...results[failedIdx[0]],
    success: false,
    error: errText,
    targetResults,
  };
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
  const targets = getSyncTargets();
  const bodies = options?.remoteReview
    ? await takeRemoteReview(options.remoteReview, item, targets)
    : undefined;
  const runTarget = async (target: "wps" | "craft") => {
    const notify = (stage: "running" | "done" | "partial" | "failed") => {
      try {
        if (!options?.signal?.aborted)
          options?.onTargetProgress?.(target, stage);
      } catch {
        /* UI observers must not change sync outcomes. */
      }
    };
    notify("running");
    let enteredWriter = false;
    try {
      checkCancelled(options?.signal);
      const body = bodies?.find((entry) => entry.surface === target);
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
      enteredWriter = true;
      const result = await (target === "craft"
        ? syncItemCraft(item, options, body, validateAtWrite)
        : syncItemWps(item, options, wpsBody, validateAtWrite, body?.targetId));
      if (target === "craft" && result.success) {
        const library = await syncCraftLibraryIndex(
          item,
          result,
          body?.craftLibrary,
          validateLibrary,
          options?.signal,
        );
        if (library) {
          result.craftLibrary = library;
          if (library.outcome !== "success")
            result.partialWarning = [
              result.partialWarning,
              `Craft 文献库索引${library.outcome === "unknown" ? "结果未知" : "未完成"}：${library.lastIndexError || library.outcome}`,
            ]
              .filter(Boolean)
              .join("；");
          result.unchanged = Boolean(result.unchanged && library.unchanged);
        }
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
      if (!bodies) throw error;
      return {
        success: false,
        itemKey: item.key,
        title: item.getField("title") as string,
        error: getString("err-unknown"),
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
      targetResults: [
        {
          target,
          outcome: result.outcome ?? (result.success ? "success" : "failed"),
          ...(result.readback ? { readback: result.readback } : {}),
          success: result.success,
          noteId: result.noteId,
          noteUrl: result.noteUrl,
          error: result.error,
          ...(result.partialWarning ? { partial: true } : {}),
          ...(result.unchanged ? { unchanged: true } : {}),
        },
      ],
    };
  } finally {
    if (bodies) revokeReleasedBodies(bodies);
  }
}

/** WPS 目标执行路径（单目标与双目标共用） */
async function syncItemWps(
  item: Zotero.Item,
  options?: SyncOptions,
  approvedBody?: string,
  validateAtWrite?: () => Promise<void>,
  approvedTargetId?: string,
): Promise<SyncResult> {
  const result: SyncResult = {
    success: false,
    itemKey: item.key,
    title: String(item.getField("title") || ""),
  };
  const itemModified = getItemModifiedTime(item);
  // 在 try 外声明：末尾的 recordSyncResult 位于 try/catch 之后，仍需读它
  let contentHash = "";
  let writeStarted = false;

  try {
    const titleTemplate =
      options?.titleTemplate || String(getPref("titleTemplate") || "");
    const bodyTemplate =
      options?.bodyTemplate || String(getPref("bodyTemplate") || "");

    const include = options?.include ?? getDefaultExtractOptions();
    const data = extractItemData(item, include);
    // 附件路径须在渲染（含 hash）之前确认，否则失效路径会进入正文与指纹
    await hydrateAttachmentPaths(data);
    const title = buildNoteTitle(data, titleTemplate);
    const xml = approvedBody ?? buildNoteXml(data, bodyTemplate);
    // 内容级基准：子笔记/批注修改不会 bump 父条目 dateModified，只有渲染正文
    // 的指纹才能真正判断"本次有没有需要推送的变化"。
    contentHash = computeContentHash(xml);

    result.title = data.title;

    checkCancelled(options?.signal);
    const client = getClient(options);
    let noteId: string | undefined;
    let noteUrl: string | undefined;
    let wasCreated = false;

    // 1. 优先使用本地映射表
    const updateExisting =
      options?.updateExisting ?? Boolean(getPref("updateExisting"));
    let mappedEntry = updateExisting
      ? getMappedEntry(mappingKeyFor(item))
      : undefined;
    let mapped = mappedEntry
      ? { noteId: mappedEntry.noteId!, noteUrl: mappedEntry.noteUrl || "" }
      : undefined;

    // 映射未命中时从条目 extra 字段恢复 noteId（冗余备份）。
    // 只恢复 mapped 不恢复 mappedEntry：无基准则增量/冲突/改动检测全部
    // 走完整同步，同步成功后由 recordSyncResult 重建基准。
    if (!mapped && updateExisting) {
      const extraNoteId = readNoteIdFromExtra(item);
      if (extraNoteId) {
        ztoolkit.log("Restore noteId from item extra", item.key, extraNoteId);
        mapped = { noteId: extraNoteId, noteUrl: "" };
      }
    }

    if (
      approvedTargetId !== undefined &&
      (mapped?.noteId ?? "") !== approvedTargetId
    )
      throw new Error("WPS destination changed; review again");

    // 校验映射笔记在 WPS 端仍可见（排除回收站）：笔记被删除后
    // get_note_outline 仍可读到回收站内容，但 search_notes/list_notes
    // 不返回回收站——判定已删则清映射与 extra 冗余，走新建。
    // 可见集合走 30s 缓存，批量同步期间只拉一次列表。
    if (mapped && updateExisting) {
      const mappedNoteId = mapped.noteId;
      let visible = false;
      try {
        const visibleIds = await getVisibleNoteIds(client);
        visible = visibleIds.has(mappedNoteId);
        if (!visible) {
          // 列表可能分页不全，用标题搜索按 note_id 复核后再判定
          const candidates = await client.searchNotes(data.title, 10);
          visible = candidates.some(
            (n) =>
              String((n as { note_id?: string }).note_id || "") ===
              mappedNoteId,
          );
        }
        // 列表/搜索索引可能延迟（真机复现：列表短时间丢条目 → 误判删除、
        // 误建孤儿笔记）：直读复核——readNote 成功且标题匹配视为仍可见
        if (!visible && mappedNoteId) {
          try {
            const direct = await client.readNote(mappedNoteId, 0, 3);
            const directTitle = String(
              (direct as { title?: string }).title || "",
            );
            const probe = data.title.slice(0, Math.min(30, data.title.length));
            if (probe && directTitle.includes(probe)) visible = true;
          } catch {
            // 直读失败维持原判定
          }
        }
      } catch (e) {
        // 校验失败保守沿用映射，避免误建重复笔记
        ztoolkit.log("Mapping visibility check failed (non-fatal)", e);
        visible = true;
      }
      if (!visible) {
        if (approvedBody !== undefined)
          throw new Error("WPS destination unavailable; review again");
        ztoolkit.log(
          "Mapped note trashed in WPS, clearing mapping",
          item.key,
          mappedNoteId,
        );
        // WPS 笔记进回收站：仅清 WPS 目标映射，保留 Craft 目标
        clearTargetMapping(mappingKeyFor(item), "wps");
        await clearNoteIdFromExtra(item);
        mapped = undefined;
        mappedEntry = undefined;
      }
    }

    // 增量同步：渲染正文与上次推送一致且上次同步成功 → 零写入跳过。
    // 用内容指纹而非 itemModified：子笔记/批注修改不 bump 父条目时间，旧判定
    // 会把这类变更误判为"未变更"而永久漏推。仍要求 noteModified 基准存在：
    // 老映射基准缺失时走一次完整同步补基准，否则 changePoller 会永远跳过该条。
    const incrementalSync =
      options?.incrementalSync ?? Boolean(getPref("incrementalSync"));
    const wpsBaseHash = mappedEntry ? getWpsContentHash(mappedEntry) : "";
    if (
      incrementalSync &&
      mappedEntry?.lastSuccess &&
      mappedEntry.noteModified &&
      wpsBaseHash &&
      wpsBaseHash === contentHash
    ) {
      ztoolkit.log("Content-hash WPS sync: skip unchanged render", item.key);
      result.success = true;
      result.unchanged = true;
      result.noteId = mappedEntry.noteId;
      result.noteUrl = mappedEntry.noteUrl;
      recordSyncResult(mappingKeyFor(item), {
        success: true,
        title: data.title,
        noteId: mappedEntry.noteId,
        noteUrl: mappedEntry.noteUrl,
        itemModified,
        wpsContentHash: wpsBaseHash,
      });
      // 补写 extra 冗余（老条目可能缺失）
      await writeNoteIdToExtra(item, mappedEntry.noteId!);
      return result;
    }

    // ── 三方冲突判定：上次推送内容 / 本次渲染 / 远端现状 ──────────────────
    // 旧实现按 itemModified 与 update_time 各自独立判断，双端同时修改时会
    // 连弹两次并最终静默覆盖。现在统一成一次决策，并显式产出 "both"。
    const promptOnConflict =
      options?.promptOnConflict ?? Boolean(getPref("promptOnConflict"));

    // WPS 端改动信号：update_time 晚于记录基准。分区就绪时 marker 后的
    // 用户区手改是预期行为（分区同步本就保留），不构成冲突。
    let wpsModified = "";
    let remoteChanged = false;
    if (
      mapped &&
      mappedEntry?.lastSuccess &&
      mappedEntry.noteModified &&
      !mappedEntry.wpsMarkerBlockId
    ) {
      try {
        const info = await client.getNoteInfo(mapped.noteId);
        wpsModified = String(info.updateTime || "");
        remoteChanged =
          Boolean(wpsModified) &&
          Number(wpsModified) > Number(mappedEntry.noteModified);
        if (remoteChanged) {
          ztoolkit.log(
            "WPS-side modification detected",
            item.key,
            mappedEntry.noteModified,
            "->",
            wpsModified,
          );
        }
      } catch (e: any) {
        // fail-closed：读不到远端状态就中止本次写入。
        // 旧行为按「远端未变」继续，自动同步会因此直接覆盖掉别人刚在
        // WPS 端做的修改。失败会保留旧基准，下次同步再试。
        ztoolkit.log("WPS-side modification check failed, aborting sync", e);
        const err: any = new Error(
          `无法确认 WPS 端是否有新改动，已中止本次同步以避免覆盖远端修改（${e?.message || e}）`,
        );
        err.code = "REMOTE_CHECK_FAILED";
        throw err;
      }
    }

    const verdict = classifySyncChange({
      baseHash: wpsBaseHash,
      localHash: contentHash,
      remoteChanged,
    });
    // 老映射没有内容基准：退回 itemModified 判定，避免升级后把每条都
    // 当成「本地已改」而弹一堆冲突；完整同步成功后即写入新基准。
    const localChanged = verdict.hasBaseline
      ? verdict.localChanged
      : Boolean(
          mappedEntry?.itemModified &&
          mappedEntry.itemModified !== itemModified,
        );
    const conflictKind: ConflictKind | undefined =
      localChanged && remoteChanged
        ? "both"
        : localChanged
          ? "item"
          : remoteChanged
            ? "wps"
            : undefined;

    if (
      conflictKind &&
      mappedEntry?.lastSuccess &&
      promptOnConflict &&
      options?.onConflict
    ) {
      const resolution = await options.onConflict(
        item,
        data.title,
        mappedEntry,
        conflictKind,
      );
      if (resolution === "skip") {
        result.success = true;
        result.noteId = mappedEntry.noteId;
        result.noteUrl = mappedEntry.noteUrl;
        // skip = 用户选择「这次先不同步」，冲突并没有被解决。
        // 因此 itemModified / noteModified / 内容基准全部保持原值：
        // 一旦把远端基准对齐到新值，下次本地再改时 both 冲突会退化成 item，
        // 自动同步就会直接覆盖掉当初被跳过的那批远端修改。
        recordSyncResult(mappingKeyFor(item), {
          success: true,
          title: data.title,
          noteId: mappedEntry.noteId,
          noteUrl: mappedEntry.noteUrl,
        });
        return result;
      }
      if (resolution === "create-copy") {
        if (approvedBody !== undefined)
          throw new Error("WPS destination changed; review again");
        noteId = undefined;
        noteUrl = undefined;
        mapped = undefined;
        mappedEntry = undefined;
      }
      // overwrite（或未开启冲突提示）→ 覆盖 WPS 端继续
    }

    if (mapped) {
      noteId = mapped.noteId;
      noteUrl = mapped.noteUrl;
    }

    // 2. 映射未命中时，按标题关键词搜索（用文献标题本身做锚点，
    //    与标题模板前缀无关，避免用户改模板后兜底失效重复建笔记）
    if (!noteId && updateExisting && approvedBody === undefined) {
      const existing = (await client.searchNotes(
        data.title,
        10,
      )) as WpsSearchCandidate[];
      const mappings = getAllMappings();
      const isOwnedByOther = (id?: string) =>
        !id
          ? false
          : Object.entries(mappings).some(
              ([k, e]) => k !== mappingKeyFor(item) && e.noteId === id,
            );
      const match = pickWpsSearchMatch(
        existing,
        {
          templateTitle: title,
          itemTitle: data.title,
          itemKey: item.key,
        },
        isOwnedByOther,
      );
      if (match) {
        ztoolkit.log("WPS search fallback hit", item.key, match.note_id);
        noteId = match.note_id;
      }
    }

    // 3. 仍无匹配则新建笔记
    if (!noteId) {
      // 首写前最后复核：目标快照或审批在此刻失效则零写退出
      await validateAtWrite?.();
      checkCancelled(options?.signal);
      const created = await client.createNote(title);
      writeStarted = true;
      noteId = created.noteId;
      noteUrl = created.noteUrl;
      wasCreated = true;
      result.noteId = noteId;
      result.noteUrl = noteUrl;
      // 保留已创建的目标供失败后重试，同时让首写复核仍看到审批时的映射。
      await validateAtWrite?.();
      checkCancelled(options?.signal);
    }

    // 获取笔记大纲；若本地映射失效（笔记被删除/不存在），自动重建
    let outline: NoteOutline;
    try {
      outline = await client.getNoteOutline(noteId);
    } catch (err: any) {
      if (mapped && isMappingInvalidError(err) && approvedBody === undefined) {
        ztoolkit.log("Mapped note invalid, recreating", item.key, noteId);
        // 只清 WPS 目标字段：Craft 侧的 docId / 基准不能跟着丢
        clearTargetMapping(mappingKeyFor(item), "wps");
        const created = await client.createNote(title);
        writeStarted = true;
        noteId = created.noteId;
        noteUrl = created.noteUrl;
        wasCreated = true;
        result.noteId = noteId;
        result.noteUrl = noteUrl;
        outline = await client.getNoteOutline(noteId);
      } else {
        throw err;
      }
    }

    const firstBlockId = outline?.blocks?.[0]?.id;
    if (!firstBlockId) {
      throw new Error(getString("err-no-block-id"));
    }

    checkCancelled(options?.signal);

    // 写入/覆盖内容：
    // - 新建笔记：替换首段并追加分区 marker，之后同步只重写 marker 前的 Zotero 区；
    // - 已有笔记：块级分区替换（delete marker 前 + insert），用户笔记区零触碰；
    //   旧映射无 marker 时回退全量并重建分区（与 Craft no-marker 行为对等）。
    let imageAnchorId = firstBlockId;
    let imageAnchorPosition: "before" | "after" = "after";
    if (wasCreated) {
      await validateAtWrite?.();
      checkCancelled(options?.signal);
      writeStarted = true;
      await client.editBlock(noteId, "replace", {
        block_id: firstBlockId,
        content: xml,
      });
      // marker 独立 insert（尾部拼接会被 WPS 解析丢弃，真机复现）
      try {
        const markerId = await client.appendMarkerBlock(
          noteId,
          WPS_MARKER_XML,
          PARTITION_PHRASE,
        );
        if (!markerId)
          throw new Error("WPS marker was not confirmed after insertion");
        result.wpsMarkerBlockId = markerId;
        imageAnchorId = markerId;
        imageAnchorPosition = "before";
      } catch (e) {
        ztoolkit.log("Append WPS marker failed", e);
        throw new Error(
          "WPS content was written but its protected-region marker could not be verified; synchronization is incomplete",
        );
      }
    } else {
      // 覆盖既有笔记的首写前最后复核（新建路径已在 createNote 前复核）
      await validateAtWrite?.();
      checkCancelled(options?.signal);
      writeStarted = true;
      const region = await client.replaceZoteroRegion(
        noteId,
        xml,
        PARTITION_PHRASE,
        WPS_MARKER_XML,
        outline,
        approvedBody !== undefined,
        async () => {
          await validateAtWrite?.();
          checkCancelled(options?.signal);
        },
      );
      result.wpsMarkerBlockId = region.markerBlockId;
      imageAnchorId = region.imageAnchorId;
      imageAnchorPosition = region.imageAnchorPosition;
    }

    // 同步 Zotero 笔记中的图片（外网 URL、内嵌 data URL、本地附件转 base64）
    const failedImages = approvedBody
      ? 0
      : await syncNoteImages(
          client,
          noteId,
          imageAnchorId,
          data.notes,
          item.libraryID,
          imageAnchorPosition,
        );

    // 同步标签（清理非法字符、emoji、超长层级）
    let tagSyncFailed = false;
    const tagsToAdd = [...data.tags, ...(options?.addTags || [])]
      .filter(isValidWpsTag)
      .map(sanitizeWpsTag)
      .filter(Boolean);
    if (tagsToAdd.length) {
      // 标签失败不阻断正文，但要记下来：不能据此提交完整内容基准
      try {
        await client.addNoteTags(noteId, tagsToAdd);
      } catch (e) {
        tagSyncFailed = true;
        ztoolkit.log("Add note tags failed (non-fatal)", e);
      }
    }
    if (failedImages > 0 || tagSyncFailed) {
      const parts: string[] = [];
      if (failedImages > 0) parts.push(`${failedImages} 张图片`);
      if (tagSyncFailed) parts.push("标签");
      result.partialWarning = `正文已同步，但 ${parts.join("、")}未能推送，下次同步会重试`;
    }

    // 保存/更新映射
    const finalUrl =
      noteUrl || `https://ainote.kdocs.cn/wps-notes-hub/note/${noteId}`;
    result.success = true;
    result.noteId = noteId;
    result.noteUrl = finalUrl;

    // 记录写入后的 WPS 端 update_time 作为下次改动检测基准（失败不阻断）
    try {
      const info = await client.getNoteInfo(noteId);
      if (info.updateTime) {
        result.noteModified = String(info.updateTime);
      }
    } catch (e) {
      ztoolkit.log("Record noteModified failed (non-fatal)", e);
    }

    // 冗余写入 noteId 到条目 extra（幂等，失败不阻断）
    await writeNoteIdToExtra(item, noteId);
  } catch (err: any) {
    result.error = err?.message || String(err);
    if (writeStarted) result.error = `SYNC_INCOMPLETE: ${result.error}`;
    result.errorType = classifyError(err);
    result.errorCode = (err as any)?.code;
    ztoolkit.log(
      "Sync failed",
      item.key,
      result.errorType,
      result.errorCode,
      result.error,
    );
  }

  recordSyncResult(mappingKeyFor(item), {
    success: result.success,
    title: result.title,
    noteId: result.noteId,
    noteUrl: result.noteUrl,
    itemModified,
    noteModified: result.noteModified,
    wpsMarkerBlockId: result.wpsMarkerBlockId,
    // 只在成功且渲染成功时更新内容基准；失败必须保留旧基准，否则下次会误判"未变更"。
    // 图片/标签部分失败同样不提交基准：正文虽写入，但剩余部分要在下次同步补试。
    wpsContentHash:
      result.success && contentHash && !result.partialWarning
        ? contentHash
        : undefined,
    error: result.error,
    errorType: result.errorType,
    errorCode: result.errorCode,
  });

  return result;
}

const EXTRA_NOTE_ID_KEY = "ZWS-Note-Id";

/** 从条目 extra 字段读取冗余备份的 WPS noteId */
export function readNoteIdFromExtra(item: Zotero.Item): string | undefined {
  const extra = (item.getField("extra") as string) || "";
  for (const line of extra.split(/\r?\n/)) {
    const m = line.match(/^\s*ZWS-Note-Id\s*:\s*(\S+)\s*$/i);
    if (m) return m[1];
  }
  return undefined;
}

/**
 * 把 noteId 冗余写入条目 extra 字段（映射丢失时可从条目自身恢复）。
 * 幂等：值未变化不保存，避免触发条目修改→自动同步循环；失败不阻断。
 */
export async function writeNoteIdToExtra(
  item: Zotero.Item,
  noteId: string,
): Promise<void> {
  try {
    const base = ((item.getField("extra") as string) || "").replace(/\s+$/, "");
    const lines = base
      ? base.split(/\r?\n/).filter((l) => !/^\s*ZWS-Note-Id\s*:/i.test(l))
      : [];
    const next = [...lines, `${EXTRA_NOTE_ID_KEY}: ${noteId}`].join("\n");
    if (next === base) return;
    item.setField("extra", next);
    // saveTx 触发的 modify 属于自我修改：标记后由 hooks.onNotify 过滤，
    // 避免自动同步再排一轮全量同步
    const selfSaveMarker = markSelfSave(item.key);
    try {
      await saveZoteroItem(item, { notifierData: selfSaveMarker });
    } catch (e) {
      discardSelfSave(item.key, selfSaveMarker);
      throw e;
    }
    ztoolkit.log("Wrote noteId to item extra", item.key, noteId);
  } catch (e) {
    ztoolkit.log("Write noteId to extra failed (non-fatal)", e);
  }
}

// 正常笔记可见集合缓存（回收站校验用）：批量同步期间共享，
// 避免每篇同步都拉一次 list_notes。
let visibleNotesCache: { ids: Set<string>; ts: number } | null = null;
const VISIBLE_CACHE_TTL = 30_000;

export async function getVisibleNoteIds(
  client: ReturnType<typeof getClient>,
): Promise<Set<string>> {
  if (
    visibleNotesCache &&
    Date.now() - visibleNotesCache.ts < VISIBLE_CACHE_TTL
  ) {
    return visibleNotesCache.ids;
  }
  const all = await client.listNotes(1000);
  const ids = new Set(all.map((n) => String(n.note_id || "")).filter(Boolean));
  visibleNotesCache = { ids, ts: Date.now() };
  return ids;
}

/**
 * 清除条目 extra 中的 noteId 冗余行（映射笔记在 WPS 端被删除时调用，
 * 避免下次同步从 extra 恢复到已进回收站的 noteId）。失败不阻断。
 */
export async function clearNoteIdFromExtra(item: Zotero.Item): Promise<void> {
  try {
    const base = ((item.getField("extra") as string) || "").replace(/\s+$/, "");
    const lines = base
      ? base.split(/\r?\n/).filter((l) => !/^\s*ZWS-Note-Id\s*:/i.test(l))
      : [];
    const next = lines.join("\n");
    if (next === base) return;
    item.setField("extra", next);
    const selfSaveMarker = markSelfSave(item.key);
    try {
      await saveZoteroItem(item, { notifierData: selfSaveMarker });
    } catch (e) {
      discardSelfSave(item.key, selfSaveMarker);
      throw e;
    }
    ztoolkit.log("Cleared noteId from item extra", item.key);
  } catch (e) {
    ztoolkit.log("Clear noteId from extra failed (non-fatal)", e);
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
  let items = getSelectedItems(options?.pane).filter(
    (item) => item.isRegularItem && item.isRegularItem(),
  );
  // 未选中条目时，尝试同步当前选中的集合/文件夹
  if (!items.length) {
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
                ...options,
                remoteReview: review.remoteReview,
                incrementalSync: false,
              }
            : options,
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
