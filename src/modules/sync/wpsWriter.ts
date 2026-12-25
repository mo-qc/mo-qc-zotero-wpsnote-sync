import { renderReadingBody } from "../../utils/readingLayout";
import { readReadingTemplate } from "../../utils/readingTemplate";
import {
  buildNoteTitle,
  type ZoteroNote,
  type ZoteroNoteImage,
} from "../../utils/xmlBuilder";
import { getPref } from "../../utils/prefs";
import { getString } from "../../utils/locale";
import { PARTITION_PHRASE } from "../../utils/partition";
import {
  computeContentHash,
  classifySyncChange,
} from "../../utils/contentHash";
import { getDefaultExtractOptions } from "../../utils/extractOptions";
import { checkCancelled } from "../../utils/cancellation";
import {
  extractItemData,
  getAttachmentDataUrlAsync,
  getItemModifiedTime,
  hydrateAttachmentPaths,
} from "../zoteroItem";
import {
  formatPaperText,
  paperHeading,
  type PaperImage,
  type prepareSyncPaper,
  wpsImageSource,
} from "../syncPaper";
import {
  replacePaperRegion,
  splitWpsRegionText,
  wpsReadableShape,
  wpsRegionBlocks,
  xmlBlockFingerprint,
  type RegionPart,
} from "../paperRegion";
import {
  checkpointMapping,
  getAllMappings,
  getMappedEntry,
  getTargetAttempt,
  getWpsContentHash,
  mappingKeyFor,
  recordSyncResult,
  setWpsPendingWrite,
} from "../syncMapping";
import type { ConflictKind, SyncOptions, SyncResult } from "../syncTypes";
import { McpError, type WpsMcpClient } from "../wpsMcpClient";
import {
  classifyError,
  getClient,
  getVisibleNoteIds,
  invalidateVisibleWpsNotes,
  isMappingInvalidError,
  readNoteIdFromExtra,
  writeNoteIdToExtra,
} from "./wpsDestination";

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

type ResolvedNoteImage = { src: string; alt: string };

async function resolveNoteImages(notes: ZoteroNote[], libraryID: number) {
  const images = collectSyncImages(notes);
  const resolved = await Promise.all(
    images.map(async (image) => {
      try {
        const src = await resolveImageSrc(image, libraryID);
        return src ? { src, alt: image.alt || "Image" } : undefined;
      } catch {
        return undefined;
      }
    }),
  );
  const available = resolved.filter(
    (image): image is ResolvedNoteImage => !!image,
  );
  return { available, missing: resolved.length - available.length };
}

async function syncNoteImages(
  client: WpsMcpClient,
  noteId: string,
  anchorId: string,
  notes: ZoteroNote[],
  libraryID: number,
  position: "before" | "after",
): Promise<number> {
  const { available: resolvedImages, missing } = await resolveNoteImages(
    notes,
    libraryID,
  );
  if (!resolvedImages.length) return missing;
  let failed = missing;

  try {
    // 先插入一个标题块，作为图片分组的锚点
    const headingRes = await client.editBlock(noteId, "insert", {
      anchor_id: anchorId,
      position,
      content: "<h2>图片</h2>",
    });
    const headingId = headingRes.last_block_id || headingRes.block_id;
    if (position === "after" && (!headingId || headingId === anchorId))
      return missing + resolvedImages.length;
    const anchor = position === "before" ? anchorId : String(headingId);
    // An unacknowledged heading must never send images to the user side of the marker.
    for (const image of position === "before"
      ? resolvedImages
      : [...resolvedImages].reverse()) {
      try {
        await client.insertImage(
          noteId,
          anchor,
          image.src,
          image.alt,
          position,
        );
      } catch (error) {
        failed++;
        ztoolkit.log(
          "Sync single note image failed",
          error instanceof Error ? error.name : typeof error,
        );
      }
    }
  } catch (e: any) {
    // 分组锚点插入失败等整体故障：至少有图片没推上去，按部分失败处理
    failed = Math.max(failed, 1);
    ztoolkit.log("Sync note images failed", e?.message || String(e));
  }
  return failed;
}

