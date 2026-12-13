import {
  readReleasedBody,
  type RemoteReviewBody,
} from "./analysis/previewStore";
import { recordVerifiedBaseline } from "./pko/readback";
import { bindLayoutEnvelope } from "./pko/layout/envelope";
import type { ReauthoringEnvelope } from "../types/layout";
import {
  canWriteCraft,
  probeCraftBoundary,
  recordCraftCapability,
} from "./pko/craftProbe";
/**
 * Zotero → Craft 文档同步（syncTarget=craft 时的执行路径）。
 *
 * Craft 特性驱动的同步方案：
 * - 内容以 Markdown 写入（fetch children → delete → insert）；块级 diff 先生成
 *   最小 PUT 增量计划，命中率过低时回退全量替换（与 WPS 端分区替换策略不同）
 * - 标题搜索兜底召回已存在文档（GET /documents/search）
 * - 429 限流由 CraftClient 统一退避；空间级预算 100 req/60s
 * - 映射 craftDocId + extra 冗余 ZWS-Craft-Id 双保险
 */

import { saveZoteroItem } from "./pko/render/zoteroHtml";
import type { SyncOptions, SyncResult, ConflictKind } from "./syncTypes";
import { markSelfSave, discardSelfSave } from "../utils/selfSave";
import { getDefaultExtractOptions } from "../utils/extractOptions";
import { checkCancelled } from "../utils/cancellation";
import {
  extractItemData,
  getItemModifiedTime,
  hydrateAttachmentPaths,
} from "./zoteroItem";
import { buildNoteTitle } from "../utils/xmlBuilder";
import { renderCraftBody } from "../utils/craftLayout";
import { splitTopLevelBlocks, buildDiffPlan } from "../utils/blockDiff";
import { getCraftConfig, getPref } from "../utils/prefs";
import { getString } from "../utils/locale";
import { computeContentHash, classifySyncChange } from "../utils/contentHash";
import {
  getCraftClient,
  CraftError,
  extractLastModified,
  type CraftClient,
  type CraftBlock,
} from "./craftClient";
import {
  getCraftMappedEntry,
  getAllMappings,
  getCraftBaseline,
  getCraftContentHash,
  getCraftNoteUrl,
  recordSyncResult,
  clearTargetMapping,
  mappingKeyFor,
} from "./syncMapping";

const EXTRA_CRAFT_ID_KEY = "ZWS-Craft-Id";

/** 分区标记块内容：标记之前 = Zotero 区（同步器独占），之后 = 用户笔记区（永不覆盖）。
 *  短语来自共享 partition 模块（与 WPS 分区一致，避免循环依赖）。 */
import { PARTITION_PHRASE } from "../utils/partition";
const PARTITION_MARKER_MARKDOWN = `---\n\n**✍️ ${PARTITION_PHRASE}**（Zotero 同步不会覆盖此区域）`;

export { computeContentHash };

export function partitionFingerprint(blocks: readonly CraftBlock[]): string {
  const shape = (block: CraftBlock): unknown => [
    block.id,
    block.type || "",
    block.markdown || "",
    (block.content || []).map(shape),
  ];
  return computeContentHash(JSON.stringify(blocks.map(shape)));
}

function findFolderByName(
  nodes: { id: string; name?: string; folders?: unknown[] }[],
  name: string,
): { id: string } | null {
  for (const n of nodes) {
    if (String(n.name || "").trim() === name) return { id: n.id };
    const sub = (n.folders || []) as typeof nodes;
    if (sub.length) {
      const hit = findFolderByName(sub, name);
      if (hit) return hit;
    }
  }
  return null;
}

/**
 * 按首标签解析归档文件夹（craftArchiveByTag 开启时）：
 * 找同名 Craft 文件夹，没有就建在默认文件夹下；任何失败都回落默认文件夹，
 * 归档失败不阻塞同步本身。
 */
