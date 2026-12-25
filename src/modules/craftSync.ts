import { paperHeading, type prepareSyncPaper } from "./syncPaper";
import { replacePaperRegion, type RegionPart } from "./paperRegion";
import type { CraftLibraryConfig } from "./craftLibrary";
import { normalizeCraftMarkdownForWrite } from "../utils/craftMarkdown";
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

import type { SyncOptions, SyncResult, ConflictKind } from "./syncTypes";
import { getDefaultExtractOptions } from "../utils/extractOptions";
import { checkCancelled } from "../utils/cancellation";
import {
  extractItemData,
  getItemModifiedTime,
  hydrateAttachmentPaths,
} from "./zoteroItem";
import { buildNoteTitle } from "../utils/xmlBuilder";
import { readReadingTemplate } from "../utils/readingTemplate";
import { renderReadingBody } from "../utils/readingLayout";
import {
  splitTopLevelBlocks,
  normalizeBlockMd,
  isCraftPipeTable,
  isCraftFormulaReadback,
} from "../utils/blockDiff";
import { getCraftConfig, getPref } from "../utils/prefs";
import { flushMappingMirror } from "../utils/mappingStore";
import { getString } from "../utils/locale";
import { computeContentHash, classifySyncChange } from "../utils/contentHash";
import {
  getCraftClient,
  splitMarkdownForInsert,
  INSERT_CHUNK_BYTES,
  CraftError,
  extractLastModified,
  type CraftClient,
  type CraftBlock,
} from "./craftClient";
import {
  getCraftMappedEntry,
  getCraftBaseline,
  getCraftContentHash,
  getCraftNoteUrl,
  recordSyncResult,
  getTargetAttempt,
  checkpointMapping,
  mappingKeyFor,
} from "./syncMapping";

import {
  beginCraftWrite,
  endCraftWrite,
  getPendingCraftWrite,
  pendingWriteConflict,
  savePendingCraftWrite,
  type PendingCraftWrite,
} from "./sync/craftJournal";
import {
  verifyApprovedCraftBody,
  verifyCraftTables,
} from "./sync/craftReadback";
import {
  hasCraftTableHeaders,
  normalizeCraftTableMarkdown,
  partitionFingerprint,
  replaceDocumentContent,
  PARTITION_MARKER_MARKDOWN,
} from "./sync/craftPartition";

import { readCraftDocIdFromExtra } from "./sync/craftDestination";
import { PARTITION_PHRASE } from "../utils/partition";

export { computeContentHash };
export {
  discardPendingCraftWrite,
  getPendingCraftWrite,
} from "./sync/craftJournal";
export {
  clearCraftDocIdFromExtra,
  readCraftDocIdFromExtra,
  writeCraftDocIdToExtra,
} from "./sync/craftDestination";
export {
  partitionFingerprint,
  replaceDocumentContent,
} from "./sync/craftPartition";