/** WPS 目标执行路径（单目标与双目标共用） */
export async function syncItemWps(
  item: Zotero.Item,
  options?: SyncOptions,
  approvedBody?: string,
  validateAtWrite?: () => Promise<void>,
  approvedTargetId?: string,
  fullText?: Awaited<ReturnType<typeof prepareSyncPaper>>,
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

    const template = readReadingTemplate("wps");
    const include = options?.include ?? getDefaultExtractOptions(template);
    const data = extractItemData(item, {
      ...include,
      excludeNoteIds: options?.excludeNoteIds,
    });
    // 附件路径须在渲染（含 hash）之前确认，否则失效路径会进入正文与指纹
    await hydrateAttachmentPaths(data);
    const title = buildNoteTitle(data, titleTemplate);
    const xml =
      approvedBody ??
      renderReadingBody(
        data,
        "wps",
        bodyTemplate,
        undefined,
        undefined,
        Boolean(options?.bodyTemplate),
        template,
      ).content;
    // 内容级基准：子笔记/批注修改不会 bump 父条目 dateModified，只有渲染正文
    // 的指纹才能真正判断"本次有没有需要推送的变化"。
    const paper = fullText?.paper;
    result.partialWarning = fullText?.warning;
    if (paper) result.paper = { images: paper.images, missing: paper.missing };
    const sourceKey = mappingKeyFor(item);
    const pendingWps = getAllMappings()[sourceKey]?.wpsPending;
    const stageNoteImages =
      !!paper && (!pendingWps || pendingWps.paperNoteImages === true);
    const gallery = stageNoteImages
      ? await resolveNoteImages(data.notes, item.libraryID)
      : undefined;
    const galleryFingerprint = gallery?.available.length
      ? gallery.available.map(({ src, alt }) => [computeContentHash(src), alt])
      : undefined;
    contentHash = computeContentHash(
      paper
        ? JSON.stringify(
            galleryFingerprint
              ? [xml, paper.digest, galleryFingerprint]
              : [xml, paper.digest],
          )
        : xml,
    );
    if (
      pendingWps &&
      (!pendingWps.documentId ||
        ((!pendingWps.region || pendingWps.paperRegion) &&
          pendingWps.bodyHash !== contentHash))
    ) {
      result.outcome = "unknown";
      throw new Error("WPS_PENDING_WRITE: 上次写入仍待核对");
    }

    result.title = data.title;

    checkCancelled(options?.signal);
    const client = getClient(options);
    let noteId: string | undefined;
    let noteUrl: string | undefined;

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

    let replacesNoteId = pendingWps?.replacesNoteId;
    if (pendingWps && replacesNoteId) {
      if (
        mapped &&
        ![replacesNoteId, pendingWps.documentId].includes(mapped.noteId)
      )
        throw new Error("WPS_PENDING_WRITE: destination changed");
      mapped = undefined;
      mappedEntry = undefined;
    }

    // Neither an incomplete listing nor a connection failure proves that the
    // old destination is unavailable. Offer a replacement only after the
    // connection lists/searches successfully and rejects this particular ID.
    if (mapped && updateExisting && !pendingWps) {
      const mappedNoteId = mapped.noteId;
      let visible = false;
      let inaccessible = false;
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
          } catch (error) {
            inaccessible =
              error instanceof McpError &&
              ([
                4018000001,
                403,
                404,
                "NOTE_NOT_FOUND",
                "PERMISSION_DENIED",
              ].includes(error.code) ||
                isMappingInvalidError(error));
          }
        }
      } catch (e) {
        ztoolkit.log("WPS destination check failed", e);
        throw new McpError({
          code: "REMOTE_CHECK_FAILED",
          message: getString("err-wps-destination-unavailable"),
        });
      }
      if (!visible) {
        if (
          !inaccessible ||
          approvedTargetId !== undefined ||
          !(await options?.confirmWpsReplacement?.(data.title))
        )
          throw new McpError({
            code: "WPS_DESTINATION_UNAVAILABLE",
            message: getString("err-wps-destination-unavailable"),
          });
        checkCancelled(options?.signal);
        if (
          !client.usesSameConnection(getClient(options)) ||
          (getMappedEntry(sourceKey)?.noteId ?? readNoteIdFromExtra(item)) !==
            mappedNoteId
        )
          throw new Error("WPS destination changed; review again");
        replacesNoteId = mappedNoteId;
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
      !result.partialWarning &&
      !gallery?.missing &&
      !pendingWps &&
      mappedEntry &&
      getTargetAttempt(mappedEntry, "wps")?.success &&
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
        target: "wps",
        success: true,
        title: data.title,
        noteId: mappedEntry.noteId,
        noteUrl: mappedEntry.noteUrl,
        itemModified,
        wpsContentHash: wpsBaseHash,
        paperSource: fullText?.selection,
        paperMedia: fullText?.paper?.availableImages,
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
      mappedEntry &&
      getTargetAttempt(mappedEntry, "wps")?.success &&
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
          getTargetAttempt(mappedEntry, "wps")?.itemModified &&
          getTargetAttempt(mappedEntry, "wps")?.itemModified !== itemModified,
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
      mappedEntry &&
      getTargetAttempt(mappedEntry, "wps")?.success &&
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
          target: "wps",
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
        replacesNoteId = mapped?.noteId;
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

    let initializing = Boolean(pendingWps?.initialize);
    if (pendingWps) {
      if (noteId && noteId !== pendingWps.documentId)
        throw new Error("WPS_PENDING_WRITE: destination changed");
      noteId = pendingWps.documentId;
      noteUrl = pendingWps.noteUrl || noteUrl;
    }

    if (!noteId) {
      await validateAtWrite?.();
      checkCancelled(options?.signal);
      await client.initialize();
      await validateAtWrite?.();
      checkCancelled(options?.signal);
      // Creation is non-idempotent. A lost reply must never create another note.
      setWpsPendingWrite(sourceKey, {
        bodyHash: contentHash,
        initialize: true,
        replacesNoteId,
      });
      let created: Awaited<ReturnType<WpsMcpClient["createNote"]>>;
      try {
        created = await client.createNote(title);
      } catch (error) {
        if (
          error instanceof McpError &&
          [
            400,
            401,
            403,
            429,
            "DOCUMENT_READ_ONLY",
            "INVALID_PARAMS",
            "PERMISSION_DENIED",
            -32602,
          ].includes(error.code)
        )
          setWpsPendingWrite(sourceKey);
        throw error;
      }
      writeStarted = true;
      noteId = created.noteId;
      noteUrl = created.noteUrl;
      initializing = true;
      if (!replacesNoteId) {
        result.noteId = noteId;
        result.noteUrl = noteUrl;
      }
      invalidateVisibleWpsNotes();
      setWpsPendingWrite(sourceKey, {
        documentId: noteId,
        noteUrl,
        replacesNoteId,
        bodyHash: contentHash,
        ...(paper
          ? { paperKey: paper.key, paperNoteImages: stageNoteImages }
          : {}),
        initialize: true,
      });
    }

    let outline = await client.getNoteOutline(noteId);
    if (!outline.blocks?.length) throw new Error(getString("err-no-block-id"));

    const targetNoteId = noteId;
    const beforeWrite = async () => {
      await validateAtWrite?.();
      checkCancelled(options?.signal);
      writeStarted = true;
    };
    if (initializing && !pendingWps?.region) {
      const markerId = await client.extractMarkerBlockId(
        targetNoteId,
        PARTITION_PHRASE,
      );
      if (!markerId) {
        // An interrupted create may have left an empty note. Do not take over
        // an independently edited note, even when the create ID is known.
        const initial = (await client.readNoteFull(targetNoteId)).trim();
        if (
          outline.blocks.length !== 1 ||
          !/^(?:<p\b[^>]*\/>|<p\b[^>]*>(?:\s|<br\s*\/?>)*<\/p>)$/i.test(initial)
        )
          throw new Error("WPS_PENDING_WRITE: new note is no longer empty");
        await beforeWrite();
        const anchor = await client.appendMarkerBlock(
          targetNoteId,
          WPS_MARKER_XML,
          PARTITION_PHRASE,
        );
        if (!anchor)
          throw new Error("WPS marker was not confirmed after insertion");
        outline = await client.getNoteOutline(targetNoteId);
      }
    }
    await beforeWrite();
    let region: Awaited<ReturnType<WpsMcpClient["replaceZoteroRegion"]>>;
    if (paper) {
      if (pendingWps?.region && !pendingWps.paperMarkerId)
        throw new Error("WPS_PENDING_WRITE: 请先核对上次正文同步");
      const marker = await client.extractMarkerBlockId(
        targetNoteId,
        PARTITION_PHRASE,
      );
      if (
        !marker ||
        (mappedEntry?.wpsMarkerBlockId &&
          mappedEntry.wpsMarkerBlockId !== marker) ||
        (pendingWps?.paperMarkerId && pendingWps.paperMarkerId !== marker)
      )
        throw new Error("WPS 无法核实文献原文的同步分隔线");
      const parts: RegionPart<ResolvedNoteImage | PaperImage>[] = [];
      let text = xml;
      const flush = () => {
        parts.push(...splitWpsRegionText(text).map((text) => ({ text })));
        text = "";
      };
      if (gallery?.available.length) {
        text += "<h2>笔记图片</h2>";
        flush();
        parts.push(...gallery.available.map((image) => ({ image })));
      }
      text += paperHeading("wps");
      for (const part of paper.parts) {
        if ("markdown" in part) text += formatPaperText(part.markdown, "wps");
        else {
          flush();
          parts.push(part);
        }
      }
      flush();
      const read = async () => {
        const nodes = wpsRegionBlocks(await client.readNoteFull(targetNoteId));
        if (nodes.some((block) => !block.id))
          throw new Error("WPS 回读缺少块 ID");
        return nodes;
      };
      await replacePaperRegion(
        {
          read,
          isMarker: (block) =>
            !!block.node.textContent?.includes(PARTITION_PHRASE),
          fingerprint: (block) => xmlBlockFingerprint(block.node),
          matchesText: (text, blocks) =>
            wpsReadableShape(
              wpsRegionBlocks(text).map((block) => block.node),
            ) === wpsReadableShape(blocks.map((block) => block.node)),
          isImage: (block) =>
            block.node.localName === "img" || !!block.node.querySelector("img"),
          insertText: (content, anchor_id) =>
            client.editBlock(targetNoteId, "insert", {
              anchor_id,
              position: "before",
              content,
            }),
          insertImage: async (image, anchor) =>
            (
              await client.insertImage(
                targetNoteId,
                anchor,
                "src" in image ? image.src : wpsImageSource(image),
                image.alt,
                "before",
              )
            ).block_id,
          remove: (ids) =>
            client.batchEdit(targetNoteId, [{ op: "delete", block_ids: ids }]),
        },
        parts,
        marker,
        pendingWps?.paperRegion,
        (progress) =>
          setWpsPendingWrite(sourceKey, {
            documentId: targetNoteId,
            noteUrl,
            replacesNoteId,
            bodyHash: contentHash,
            paperKey: paper.key,
            paperMarkerId: marker,
            paperNoteImages: stageNoteImages,
            paperRegion: progress,
          }),
        beforeWrite,
        async () => {},
      );
      region = {
        markerBlockId: marker,
        imageAnchorId: marker,
        imageAnchorPosition: "before",
      };
    } else {
      if (pendingWps?.paperRegion)
        throw new Error("WPS_PENDING_WRITE: 请先核对上次原文同步");
      region = await client.replaceZoteroRegion(
        targetNoteId,
        xml,
        PARTITION_PHRASE,
        WPS_MARKER_XML,
        outline,
        true,
        beforeWrite,
        {
          previous: pendingWps?.region,
          contentChanged: Boolean(
            pendingWps && pendingWps.bodyHash !== contentHash,
          ),
          expectedMarkerId: mappedEntry?.wpsMarkerBlockId,
          save: (progress) =>
            setWpsPendingWrite(sourceKey, {
              documentId: targetNoteId,
              noteUrl,
              replacesNoteId,
              bodyHash: contentHash,
              region: progress,
            }),
        },
      );
    }
    result.wpsMarkerBlockId = region.markerBlockId;
    const { imageAnchorId, imageAnchorPosition } = region;

    // 同步 Zotero 笔记中的图片（外网 URL、内嵌 data URL、本地附件转 base64）
    const failedImages = gallery
      ? gallery.missing
      : approvedBody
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
      result.partialWarning = [
        result.partialWarning,
        `正文已同步，但 ${parts.join("、")}未能推送，下次同步会重试`,
      ]
        .filter(Boolean)
        .join(" ");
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
    if (getAllMappings()[mappingKeyFor(item)]?.wpsPending)
      result.outcome = "unknown";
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
    target: "wps",
    success: result.success,
    outcome: result.outcome,
    title: result.title,
    noteId: result.noteId,
    noteUrl: result.noteUrl,
    itemModified,
    noteModified: result.noteModified,
    wpsMarkerBlockId: result.wpsMarkerBlockId,
    paperSource: fullText?.selection,
    paperMedia: fullText?.paper?.availableImages,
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

  if (result.success && getAllMappings()[mappingKeyFor(item)]?.wpsPending) {
    try {
      checkpointMapping();
      setWpsPendingWrite(mappingKeyFor(item));
    } catch (error) {
      result.success = false;
      result.outcome = "unknown";
      result.error = error instanceof Error ? error.message : String(error);
    }
  }
  return result;
}