async function resolveArchiveFolderId(
  client: CraftClient,
  item: Zotero.Item,
  cfg: { folderId: string },
  beforeWrite?: () => Promise<void>,
): Promise<string | undefined> {
  const fallback = cfg.folderId || undefined;
  try {
    if (!getPref("craftArchiveByTag")) return fallback;
    const tags = item
      .getTags()
      .map((t) => String(t.tag || "").trim())
      .filter(Boolean);
    if (!tags.length) return fallback;
    // 归档标签选择：优先含 / 的层级标签（语义分类），否则第一个"正常"
    // 标签（字母/数字/中文开头——跳过 /done、emoji 等标记型标签）
    const bare = (t: string) => t.replace(/^#/, "");
    const hierarchical = tags.find((t) => t.includes("/"));
    const normal = tags.find((t) => /^[\w一-鿿]/.test(bare(t)));
    const tag = hierarchical || normal || tags[0];
    // 文件夹名规范化：去 #、斜杠与空白转连字符（Craft 对含 / 的文件夹名
    // 会直接 502）、连续分隔符合并、去首尾连字符、限长
    const name = bare(tag)
      .replace(/[/\s]+/g, "-")
      .replace(/-+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 60);
    if (!name) return fallback;
    const tree = await client.listFolders();
    const hit = findFolderByName(tree.items || [], name);
    if (hit) return hit.id;
    await beforeWrite?.();
    const created = await client.createFolders([
      { name, parentFolderId: cfg.folderId || undefined },
    ]);
    const id = (created.items || [])[0]?.id;
    if (id) {
      ztoolkit.log("Craft archive folder created", name, id);
      return id;
    }
    return fallback;
  } catch (e) {
    ztoolkit.log("Craft archive folder resolve failed, fallback", e);
    return fallback;
  }
}

/** 从条目 extra 读取冗余备份的 Craft documentId */
export function readCraftDocIdFromExtra(item: Zotero.Item): string | undefined {
  const extra = (item.getField("extra") as string) || "";
  for (const line of extra.split(/\r?\n/)) {
    const m = line.match(/^\s*ZWS-Craft-Id\s*:\s*(\S+)\s*$/i);
    if (m) return m[1];
  }
  return undefined;
}

/** 把 Craft documentId 冗余写入 extra（幂等，失败不阻断） */
export async function writeCraftDocIdToExtra(
  item: Zotero.Item,
  docId: string,
): Promise<void> {
  try {
    const base = ((item.getField("extra") as string) || "").replace(/\s+$/, "");
    const lines = base
      ? base.split(/\r?\n/).filter((l) => !/^\s*ZWS-Craft-Id\s*:/i.test(l))
      : [];
    const next = [...lines, `${EXTRA_CRAFT_ID_KEY}: ${docId}`].join("\n");
    if (next === base) return;
    item.setField("extra", next);
    const selfSaveMarker = markSelfSave(item.key);
    try {
      await saveZoteroItem(item, { notifierData: selfSaveMarker });
    } catch (e) {
      discardSelfSave(item.key, selfSaveMarker);
      throw e;
    }
    ztoolkit.log("Wrote craftDocId to item extra", item.key, docId);
  } catch (e) {
    ztoolkit.log("Write craftDocId to extra failed (non-fatal)", e);
  }
}

/** 清除 extra 中的 Craft 冗余行（映射文档被删时调用） */
export async function clearCraftDocIdFromExtra(
  item: Zotero.Item,
): Promise<void> {
  try {
    const base = ((item.getField("extra") as string) || "").replace(/\s+$/, "");
    const lines = base
      ? base.split(/\r?\n/).filter((l) => !/^\s*ZWS-Craft-Id\s*:/i.test(l))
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
    ztoolkit.log("Cleared craftDocId from item extra", item.key);
  } catch (e) {
    ztoolkit.log("Clear craftDocId from extra failed (non-fatal)", e);
  }
}

function classifyCraftError(err: unknown): SyncResult["errorType"] {
  if (err instanceof CraftError) {
    if (
      ["CRAFT_ANCHOR_REQUIRED", "CRAFT_OWNERSHIP_CONFLICT"].includes(
        String(err.code),
      )
    )
      return "other";
    if (err.status === 0 || err.code === "NETWORK") return "network";
    if (err.status === 401 || err.status === 403 || err.status === 429) {
      return "network";
    }
    return "mcp";
  }
  return "other";
}

/**
 * 全量替换文档正文：取根下子块 → 先插入新 Markdown → 再删旧子块。
 * 先插后删：insert 失败（断网/429）时旧内容仍在，不会留下只剩标题的空文档；
 * insert 成功而 delete 部分失败时内容短暂重复，下次同步 fetch 全量子块后自愈。
 */
/**
 * 全量替换文档正文：取根下子块 → 先插入新 Markdown → 再删旧子块。
 * 先插后删：insert 失败（断网/429）时旧内容仍在，不会留下只剩标题的空文档；
 * insert 成功而 delete 失败时，同轮重取子块复核后重删一次，仍滞留则抛错——
 * 本轮判失败可保住增量基准（recordSyncResult 不写 lastSuccess），
 * 下次同步走完整流程真正自愈；若静默容忍，增量跳过会让重复内容
 * 一直滞留到条目下次被修改。
 *
 * 分区模式（markerBlockId 已知或远端存在标记块）：
 * 标记块之前的块 = Zotero 区（同步器独占，可安全删除重写）；
 * 标记块及其后的块 = 用户笔记区，本函数永不触碰。
 * 无标记块（首次分区/老文档）：按全量替换处理，写入后在末尾建立标记。
 */
export async function replaceDocumentContent(
  client: CraftClient,
  docId: string,
  markdown: string,
  markerBlockId?: string,
  initialize = false,
  ownership?: string,
  beforeFirstWrite?: () => Promise<void>,
): Promise<{ markerBlockId?: string; ownership?: string }> {
  const root = await client.fetchBlocks(docId, { maxDepth: -1 });
  const blocks = (root.content || []).filter((b) => b.id && b.id !== docId);

  // ID 不是归属证明；分区短语不唯一时也不猜测边界。
  const candidates = blocks.filter((block) =>
    String(block.markdown || "").includes(PARTITION_PHRASE),
  );
  if (
    candidates.length > 1 ||
    (markerBlockId && candidates[0]?.id !== markerBlockId)
  ) {
    throw new CraftError(
      "Craft 同步锚点不唯一或与已登记锚点不符，已停止写入。",
      0,
      "CRAFT_ANCHOR_REQUIRED",
    );
  }
  const markerIdx =
    candidates.length === 1 ? blocks.indexOf(candidates[0]) : -1;
  const marker = markerIdx >= 0 ? blocks[markerIdx] : undefined;

  if (marker) {
    if (
      !ownership ||
      ownership !== partitionFingerprint(blocks.slice(0, markerIdx))
    ) {
      throw new CraftError(
        ownership
          ? getString("err-craft-partition-edited")
          : getString("err-craft-partition-unverified"),
        0,
        "CRAFT_OWNERSHIP_CONFLICT",
      );
    }
    // P1 块级增量：PUT 变更块（保留 id）、删多余、插缺失；匹配率不足回退全量
    const remote = blocks
      .slice(0, markerIdx)
      .map((b) => ({ id: b.id as string, markdown: String(b.markdown || "") }));
    const rendered = splitTopLevelBlocks(markdown);
    const plan = buildDiffPlan(remote, rendered);

    if (plan) {
      if (plan.puts.length || plan.inserts.length || plan.deletes.length)
        await beforeFirstWrite?.();
      if (plan.puts.length) {
        await client.updateBlocks(plan.puts);
      }
      // 先插后删：降级插入的锚点可能是待删块，先插保锚点存在
      if (plan.inserts.length) {
        let insIdx = 0;
        while (insIdx < plan.inserts.length) {
          const anchor = plan.inserts[insIdx].anchorId;
          const chunk: string[] = [];
          while (
            insIdx < plan.inserts.length &&
            plan.inserts[insIdx].anchorId === anchor
          ) {
            chunk.push(plan.inserts[insIdx].markdown);
            insIdx++;
          }
          await client.insertBlocks(docId, chunk.join("\n\n"), {
            position: "before",
            siblingId: anchor ?? marker.id,
          });
        }
      }
      if (plan.deletes.length) {
        await deleteBlocksWithRecheck(
          client,
          docId,
          plan.deletes,
          marker.id,
          blocks.slice(0, markerIdx),
        );
      }
      return { markerBlockId: marker.id };
    }
    // 匹配率不足（模板大改/结构漂移）→ 回退 P0 全量分区替换
    // 先插后删（同无标记路径的保底顺序）：插入失败（400/断网）时旧内容仍在，
    // 不会留下只剩 marker 的空 Zotero 区；先删后插一旦插入失败正文即丢
    const oldIds = blocks.slice(0, markerIdx).map((b) => b.id);
    if (markdown.trim() || oldIds.length) await beforeFirstWrite?.();
    if (markdown.trim()) {
      await client.insertBlocks(docId, markdown, {
        position: "before",
        siblingId: marker.id,
      });
    }
    await deleteBlocksWithRecheck(
      client,
      docId,
      oldIds,
      marker.id,
      blocks.slice(0, markerIdx),
    );
    return { markerBlockId: marker.id };
  }

  // 旧文档缺锚点时无法判断哪些块属于用户，不允许自动接管。
  if (!initialize || blocks.length !== 0) {
    throw new CraftError(
      "Craft 文档缺少可验证的同步锚点，已停止写入并保留原正文。",
      0,
      "CRAFT_ANCHOR_REQUIRED",
    );
  }
  await beforeFirstWrite?.();
  if (markdown.trim()) {
    await client.insertBlocks(docId, markdown, {
      position: "end",
      pageId: docId,
    });
  }
  const markerRes = await client.insertBlocks(
    docId,
    PARTITION_MARKER_MARKDOWN,
    {
      position: "end",
      pageId: docId,
    },
  );
  // Craft 会把 `---` 拆成「分隔线 + 文本」两块：取含短语的文本块，勿取 items[0]
  const markerItems = markerRes.items || [];
  const markerItem =
    markerItems.find((it) =>
      String(it.markdown || "").includes(PARTITION_PHRASE),
    ) ?? markerItems[markerItems.length - 1];
  const newMarkerId = markerItem?.id;
  if (!newMarkerId) {
    throw new CraftError("Craft 未返回同步锚点 ID", 0, "CRAFT_ANCHOR_REQUIRED");
  }
  return { markerBlockId: newMarkerId };
}

/** 删除块 + 失败复核重删（滞留则抛错，下次同步自愈） */
async function deleteBlocksWithRecheck(
  client: CraftClient,
  docId: string,
  oldIds: string[],
  anchorId: string,
  originalRegion: CraftBlock[],
): Promise<void> {
  if (!oldIds.length) return;

  const failed: string[] = [];
  for (let i = 0; i < oldIds.length; i += 100) {
    const batch = oldIds.slice(i, i + 100);
    try {
      await client.deleteBlocks(batch);
    } catch (e) {
      ztoolkit.log("deleteBlocks batch failed, will recheck", e);
      failed.push(...batch);
    }
  }
  if (!failed.length) return;

  // 复核：重取子块后，滞留块 = 失败批次 ∩ 仍存在的块
  // （新内容 id 不在 oldIds 里，不会误判；Craft 端合并/重排后
  // 部分旧 id 已消失，交集才是真滞留）
  const after = await client.fetchBlocks(docId, { maxDepth: -1 });
  const current = after.content || [];
  const boundary = current.findIndex(
    (b) =>
      b.id === anchorId && String(b.markdown || "").includes(PARTITION_PHRASE),
  );
  const leftover = failed.filter((id) =>
    current.some((block) => block.id === id),
  );
  const original = new Map(
    originalRegion.map((block) => [block.id, partitionFingerprint([block])]),
  );
  if (
    boundary < 0 ||
    leftover.some((id) => {
      const index = current.findIndex((block) => block.id === id);
      return (
        index >= boundary ||
        partitionFingerprint([current[index]]) !== original.get(id)
      );
    })
  ) {
    throw new CraftError(
      "删除复核时同步边界或块内容已变化，已停止重试。",
      0,
      "CRAFT_OWNERSHIP_CONFLICT",
    );
  }
  if (!leftover.length) return;

  for (let i = 0; i < leftover.length; i += 100) {
    try {
      await client.deleteBlocks(leftover.slice(i, i + 100));
    } catch (e) {
      throw new CraftError(
        `旧内容清理失败（${leftover.length} 块滞留），本次同步判失败，下次同步将自动重试：${
          e instanceof Error ? e.message : String(e)
        }`,
        0,
        "DELETE_LEFTOVER",
      );
    }
  }
}

/** 同步元信息脚注：灰色小字 + 回链（Craft 块级 <caption>），追加在正文末尾 */
function buildSyncFootNote(data: { zoteroLink?: string }, v3: boolean): string {
  const now = new Date();
  const pad = (n: number) => String(n).padStart(2, "0");
  const time = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())} ${pad(now.getHours())}:${pad(now.getMinutes())}`;
  const link = data.zoteroLink
    ? ` · [在 Zotero 中打开](${data.zoteroLink})`
    : "";
  return `\n\n${v3 ? "****" : "---"}\n\n<caption>同步于 ${time}${link}</caption>`;
}

export async function syncItemCraft(
  item: Zotero.Item,
  options?: SyncOptions,
  review?: RemoteReviewBody,
  validateAtWrite?: () => Promise<void>,
): Promise<SyncResult> {
  const result: SyncResult = {
    success: false,
    itemKey: item.key,
    title: String(item.getField("title") || ""),
  };

  const cfg = getCraftConfig();
  if (!cfg.link || !cfg.token) {
    result.error = getString("err-craft-unconfigured");
    result.errorType = "other";
    return result;
  }
  // 取消信号一路传到网络层：用户取消 / 插件关闭时中断在途请求与退避
  const client = getCraftClient(cfg.link, cfg.token, options?.signal);
  const itemModified = getItemModifiedTime(item);

  try {
    const approvedBody = review && (await readReleasedBody(review, "craft"));
    const capability = await probeCraftBoundary(client);
    if (!options?.signal?.aborted) recordCraftCapability(capability);
    if (options?.signal?.aborted) {
      throw new CraftError("E011: Craft (aborted)", 0, "ABORTED");
    }
    if (!canWriteCraft(capability)) {
      throw new CraftError(
        `E011: Craft (${capability.state})`,
        0,
        options?.signal?.aborted ? "ABORTED" : "E011",
      );
    }

    const titleTemplate =
      options?.titleTemplate || String(getPref("titleTemplate") || "");
    const bodyTemplate =
      options?.bodyTemplate || String(getPref("bodyTemplate") || "");

    const include = options?.include ?? getDefaultExtractOptions();
    const data = extractItemData(item, include);
    // 附件路径须在渲染（含 hash）之前确认，否则失效路径会进入正文与指纹
    await hydrateAttachmentPaths(data);
    const title = buildNoteTitle(data, titleTemplate);
    // 正文与脚注分离：脚注含同步时间（每次渲染必变），指纹只算正文，
    // 否则幂等跳过永远不命中
    const { markdown: bodyMarkdown, native: v3Layout } = approvedBody
      ? { markdown: approvedBody, native: true }
      : renderCraftBody(
          data,
          bodyTemplate,
          String(getPref("readingPreset") || "full"),
        );
    const contentHash = computeContentHash(bodyMarkdown);
    const markdown =
      approvedBody ?? bodyMarkdown + buildSyncFootNote(data, v3Layout);
    result.title = data.title;

    checkCancelled(options?.signal);

    const updateExisting =
      options?.updateExisting ?? Boolean(getPref("updateExisting"));
    let mappedEntry = updateExisting
      ? getCraftMappedEntry(mappingKeyFor(item))
      : undefined;
    let docId = mappedEntry?.craftDocId;

    // extra 冗余恢复（映射丢失时）
    if (!docId && updateExisting && !mappedEntry?.craftTargetExplicit) {
      const extraDocId = readCraftDocIdFromExtra(item);
      if (extraDocId) {
        ztoolkit.log("Restore craftDocId from extra", item.key, extraDocId);
        docId = extraDocId;
      }
    }

    // 回收站文档仍可读，必须在内容未变的快捷返回之前确认状态。
    let recreateDeleted = false;
    if (docId && updateExisting) {
      const trash = await client.listDocuments({ location: "trash" });
      if (trash.items.some((document) => document.id === docId)) {
        if (approvedBody !== undefined)
          throw new Error("Craft destination unavailable; review again");
        recreateDeleted = true;
        docId = undefined;
        mappedEntry = undefined;
      }
    }

    // 确认不在回收站后，渲染正文未变则跳过远端写入。
    // 用内容指纹而非 itemModified：子笔记/批注修改不 bump 父条目时间，
    // 旧判定会永久漏推。要求分区标记与 craft 基准都就绪：老映射先走一次
    // 完整流程补基准/建分区，否则 changePoller 的 filter 会永远跳过该条。
    const incrementalSync =
      options?.incrementalSync ?? Boolean(getPref("incrementalSync"));
    const craftBaseHash = mappedEntry ? getCraftContentHash(mappedEntry) : "";
    const promptOnConflict =
      options?.promptOnConflict ?? Boolean(getPref("promptOnConflict"));
    let forceNewDoc = false;

    // 存在性校验：文档被删（回收站）则清映射走新建。
    // fetchMetadata 顺带取 lastModifiedAt，零额外请求即可检测 Craft 侧手工修改
    let remoteModified: string | undefined;
    let remoteReachable = false;
    if (docId && updateExisting) {
      try {
        const root = await client.fetchBlocks(docId, {
          maxDepth: 0,
          fetchMetadata: true,
        });
        remoteModified = extractLastModified(root);
        remoteReachable = true;
      } catch (e) {
        if (e instanceof CraftError && e.status === 404) {
          ztoolkit.log(
            "Mapped craft document missing, clearing mapping",
            item.key,
            docId,
          );
          if (approvedBody !== undefined)
            throw new Error("Craft destination unavailable; review again");
          recreateDeleted = true;
          docId = undefined;
          mappedEntry = undefined;
        }
        // 其余错误（网络/限流）保守沿用映射，避免误建重复文档
      }
    }

    if (
      incrementalSync &&
      docId &&
      remoteReachable &&
      mappedEntry?.lastSuccess &&
      mappedEntry.markerBlockId &&
      mappedEntry.craftOwnership &&
      getCraftBaseline(mappedEntry) &&
      craftBaseHash &&
      craftBaseHash === contentHash
    ) {
      ztoolkit.log("Content-hash craft sync: skip unchanged", item.key);
      result.success = true;
      result.unchanged = true;
      result.noteId = docId;
      result.noteUrl = getCraftNoteUrl(mappedEntry);
      recordSyncResult(mappingKeyFor(item), {
        success: true,
        title: data.title,
        craftDocId: docId,
        craftNoteUrl: getCraftNoteUrl(mappedEntry),
        itemModified,
        craftContentHash: craftBaseHash,
      });
      await writeCraftDocIdToExtra(item, docId);
      return result;
    }

    // ── 三方冲突判定：上次推送内容 / 本次渲染 / 远端现状 ──────────────────
    // 旧实现按 itemModified 与 lastModifiedAt 各自独立判断，双端同时改时会
    // 连弹两次并最终静默覆盖。现在统一成一次决策，并显式产出 "both"。
    // 分区就绪（markerBlockId 存在）时 marker 后的用户区手改是预期行为，
    // 不构成冲突；craft 基准缺失（老映射存 WPS 数字时间戳）时保守不触发。
    const craftBaseline = mappedEntry ? getCraftBaseline(mappedEntry) : "";
    let remoteChanged = false;
    if (
      docId &&
      mappedEntry?.lastSuccess &&
      craftBaseline &&
      remoteModified &&
      !mappedEntry.markerBlockId
    ) {
      const prev = Date.parse(craftBaseline);
      const curr = Date.parse(remoteModified);
      remoteChanged = !Number.isNaN(prev) && !Number.isNaN(curr) && curr > prev;
      if (remoteChanged) {
        ztoolkit.log(
          "Craft-side modification detected",
          item.key,
          craftBaseline,
          "->",
          remoteModified,
        );
      }
    }

    const verdict = classifySyncChange({
      baseHash: craftBaseHash,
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
            ? "craft"
            : undefined;

    if (
      conflictKind &&
      docId &&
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
        result.noteId = docId;
        result.noteUrl = getCraftNoteUrl(mappedEntry);
        // itemModified 对齐本次已处理的变更；远端基准只在确实检测到改动时
        // 推进到远端现状，其余情况保留旧基准，避免误把基准清空
        recordSyncResult(mappingKeyFor(item), {
          success: true,
          title: data.title,
          craftDocId: docId,
          craftNoteUrl: getCraftNoteUrl(mappedEntry),
          itemModified,
          ...(remoteChanged
            ? { craftNoteModified: String(remoteModified || "") }
            : craftBaseline
              ? { craftNoteModified: craftBaseline }
              : {}),
          ...(verdict.hasBaseline ? { craftContentHash: craftBaseHash } : {}),
        });
        return result;
      }
      if (resolution === "create-copy") {
        if (approvedBody !== undefined)
          throw new Error("Craft destination changed; review again");
        docId = undefined;
        mappedEntry = undefined;
        forceNewDoc = true;
      }
      // overwrite：继续走覆盖流程
    }

    checkCancelled(options?.signal);

    let wasCreated = false;
    if (!docId) {
      // 搜索兜底：按标题召回已存在文档（映射丢失/extra 缺失场景）。
      // forceNewDoc（冲突选了"新建副本"）时跳过——否则会按同标题召回原文档，
      // 把"新建副本"退化成"覆盖原文档"
      if (
        approvedBody === undefined &&
        updateExisting &&
        !mappedEntry?.craftTargetExplicit &&
        !forceNewDoc &&
        !recreateDeleted
      ) {
        try {
          const hits = await client.searchDocuments(data.title);
          const hit = (hits.items || []).find(
            (d) => d.id && (d.title || "").trim() === title.trim(),
          );
          if (hit) {
            // 归属校验：同名文献场景下该文档可能已映射给其他条目，
            // 接管会让两篇共写一个文档——宁可新建
            const owner = Object.entries(getAllMappings()).find(
              // 映射键带 libraryID 前缀，必须同样用作用域键比较，
              // 否则「已归属其他条目」永远判不中，同名文献会共写一个文档
              ([k, e]) => k !== mappingKeyFor(item) && e.craftDocId === hit.id,
            );
            if (owner) {
              ztoolkit.log(
                "Craft search fallback hit owned by another item, skip",
                hit.id,
                owner[0],
              );
            } else {
              docId = hit.id;
              ztoolkit.log("Craft search fallback hit", item.key, docId);
            }
          }
        } catch (e) {
          ztoolkit.log("Craft search fallback failed (non-fatal)", e);
        }
      }
    }

    if (!docId) {
      // 首写前最后复核：目标快照或审批在此刻失效则零写退出
      const recheck = async () => {
        await validateAtWrite?.();
        checkCancelled(options?.signal);
      };
      const targetFolder = await resolveArchiveFolderId(
        client,
        item,
        cfg,
        recheck,
      );
      await recheck();
      const created = await client.createDocuments([title], targetFolder);
      const doc = (created.items || [])[0];
      if (!doc?.id) {
        throw new CraftError(getString("err-craft-no-doc-id"), 0, "NO_DOC_ID");
      }
      docId = doc.id;
      checkCancelled(options?.signal);
      if (recreateDeleted) clearTargetMapping(mappingKeyFor(item), "craft");
      wasCreated = true;
      ztoolkit.log("Created craft document", item.key, docId, title);
      // 正文写入可能失败（如 Craft 拒绝解析 markdown）：先持久化 docId，
      // 下次同步复用该文档而不是再新建一个空标题文档（否则每次失败堆一个）
      recordSyncResult(mappingKeyFor(item), {
        success: false,
        title: data.title,
        craftDocId: docId,
        error: getString("err-craft-body-pending"),
        errorType: "mcp",
      });
      await writeCraftDocIdToExtra(item, docId);
    }

    // 写入。映射文档在回收站时可读不可写（存在性校验的 fetchBlocks 照常 200，
    // POST /blocks 才报 400 "Cannot modify document in trash"）：清映射并本次自动重建
    let newMarkerId = mappedEntry?.markerBlockId;
    // 覆盖既有文档的首写前最后复核（新建路径已在 createDocuments 前复核）
    // 创建空文档本身已是远端副作用；在正文首写前再次核验审批和目标。
    await validateAtWrite?.();
    checkCancelled(options?.signal);
    try {
      const replaced = await replaceDocumentContent(
        client,
        docId,
        markdown,
        mappedEntry?.markerBlockId,
        wasCreated,
        mappedEntry?.craftOwnership,
        async () => {
          await validateAtWrite?.();
          checkCancelled(options?.signal);
        },
      );
      newMarkerId = replaced.markerBlockId || newMarkerId;
    } catch (e) {
      if (
        e instanceof CraftError &&
        e.status === 400 &&
        /trash/i.test(e.message) &&
        approvedBody === undefined &&
        !wasCreated
      ) {
        ztoolkit.log("Craft document in trash, recreating", item.key, docId);
        // 只清 Craft 目标字段，保留 WPS 的 noteId / 基准
        clearTargetMapping(mappingKeyFor(item), "craft");
        await clearCraftDocIdFromExtra(item);
        const targetFolder = await resolveArchiveFolderId(client, item, cfg);
        const created = await client.createDocuments([title], targetFolder);
        const doc = (created.items || [])[0];
        if (!doc?.id) {
          throw new CraftError(
            getString("err-craft-no-doc-id"),
            0,
            "NO_DOC_ID",
          );
        }
        docId = doc.id;
        wasCreated = true;
        // 同新建分支：写入前先持久化，防写入失败时下次再堆一个文档
        recordSyncResult(mappingKeyFor(item), {
          success: false,
          title: data.title,
          craftDocId: docId,
          error: getString("err-craft-restored-pending"),
          errorType: "mcp",
        });
        await writeCraftDocIdToExtra(item, docId);
        const replaced = await replaceDocumentContent(
          client,
          docId,
          markdown,
          undefined,
          true,
        );
        newMarkerId = replaced.markerBlockId;
      } else {
        throw e;
      }
    }

    let craftEnvelope: ReauthoringEnvelope | undefined;
    const verified = await client.fetchBlocks(docId, {
      maxDepth: -1,
      fetchMetadata: true,
    });
    const verifiedBlocks = verified.content || [];
    let synchronized: typeof verifiedBlocks = [];
    const anchorIndex = verifiedBlocks.findIndex(
      (block) =>
        block.id === newMarkerId &&
        String(block.markdown || "").includes(PARTITION_PHRASE),
    );
    if (anchorIndex < 0) {
      throw new CraftError(
        "Craft 回读未找到同步锚点",
        0,
        "CRAFT_ANCHOR_REQUIRED",
      );
    }
    if (approvedBody !== undefined) {
      // Writer inserts top-level markdown blocks. Keep the verified geometry at
      // that same level; nested Craft content cannot be mapped to writer blocks.
      synchronized = verifiedBlocks.slice(0, anchorIndex);
      const expected = splitTopLevelBlocks(approvedBody);
      const ids = new Set(verifiedBlocks.map((block) => block.id));
      const anchors = verifiedBlocks.filter((block) =>
        block.markdown?.includes(PARTITION_PHRASE),
      );
      if (
        anchors.length !== 1 ||
        ids.size !== verifiedBlocks.length ||
        synchronized.length !== expected.length ||
        (review?.blocks && review.blocks.length !== synchronized.length) ||
        synchronized.some(
          (block, index) => !block.id || block.markdown !== expected[index],
        )
      ) {
        throw new CraftError(
          "Craft 写后回读与获批正文不一致，未更新同步基准。",
          0,
          "CRAFT_READBACK_MISMATCH",
        );
      }
      // 严格比较通过后，把真实有序块 ID 绑定为可再加工信封；
      // 信封不写入文档，只进映射基准，供后续再加工定位受管块。
      craftEnvelope =
        review?.binding && review?.blocks
          ? bindLayoutEnvelope({
              pkoId: review.binding.pkoId,
              composeDigest: review.binding.composeDigest,
              surface: "craft",
              profileId: review.binding.profileId,
              envelopeId: `env:${review.binding.pkoId}:craft:${docId}`,
              writerTag: "zws-craft-sync",
              writtenAt: Date.now(),
              blocks: [...review.blocks],
              synchronizedIds: synchronized.map((block) => block.id!),
              syncStart: 0,
              // 当前文档无独立信封块：锚点紧随受管区，绑定真实验证下标
              anchorIndex: anchorIndex,
            })
          : undefined;
    }
    if (craftEnvelope && review?.blocks && newMarkerId) {
      try {
        await recordVerifiedBaseline(craftEnvelope.pkoId, "craft", docId, {
          envelope: craftEnvelope,
          anchorId: newMarkerId,
          blocks: Object.fromEntries(
            synchronized.map((block, index) => {
              const mapped = review.blocks!.find(
                (layoutBlock) =>
                  craftEnvelope!.blockMap[layoutBlock.idempotencyKey] ===
                  block.id,
              );
              return [
                block.id!,
                {
                  text: block.markdown!,
                  pkoBlockId: mapped?.pkoBlockId,
                  sectionId: mapped?.sectionId,
                },
              ];
            }),
          ),
        });
      } catch (error) {
        // A remote success must not be replayed because local PKO persistence failed.
        ztoolkit.log(
          "Verified Craft baseline not persisted; candidate readback unavailable",
          error,
        );
      }
    }
    const craftOwnership = partitionFingerprint(
      verifiedBlocks.slice(0, anchorIndex),
    );
    const craftModified = extractLastModified(verified);
    // 写入后立读可能拿到 Craft 端尚未更新的旧时间：基准必须单调递增，
    // 读到早于旧基准的时间时保留旧基准，防止基准回退导致每次同步误报改动。
    // 旧基准非 ISO（WPS 数字时间戳）时 getCraftBaseline 返回空，比较不成立，天然不触发
    let effectiveModified = craftModified;
    const prevModified = mappedEntry ? getCraftBaseline(mappedEntry) : "";
    if (
      craftModified &&
      prevModified &&
      Date.parse(craftModified) < Date.parse(prevModified)
    ) {
      effectiveModified = prevModified;
    }
    const noteUrl = await client.webUrl(docId);

    recordSyncResult(mappingKeyFor(item), {
      success: true,
      title: data.title,
      craftDocId: docId,
      craftNoteUrl: noteUrl,
      itemModified,
      // 读取失败（空串）时不传，避免空值覆盖既有基准
      ...(effectiveModified ? { craftNoteModified: effectiveModified } : {}),
      craftContentHash: contentHash,
      craftOwnership,
      ...(craftEnvelope ? { craftEnvelope } : {}),
      ...(newMarkerId ? { markerBlockId: newMarkerId } : {}),
    });
    await writeCraftDocIdToExtra(item, docId);

    result.success = true;
    result.noteId = docId;
    result.noteUrl = noteUrl;
    result.noteModified = effectiveModified || undefined;
    result.craftEnvelope = craftEnvelope;
    if (wasCreated) {
      ztoolkit.log("Craft sync created", item.key, title);
    }
    return result;
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    result.error = msg;
    result.errorType = classifyCraftError(e);
    result.errorCode = e instanceof CraftError ? e.status || e.code : undefined;
    // 失败不传 itemModified/noteModified：保留既有增量基准
    recordSyncResult(mappingKeyFor(item), {
      success: false,
      title: result.title,
      error: msg,
      errorType: result.errorType,
      errorCode: result.errorCode,
    });
    ztoolkit.log("Craft sync failed", item.key, msg);
    return result;
  }
}