function matchesPendingCraftBody(
  blocks: readonly CraftBlock[],
  pending: PendingCraftWrite,
  markdown: string,
): boolean {
  if (!pending.blockIds || blocks.length !== pending.blockIds.length)
    return false;
  const expected = splitTopLevelBlocks(markdown);
  if (expected.length !== blocks.length) return false;
  return blocks.every((block, index) => {
    if (block.id !== pending.blockIds?.[index]) return false;
    const expectedBlock = expected[index];
    if (isCraftPipeTable(expectedBlock))
      return (
        block.type === "table" &&
        normalizeCraftTableMarkdown(block.markdown || "") ===
          normalizeCraftTableMarkdown(expectedBlock)
      );
    return (
      normalizeBlockMd(block.markdown || "") === normalizeBlockMd(expectedBlock)
    );
  });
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
  rowDestination?: {
    id: string;
    url: string;
    fields?: CraftLibraryConfig["fields"];
  },
  fullText?: Awaited<ReturnType<typeof prepareSyncPaper>>,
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
  const key = mappingKeyFor(item);
  if (!beginCraftWrite(key)) {
    result.error = "此条目的 Craft 同步正在进行。";
    result.errorType = "other";
    return result;
  }
  try {
    const client = getCraftClient(cfg.link, cfg.token, options?.signal);
    const itemModified = getItemModifiedTime(item);
    const approvedBody = review && (await readReleasedBody(review, "craft"));
    const scope = computeContentHash(cfg.link.trim().replace(/\/+$/, ""));
    let pending = getPendingCraftWrite(key);
    if (
      pending &&
      (pending.scope !== scope ||
        !pending.docId ||
        (rowDestination && pending.docId !== rowDestination.id))
    ) {
      throw pendingWriteConflict();
    }
    const capability = await probeCraftBoundary(client);
    if (!options?.signal?.aborted) recordCraftCapability(capability);
    if (options?.signal?.aborted) {
      throw new CraftError("E011: Craft (aborted)", 0, "ABORTED");
    }
    if (!canWriteCraft(capability)) {
      const edgeDenied = capability.diagnostics.includes("cloudflare_1010");
      throw new CraftError(
        edgeDenied
          ? "Craft 接入层拒绝了请求（Cloudflare 1010）。"
          : `E011: Craft (${capability.state})`,
        0,
        edgeDenied ? "CRAFT_EDGE_DENIED" : "E011",
      );
    }

    const titleTemplate =
      options?.titleTemplate || String(getPref("titleTemplate") || "");
    const bodyTemplate =
      options?.bodyTemplate || String(getPref("bodyTemplate") || "");

    const template = readReadingTemplate("craft");
    const include = options?.include ?? getDefaultExtractOptions(template);
    const data = extractItemData(item, {
      ...include,
      excludeNoteIds: options?.excludeNoteIds,
    });
    // 附件路径须在渲染（含 hash）之前确认，否则失效路径会进入正文与指纹
    await hydrateAttachmentPaths(data);
    const title = buildNoteTitle(data, titleTemplate);
    // 正文与脚注分离：脚注含同步时间（每次渲染必变），指纹只算正文，
    // 否则幂等跳过永远不命中
    const { content: bodyMarkdown, native: v3Layout } = approvedBody
      ? { content: approvedBody, native: true }
      : renderReadingBody(
          data,
          "craft",
          bodyTemplate,
          undefined,
          undefined,
          Boolean(options?.bodyTemplate),
          template,
          rowDestination?.fields,
        );
    const paper = fullText?.paper;
    const paperMarkdown = paper
      ? [
          paperHeading("craft"),
          ...paper.parts.map((part) =>
            "markdown" in part ? part.markdown : "",
          ),
        ]
          .filter(Boolean)
          .join("\n\n")
      : "";
    const contentHash = computeContentHash(
      paper ? JSON.stringify([bodyMarkdown, paper.digest]) : bodyMarkdown,
    );
    result.partialWarning = fullText?.warning;
    if (paper) result.paper = { images: paper.images, missing: paper.missing };
    // The source fingerprint stays stable across transport-format corrections.
    const markdown =
      approvedBody ??
      normalizeCraftMarkdownForWrite(
        bodyMarkdown + buildSyncFootNote(data, v3Layout),
      );
    const pendingMarkdown = (content: string) =>
      approvedBody !== undefined
        ? content
        : normalizeCraftMarkdownForWrite(content);
    const expectedTables = splitTopLevelBlocks(
      [markdown, normalizeCraftMarkdownForWrite(paperMarkdown)]
        .filter(Boolean)
        .join("\n\n"),
    ).filter(isCraftPipeTable);
    result.title = data.title;

    checkCancelled(options?.signal);

    const updateExisting = rowDestination
      ? true
      : (options?.updateExisting ?? Boolean(getPref("updateExisting")));
    let mappedEntry = updateExisting
      ? getCraftMappedEntry(mappingKeyFor(item))
      : undefined;
    if (rowDestination && mappedEntry?.craftDocId !== rowDestination.id)
      mappedEntry = undefined;
    const resuming = Boolean(pending);
    const rowVerifiedOrdinaryResume =
      pending?.phase === "row-verified" &&
      approvedBody === undefined &&
      pending.docId &&
      !rowDestination
        ? pending
        : undefined;
    const rowVerifiedBodyChanged = Boolean(
      pending?.phase === "row-verified" &&
      rowDestination &&
      (pending.bodyHash !== contentHash ||
        pending.approved !== (approvedBody !== undefined) ||
        (pending.expectedMarkdown !== undefined &&
          pendingMarkdown(pending.expectedMarkdown) !==
            pending.expectedMarkdown)),
    );
    const recoverOrdinaryUpdate = Boolean(
      pending?.phase === "updating" &&
      !pending.approved &&
      approvedBody === undefined &&
      !paper &&
      pending.docId === mappedEntry?.craftDocId &&
      mappedEntry?.markerBlockId &&
      (!pending.anchorId || pending.anchorId === mappedEntry.markerBlockId),
    );
    if (
      pending &&
      !rowVerifiedBodyChanged &&
      !rowVerifiedOrdinaryResume &&
      !recoverOrdinaryUpdate &&
      (pending.bodyHash !== contentHash ||
        pending.approved !== (approvedBody !== undefined))
    ) {
      throw pendingWriteConflict();
    }
    let docId = rowDestination?.id ?? pending?.docId ?? mappedEntry?.craftDocId;

    // extra 冗余恢复（映射丢失时）
    if (!docId && updateExisting && !mappedEntry?.craftTargetExplicit) {
      const extraDocId = readCraftDocIdFromExtra(item);
      if (extraDocId) {
        ztoolkit.log("Restore craftDocId from extra", item.key, extraDocId);
        docId = extraDocId;
      }
    }

    // 回收站内的文档仍可读；保留关联，由用户决定是否恢复或另选目标。
    if (docId && (updateExisting || resuming)) {
      const trash = await client.listDocuments({ location: "trash" });
      if (trash.items.some((document) => document.id === docId)) {
        throw new CraftError(
          "已关联的 Craft 文档在回收站。请恢复文档或重新关联。",
          0,
          "CRAFT_DESTINATION_UNAVAILABLE",
        );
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

    // 存在性校验失败时保留关联。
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
          throw new CraftError(
            "当前 Craft 连接找不到已关联的文档。原关联已保留，请检查连接或重新关联。",
            404,
            "CRAFT_DESTINATION_UNAVAILABLE",
          );
        }
        throw e;
      }
    }

    if (
      !resuming &&
      !result.partialWarning &&
      incrementalSync &&
      docId &&
      remoteReachable &&
      mappedEntry &&
      getTargetAttempt(mappedEntry, "craft")?.success &&
      mappedEntry.markerBlockId &&
      mappedEntry.craftOwnership &&
      getCraftBaseline(mappedEntry) &&
      craftBaseHash &&
      craftBaseHash === contentHash &&
      (!expectedTables.length ||
        (await hasCraftTableHeaders(
          client,
          docId,
          mappedEntry.markerBlockId,
          expectedTables,
        )))
    ) {
      ztoolkit.log("Content-hash craft sync: skip unchanged", item.key);
      result.success = true;
      result.unchanged = true;
      result.noteId = docId;
      result.noteUrl = getCraftNoteUrl(mappedEntry);
      recordSyncResult(mappingKeyFor(item), {
        target: "craft",
        success: true,
        title: data.title,
        craftDocId: docId,
        craftNoteUrl: getCraftNoteUrl(mappedEntry),
        itemModified,
        craftContentHash: craftBaseHash,
        paperSource: fullText?.selection,
        paperMedia: fullText?.paper?.availableImages,
      });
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
      mappedEntry &&
      getTargetAttempt(mappedEntry, "craft")?.success &&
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
          getTargetAttempt(mappedEntry, "craft")?.itemModified &&
          getTargetAttempt(mappedEntry, "craft")?.itemModified !== itemModified,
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
      !resuming &&
      !rowDestination &&
      conflictKind &&
      docId &&
      mappedEntry &&
      getTargetAttempt(mappedEntry, "craft")?.success &&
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
        return result;
      }
      if (resolution === "create-copy") {
        if (approvedBody !== undefined)
          throw new Error("Craft destination changed; review again");
        docId = undefined;
        mappedEntry = undefined;
      }
      // overwrite：继续走覆盖流程
    }

    checkCancelled(options?.signal);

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
      pending = {
        scope,
        bodyHash: contentHash,
        phase: "creating",
        ...(paper ? { paperKey: paper.key } : {}),
        approved: approvedBody !== undefined,
      };
      savePendingCraftWrite(key, pending);
      let doc;
      try {
        const created = await client.createDocuments([title], targetFolder);
        doc = created.items?.[0];
      } catch (error) {
        if (
          error instanceof CraftError &&
          [400, 401, 403, 404, 422, 429].includes(error.status ?? 0)
        ) {
          savePendingCraftWrite(key);
        }
        throw error;
      }
      if (!doc?.id) {
        throw new CraftError(getString("err-craft-no-doc-id"), 0, "NO_DOC_ID");
      }
      docId = doc.id;
      pending = {
        ...pending,
        phase: "empty",
        docId,
        noteUrl: doc.clickableLink,
      };
      savePendingCraftWrite(key, pending);
      // 审批复核仍读取同步前的映射，待处理文档 ID 只保存到进度记录。
    }

    const beforeWrite = async () => {
      await validateAtWrite?.();
      checkCancelled(options?.signal);
    };
    await beforeWrite();
    let newMarkerId = mappedEntry?.markerBlockId;
    let expectedOwnership: string | undefined;
    if (paper || pending?.phase === "paper") {
      if (!paper || (pending && !["empty", "paper"].includes(pending.phase)))
        throw pendingWriteConflict();
      const read = async () =>
        (await client.fetchCompleteBlocks(docId!)).content || [];
      const initial = await read();
      const isMarker = (block: CraftBlock) =>
        !!block.markdown?.includes(PARTITION_PHRASE);
      const anchors = initial.filter(isMarker);
      if (anchors.length > 1) throw pendingWriteConflict();
      let marker = anchors[0];
      if (!marker || pending?.markerInitial) {
        if (
          mappedEntry?.markerBlockId ||
          (!rowDestination &&
            pending?.phase !== "empty" &&
            !pending?.markerInitial)
        )
          throw pendingWriteConflict();
        if (!pending?.markerInitial) {
          if (!rowDestination && initial.length) throw pendingWriteConflict();
          pending = {
            ...pending,
            scope,
            bodyHash: contentHash,
            approved: false,
            docId,
            phase: "paper",
            paperKey: paper.key,
            rowTarget: !!rowDestination,
            markerInitial: partitionFingerprint(initial),
          };
          savePendingCraftWrite(key, pending);
        }
        if (!marker) {
          if (partitionFingerprint(initial) !== pending.markerInitial)
            throw pendingWriteConflict();
          await beforeWrite();
          await client.insertBlocks(
            docId,
            PARTITION_MARKER_MARKDOWN.replace(/^---\n\n/, ""),
            initial.length
              ? { position: "before", siblingId: initial[0].id }
              : { position: "end", pageId: docId },
          );
        }
        const current = await read();
        marker = current[0];
        if (
          !marker ||
          !isMarker(marker) ||
          current.slice(1).some(isMarker) ||
          partitionFingerprint(current.slice(1)) !== pending.markerInitial
        )
          throw pendingWriteConflict();
        pending = { ...pending, markerInitial: undefined, anchorId: marker.id };
        savePendingCraftWrite(key, pending);
      }
      if (
        (mappedEntry?.markerBlockId &&
          marker.id !== mappedEntry.markerBlockId) ||
        (pending?.anchorId && marker.id !== pending.anchorId) ||
        (!mappedEntry?.markerBlockId && pending?.anchorId !== marker.id)
      )
        throw pendingWriteConflict();

      const parts: RegionPart[] = [];
      let text = [
        pending?.expectedMarkdown ?? markdown,
        paperHeading("craft"),
      ].join("\n\n");
      const flush = () => {
        parts.push(
          ...splitMarkdownForInsert(
            normalizeCraftMarkdownForWrite(text),
            INSERT_CHUNK_BYTES,
          )
            .filter((chunk) => chunk.trim())
            .map((chunk) => ({ text: chunk })),
        );
        text = "";
      };
      for (const part of paper.parts) {
        if ("markdown" in part) text += "\n\n" + part.markdown;
        else {
          flush();
          parts.push(part);
        }
      }
      flush();
      const current = await replacePaperRegion(
        {
          read,
          isMarker,
          fingerprint: (block) => partitionFingerprint([block]),
          matchesText: (text, blocks) => {
            const expected = splitTopLevelBlocks(text);
            return (
              expected.length === blocks.length &&
              blocks.every((block, index) => {
                const target = expected[index];
                const actual = block.markdown || "";
                return isCraftPipeTable(target)
                  ? block.type === "table" &&
                      normalizeCraftTableMarkdown(actual) ===
                        normalizeCraftTableMarkdown(target)
                  : normalizeBlockMd(actual) === normalizeBlockMd(target) ||
                      isCraftFormulaReadback(target, actual);
              })
            );
          },
          isImage: (block) => block.type === "image",
          insertText: (text, siblingId) =>
            client.insertBlocks(docId!, text, {
              position: "before",
              siblingId,
            }),
          insertImage: async (image, siblingId) =>
            (
              await client.uploadImage(
                "paper-figure." + image.extension,
                docId!,
                Uint8Array.from(image.bytes).buffer,
                siblingId,
              )
            ).blockId,
          remove: (ids) => client.deleteBlocks(ids),
        },
        parts,
        marker.id,
        pending?.paperRegion,
        (progress) => {
          pending = {
            ...pending,
            scope,
            bodyHash: contentHash,
            docId,
            approved: false,
            phase: "paper",
            paperKey: paper.key,
            rowTarget: !!rowDestination,
            anchorId: marker.id,
            paperRegion: progress,
            expectedMarkdown: pending?.expectedMarkdown ?? markdown,
          };
          savePendingCraftWrite(key, pending);
        },
        beforeWrite,
        async (old) => {
          if (mappedEntry?.markerBlockId) {
            if (
              mappedEntry.craftOwnership !== partitionFingerprint(old) &&
              !(await options?.confirmCraftOverwrite?.(data.title))
            )
              throw pendingWriteConflict();
          } else if (old.length) throw pendingWriteConflict();
        },
      );
      newMarkerId = marker.id;
      expectedOwnership = partitionFingerprint(current);
    } else {
      if (rowVerifiedOrdinaryResume) {
        const checked = (await client.fetchCompleteBlocks(docId)).content!;
        const markerIndex = checked.findIndex(
          (block) => block.id === rowVerifiedOrdinaryResume.blockIds?.[0],
        );
        if (
          markerIndex < 0 ||
          checked.filter((block) => block.markdown?.includes(PARTITION_PHRASE))
            .length !== 1 ||
          partitionFingerprint(checked.slice(0, markerIndex)) !==
            rowVerifiedOrdinaryResume.ownership ||
          partitionFingerprint(checked.slice(markerIndex + 1)) !==
            rowVerifiedOrdinaryResume.preservedOwnership
        )
          throw pendingWriteConflict();
        newMarkerId = checked[markerIndex].id;
        expectedOwnership = rowVerifiedOrdinaryResume.ownership;
      }
      if (
        rowDestination &&
        (!mappedEntry?.markerBlockId || pending?.phase.startsWith("row-"))
      ) {
        let initial = (await client.fetchCompleteBlocks(docId)).content!;
        if (!pending) {
          if (
            initial.some((block) => block.markdown?.includes(PARTITION_PHRASE))
          )
            throw pendingWriteConflict();
          pending = {
            scope,
            bodyHash: contentHash,
            phase: "row-marker",
            approved: approvedBody !== undefined,
            docId,
            noteUrl: rowDestination.url,
            preservedOwnership: partitionFingerprint(initial),
            anchorId: initial[0]?.id,
            expectedMarkdown: markdown,
          };
          savePendingCraftWrite(key, pending);
        }
        if (pending.phase === "row-marker") {
          if (partitionFingerprint(initial) === pending.preservedOwnership) {
            await beforeWrite();
            await client.insertBlocks(
              docId,
              PARTITION_MARKER_MARKDOWN.replace(/^---\n\n/, ""),
              {
                position: pending.anchorId ? "before" : "end",
                ...(pending.anchorId
                  ? { siblingId: pending.anchorId }
                  : { pageId: docId }),
              },
            );
            initial = (await client.fetchCompleteBlocks(docId)).content!;
          }
          if (
            !initial[0]?.markdown?.includes(PARTITION_PHRASE) ||
            initial
              .slice(1)
              .some((block) => block.markdown?.includes(PARTITION_PHRASE)) ||
            partitionFingerprint(initial.slice(1)) !==
              pending.preservedOwnership
          )
            throw pendingWriteConflict();
          newMarkerId = initial[0].id;
          pending = { ...pending, phase: "row-body", anchorId: newMarkerId };
          savePendingCraftWrite(key, pending);
          expectedOwnership = partitionFingerprint([]);
        } else if (pending.phase === "row-verified") {
          const markerIndex = initial.findIndex(
            (block) => block.id === pending?.blockIds?.[0],
          );
          if (
            markerIndex < 0 ||
            initial.filter((block) =>
              block.markdown?.includes(PARTITION_PHRASE),
            ).length !== 1 ||
            !initial[markerIndex].markdown?.includes(PARTITION_PHRASE) ||
            partitionFingerprint(initial.slice(0, markerIndex)) !==
              pending.ownership ||
            partitionFingerprint(initial.slice(markerIndex + 1)) !==
              pending.preservedOwnership
          )
            throw pendingWriteConflict();
          newMarkerId = initial[markerIndex].id;
          expectedOwnership = pending.ownership;
          if (rowVerifiedBodyChanged) {
            pending = {
              ...pending,
              bodyHash: contentHash,
              approved: approvedBody !== undefined,
              phase: "row-body",
              ...(pending.expectedMarkdown !== undefined
                ? { expectedMarkdown: markdown }
                : {}),
            };
            savePendingCraftWrite(key, pending);
          }
        } else if (
          pending.phase === "row-body" &&
          pending.expectedMarkdown !== undefined
        ) {
          newMarkerId = pending.anchorId;
          expectedOwnership = pending.ownership ?? partitionFingerprint([]);
        } else {
          throw pendingWriteConflict();
        }
        if (pending.phase === "row-body") {
          // row-body 标记的是可能已经发出正文写入的非幂等阶段。恢复时先只读
          // 对照，只有明确仍为空才允许继续；已有内容但不是目标正文则视为歧义，
          // 禁止盲重试，避免重复或覆盖远端写入。
          const current = (await client.fetchCompleteBlocks(docId)).content!;
          const currentMarkerIndex = current.findIndex(
            (block) => block.id === newMarkerId,
          );
          if (
            currentMarkerIndex < 0 ||
            current.filter((block) =>
              block.markdown?.includes(PARTITION_PHRASE),
            ).length !== 1 ||
            partitionFingerprint(current.slice(currentMarkerIndex + 1)) !==
              pending.preservedOwnership
          )
            throw pendingWriteConflict();
          const managed = current.slice(0, currentMarkerIndex);
          const bodyToVerify = pendingMarkdown(
            pending.expectedMarkdown ?? markdown,
          );
          const desired = splitTopLevelBlocks(bodyToVerify);
          const sameBody =
            managed.length === desired.length &&
            managed.every(
              (block, index) =>
                normalizeBlockMd(block.markdown || "") ===
                  normalizeBlockMd(desired[index]) ||
                (!block.content?.length &&
                  isCraftFormulaReadback(desired[index], block.markdown || "")),
            );
          if (sameBody) {
            expectedOwnership = partitionFingerprint(managed);
            newMarkerId = current[currentMarkerIndex].id;
          } else if (
            managed.length &&
            partitionFingerprint(managed) !== pending.ownership
          ) {
            throw pendingWriteConflict();
          } else {
            const replacement = await replaceDocumentContent(
              client,
              docId,
              bodyToVerify,
              newMarkerId,
              false,
              expectedOwnership,
              beforeWrite,
              approvedBody === undefined && Boolean(pending.ownership),
            );
            newMarkerId = replacement.markerBlockId;
            expectedOwnership = replacement.ownership;
          }
          const verified = (await client.fetchCompleteBlocks(docId)).content!;
          const markerIndex = verified.findIndex(
            (block) => block.id === newMarkerId,
          );
          if (
            markerIndex < 0 ||
            verified.filter((block) =>
              block.markdown?.includes(PARTITION_PHRASE),
            ).length !== 1 ||
            partitionFingerprint(verified.slice(0, markerIndex)) !==
              expectedOwnership ||
            partitionFingerprint(verified.slice(markerIndex + 1)) !==
              pending.preservedOwnership
          )
            throw pendingWriteConflict();
          pending = {
            ...pending,
            phase: "row-verified",
            ownership: expectedOwnership,
            blockIds: [newMarkerId!],
          };
          savePendingCraftWrite(key, pending);
        }
      } else if (pending?.phase === "updating") {
        const initial = (await client.fetchCompleteBlocks(docId)).content!;
        const anchors = initial.filter((block) =>
          block.markdown?.includes(PARTITION_PHRASE),
        );
        const anchor = anchors[0];
        if (
          anchors.length !== 1 ||
          anchor.id !== (pending.anchorId ?? mappedEntry?.markerBlockId)
        )
          throw pendingWriteConflict();
        const managed = initial.slice(0, initial.indexOf(anchor));
        const actual = partitionFingerprint(managed);
        newMarkerId = anchor.id;
        const expected = splitTopLevelBlocks(
          pendingMarkdown(pending.expectedMarkdown ?? markdown),
        );
        const complete =
          managed.length === expected.length &&
          managed.every((block, index) => {
            const desired = expected[index];
            const observed = block.markdown || "";
            if (isCraftPipeTable(desired))
              return (
                block.type === "table" &&
                normalizeCraftTableMarkdown(observed) ===
                  normalizeCraftTableMarkdown(desired)
              );
            return (
              !block.content?.length &&
              (normalizeBlockMd(observed) === normalizeBlockMd(desired) ||
                isCraftFormulaReadback(desired, observed))
            );
          });
        const bodyChanged = pending.bodyHash !== contentHash;
        const completed = actual === pending.ownership || complete;
        if (completed && !bodyChanged) {
          expectedOwnership = actual;
        } else {
          const verified =
            completed ||
            actual ===
              (pending.originalOwnership ?? mappedEntry?.craftOwnership);
          if (
            !verified &&
            !(
              recoverOrdinaryUpdate &&
              (await options?.confirmCraftRecovery?.(data.title))
            )
          )
            throw pendingWriteConflict();
          const replacement = bodyChanged
            ? markdown
            : pendingMarkdown(pending.expectedMarkdown ?? markdown);
          const resumed = await replaceDocumentContent(
            client,
            docId,
            replacement,
            anchor.id,
            false,
            actual,
            async () => {
              await beforeWrite();
              pending = {
                ...pending!,
                anchorId: anchor.id,
                bodyHash: contentHash,
                expectedMarkdown: replacement,
                originalOwnership: actual,
                ownership: undefined,
              };
              savePendingCraftWrite(key, pending);
            },
            !verified,
          );
          expectedOwnership = resumed.ownership;
        }
        pending = {
          ...pending,
          anchorId: newMarkerId,
          ownership: expectedOwnership,
        };
        savePendingCraftWrite(key, pending);
      } else if (pending) {
        const initial = (await client.fetchCompleteBlocks(docId)).content!;
        const markers = initial.filter((block) =>
          block.markdown?.includes(PARTITION_PHRASE),
        );
        const bodyDigest = (blocks: CraftBlock[]) =>
          computeContentHash(
            normalizeBlockMd(
              blocks.map((block) => block.markdown || "").join("\n\n"),
            ),
          );
        if (rowVerifiedOrdinaryResume) {
          const markerIndex = initial.findIndex(
            (block) => block.id === rowVerifiedOrdinaryResume.blockIds?.[0],
          );
          const managed = markerIndex < 0 ? [] : initial.slice(0, markerIndex);
          const marker = markerIndex < 0 ? undefined : initial[markerIndex];
          if (
            markerIndex < 0 ||
            initial.filter((block) =>
              block.markdown?.includes(PARTITION_PHRASE),
            ).length !== 1 ||
            normalizeBlockMd(marker?.markdown || "") !==
              normalizeBlockMd(
                PARTITION_MARKER_MARKDOWN.replace(/^---\n\n/, ""),
              ) ||
            partitionFingerprint(managed) !== pending.ownership ||
            partitionFingerprint(initial.slice(markerIndex + 1)) !==
              pending.preservedOwnership
          ) {
            throw pendingWriteConflict();
          }
          newMarkerId = marker!.id;
          expectedOwnership = pending.ownership;
        } else if (pending.phase === "empty") {
          if (initial.length) throw pendingWriteConflict();
          await beforeWrite();
          pending = {
            ...pending,
            phase: "body",
            writeHash: computeContentHash(normalizeBlockMd(markdown)),
          };
          savePendingCraftWrite(key, pending);
          const inserted = await client.insertBlocks(docId, markdown, {
            position: "end",
            pageId: docId,
          });
          if (
            !inserted.items.length ||
            inserted.items.some((block) => !block.id)
          )
            throw pendingWriteConflict();
          pending = {
            ...pending,
            blockIds: inserted.items.map((block) => block.id),
            ownership: partitionFingerprint(inserted.items),
          };
          savePendingCraftWrite(key, pending);
        } else {
          const region =
            markers.length === 1
              ? initial.slice(0, initial.indexOf(markers[0]))
              : initial;
          const sameBody = pending.blockIds
            ? pending.ownership ===
                partitionFingerprint(
                  region.slice(0, pending.blockIds.length),
                ) ||
              matchesPendingCraftBody(
                region.slice(0, pending.blockIds.length),
                pending,
                markdown,
              )
            : region.length > 0 &&
              region.every((block) => !block.content?.length) &&
              bodyDigest(region) === pending.writeHash;
          if (
            !sameBody ||
            (pending.phase === "body" &&
              (markers.length ||
                (pending.blockIds &&
                  initial.length !== pending.blockIds.length)))
          ) {
            throw pendingWriteConflict();
          }
          if (pending.phase === "marker") {
            if (markers.length !== 1 || !pending.blockIds)
              throw pendingWriteConflict();
            const trailing = region.slice(pending.blockIds.length);
            if (trailing.length) {
              throw pendingWriteConflict();
            }
            newMarkerId = markers[0].id;
          } else if (!pending.blockIds) {
            pending = {
              ...pending,
              blockIds: initial.map((block) => block.id),
              ownership: partitionFingerprint(initial),
            };
          }
        }
        if (pending.phase === "body") {
          await beforeWrite();
          const current = (await client.fetchCompleteBlocks(docId)).content!;
          if (
            (partitionFingerprint(current) !== pending.ownership &&
              !matchesPendingCraftBody(current, pending, markdown)) ||
            current.some((block) => block.markdown?.includes(PARTITION_PHRASE))
          ) {
            throw pendingWriteConflict();
          }
          pending = { ...pending, ownership: partitionFingerprint(current) };
          pending = { ...pending, phase: "marker" };
          savePendingCraftWrite(key, pending);
          const marker = await client.insertBlocks(
            docId,
            `**✍️ ${PARTITION_PHRASE}**（Zotero 同步不会覆盖此区域）`,
            { position: "end", pageId: docId },
          );
          newMarkerId = marker.items.find((block) =>
            block.markdown?.includes(PARTITION_PHRASE),
          )?.id;
        }
      } else {
        const replaced = await replaceDocumentContent(
          client,
          docId,
          markdown,
          mappedEntry?.markerBlockId,
          false,
          mappedEntry?.craftOwnership,
          async (verifiedOwnership) => {
            await beforeWrite();
            pending = {
              scope,
              bodyHash: contentHash,
              phase: "updating",
              docId,
              anchorId: mappedEntry?.markerBlockId,
              originalOwnership: verifiedOwnership,
              ...(rowDestination ? { rowTarget: true } : {}),
              expectedMarkdown: markdown,
              approved: approvedBody !== undefined,
            };
            savePendingCraftWrite(key, pending);
          },
          false,
          approvedBody === undefined &&
            mappedEntry &&
            options?.confirmCraftOverwrite
            ? () => options.confirmCraftOverwrite!(data.title)
            : undefined,
        );
        newMarkerId = replaced.markerBlockId || newMarkerId;
        expectedOwnership = replaced.ownership;
        const updating = getPendingCraftWrite(key);
        if (updating?.phase === "updating") {
          pending = {
            ...updating,
            anchorId: newMarkerId,
            ownership: expectedOwnership,
          };
          savePendingCraftWrite(key, pending);
        }
      }
    }

    let craftEnvelope: ReauthoringEnvelope | undefined;
    let verified = await client.fetchCompleteBlocks(docId, true);
    const verifiedBlocks = verified.content || [];
    let synchronized: typeof verifiedBlocks = [];
    const anchorIndex = verifiedBlocks.findIndex(
      (block) =>
        block.id === newMarkerId &&
        String(block.markdown || "").includes(PARTITION_PHRASE),
    );
    if (
      anchorIndex < 0 ||
      verifiedBlocks.filter((block) =>
        block.markdown?.includes(PARTITION_PHRASE),
      ).length !== 1
    ) {
      throw new CraftError(
        "Craft 回读未找到同步锚点",
        0,
        "CRAFT_ANCHOR_REQUIRED",
      );
    }
    if (pending?.phase === "marker" && pending.blockIds) {
      const region = verifiedBlocks.slice(0, anchorIndex);
      const trailing = region.slice(pending.blockIds.length);
      if (
        (partitionFingerprint(region.slice(0, pending.blockIds.length)) !==
          pending.ownership &&
          !matchesPendingCraftBody(
            region.slice(0, pending.blockIds.length),
            pending,
            markdown,
          )) ||
        trailing.length
      ) {
        throw new CraftError(
          "Craft 写后回读与已写正文不一致，未更新同步基准。",
          0,
          "CRAFT_READBACK_MISMATCH",
        );
      }
      expectedOwnership = partitionFingerprint(region);
    }
    if (
      expectedOwnership &&
      partitionFingerprint(verifiedBlocks.slice(0, anchorIndex)) !==
        expectedOwnership
    ) {
      throw new CraftError(
        "Craft 受管区在写入后发生变化。",
        0,
        "CRAFT_OWNERSHIP_CONFLICT",
      );
    }
    if (rowVerifiedOrdinaryResume) {
      synchronized = verifiedBlocks.slice(0, anchorIndex);
    } else if (approvedBody !== undefined) {
      synchronized = verifyApprovedCraftBody(
        verifiedBlocks,
        anchorIndex,
        approvedBody,
        review?.blocks?.length,
      );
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
    if (expectedTables.length && !rowVerifiedOrdinaryResume) {
      verified = await verifyCraftTables(
        client,
        verified,
        anchorIndex,
        expectedTables,
        beforeWrite,
      );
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
    const noteUrl =
      rowDestination?.url ||
      verified.metadata?.clickableLink ||
      pending?.noteUrl ||
      (mappedEntry && mappedEntry.craftDocId === docId
        ? getCraftNoteUrl(mappedEntry)
        : "");

    recordSyncResult(mappingKeyFor(item), {
      target: "craft",
      success: true,
      title: data.title,
      craftDocId: docId,
      craftNoteUrl: noteUrl,
      itemModified,
      // 读取失败（空串）时不传，避免空值覆盖既有基准
      ...(effectiveModified ? { craftNoteModified: effectiveModified } : {}),
      craftContentHash: rowVerifiedOrdinaryResume?.bodyHash ?? contentHash,
      craftOwnership,
      paperSource: fullText?.selection,
      paperMedia: fullText?.paper?.availableImages,
      ...(craftEnvelope ? { craftEnvelope } : {}),
      ...(newMarkerId ? { markerBlockId: newMarkerId } : {}),
    });

    result.success = true;
    result.noteId = docId;
    result.noteUrl = noteUrl;
    result.noteModified = effectiveModified || undefined;
    result.craftEnvelope = craftEnvelope;
    if (pending) {
      await flushMappingMirror();
      checkpointMapping();
      savePendingCraftWrite(key);
    }
    return result;
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    result.error = msg;
    result.errorType = classifyCraftError(e);
    result.errorCode = e instanceof CraftError ? e.status || e.code : undefined;
    result.outcome = getPendingCraftWrite(key) ? "unknown" : "failed";
    // 失败不传 itemModified/noteModified：保留既有增量基准
    recordSyncResult(mappingKeyFor(item), {
      target: "craft",
      success: false,
      outcome: result.outcome,
      title: result.title,
      error: msg,
      errorType: result.errorType,
      errorCode: result.errorCode,
    });
    result.success = false;
    ztoolkit.log("Craft sync failed", item.key, msg);
    return result;
  } finally {
    endCraftWrite(key);
  }
}
