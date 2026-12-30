import { isMineruPackage } from "./analysis/paperBody";
/**
 * 从 Zotero 中提取文献条目、子笔记与附件信息。
 */

import type {
  ZoteroItemData,
  ZoteroAttachment,
  ZoteroNote,
  ZoteroNoteImage,
  ZoteroAnnotation,
} from "../utils/xmlBuilder";
import {
  getCraftMappedEntry,
  getMappedEntry,
  PULL_NOTE_MARK,
  mappingKeyFor,
} from "./syncMapping";

function getCreatorString(creator: any): string {
  const parts: string[] = [];
  if (creator.lastName) parts.push(creator.lastName);
  if (creator.firstName) parts.push(creator.firstName);
  if (creator.name) parts.push(creator.name);
  return parts.join(", ");
}

function extractYear(date?: string): string | undefined {
  if (!date) return undefined;
  const m = date.match(/(\d{4})/);
  return m ? m[1] : undefined;
}

export function extractCiteKey(item: Zotero.Item): string | undefined {
  // Better BibTeX 会在 item.getField("citationKey") 或 extra 中提供
  try {
    const key = (item as any).getField("citationKey");
    if (key) return String(key);
  } catch {
    // ignore
  }

  const extra = String(item.getField("extra") || "");
  const m = extra.match(/(?:Citation Key|BibTeX key|citation key):\s*(.+)/i);
  if (m) return m[1].trim();

  return undefined;
}

function getAttachmentPath(attachment: Zotero.Item): string | undefined {
  try {
    const path = String(attachment.getFilePath?.() || "");
    return path || undefined;
  } catch {
    return undefined;
  }
}

function getAttachmentByKey(
  attachmentKey: string,
  libraryID: number,
): Zotero.Item | undefined {
  if (!Number.isFinite(libraryID)) return undefined;
  return Zotero.Items.getByLibraryAndKey(libraryID, attachmentKey) || undefined;
}

/**
 * 异步确认图片附件的本地文件并生成 dataUrl。
 * Zotero 的 item key 仅在 library 内唯一，查询必须带 libraryID。
 */
export async function getAttachmentDataUrlAsync(
  attachmentKey: string,
  libraryID: number,
): Promise<string | undefined> {
  try {
    const att = getAttachmentByKey(attachmentKey, libraryID);
    if (!att || !att.isAttachment() || !att.isImageAttachment()) {
      return undefined;
    }
    let path: string | undefined;
    try {
      path = String((await att.getFilePathAsync?.()) || "") || undefined;
    } catch {
      // 异步检查异常时保守回退同步路径；明确返回 false 表示文件不存在，不回退。
      path = String(att.getFilePath?.() || "") || undefined;
    }
    if (!path) return undefined;
    const contentType = att.attachmentContentType || "image/png";
    return Zotero.File.generateDataURI(path, contentType);
  } catch (e: any) {
    ztoolkit.log(
      "Generate attachment data URI failed",
      attachmentKey,
      e?.message || String(e),
    );
    return undefined;
  }
}

/**
 * 同步推送前确认附件路径。异步 API 只验证本地文件是否存在，不会下载远端附件；
 * LINKED_URL / 尚未下载的附件保持空 path，调用方可继续使用 attachment.url。
 */
export async function hydrateAttachmentPaths(
  data: ZoteroItemData,
): Promise<void> {
  await Promise.all(
    data.attachments.map(async (attachment) => {
      const att = attachment.id
        ? Zotero.Items.get(attachment.id)
        : data.libraryID !== undefined
          ? getAttachmentByKey(attachment.key, data.libraryID)
          : undefined;
      if (!att) return;
      try {
        if (typeof att.getFilePathAsync !== "function") {
          if (!attachment.path) {
            attachment.path = String(att.getFilePath?.() || "") || undefined;
          }
          return;
        }
        const path = String((await att.getFilePathAsync()) || "") || undefined;
        attachment.path = path;
      } catch (e: any) {
        attachment.path = String(att.getFilePath?.() || "") || undefined;
        ztoolkit.log(
          "Hydrate attachment path failed",
          attachment.key,
          e?.message || String(e),
        );
      }
    }),
  );
}

function normalizeAnnotationText(html?: string): string {
  if (!html) return "";
  return String(html)
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<\/p>/gi, "\n")
    .replace(/<[^>]+>/g, "")
    .replace(/&nbsp;/g, " ")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&amp;/g, "&")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .trim();
}

function extractNoteImages(html: string): ZoteroNoteImage[] {
  const images: ZoteroNoteImage[] = [];
  const regex = /<img\b[^>]*>/gi;
  let match: RegExpExecArray | null;
  while ((match = regex.exec(html)) !== null) {
    const tag = match[0];
    const srcMatch = tag.match(/\bsrc=["']([^"']+)["']/i);
    const altMatch = tag.match(/\balt=["']([^"']*)["']/i);
    const keyMatch = tag.match(/\bdata-attachment-key=["']([^"']+)["']/i);
    const src = srcMatch ? srcMatch[1] : "";
    const alt = altMatch ? altMatch[1] : "";
    const attachmentKey = keyMatch ? keyMatch[1] : "";

    const image: ZoteroNoteImage = { src, alt, attachmentKey };
    if (src && src.startsWith("data:")) {
      image.dataUrl = src;
    }
    images.push(image);
  }
  return images;
}

function extractAnnotationTags(raw: any): string[] {
  // Zotero 7 返回的 annotation 可能是普通对象（带 tags 数组）
  // 也可能是完整的 Zotero.Item（带 getTags() 方法）
  if (typeof raw.getTags === "function") {
    try {
      return (raw.getTags() || [])
        .map((t: any) => String(t.tag || ""))
        .filter(Boolean);
    } catch {
      return [];
    }
  }
  if (Array.isArray(raw.tags)) {
    return raw.tags.map((t: any) => String(t.tag || "")).filter(Boolean);
  }
  if (Array.isArray(raw._tags)) {
    return raw._tags.map((t: any) => String(t.tag || "")).filter(Boolean);
  }
  return [];
}

function extractAnnotationField(raw: any, field: string): string {
  // 优先取普通对象字段，再取 _field 私有字段，再取 getField 方法
  if (raw[field] !== undefined) return String(raw[field] || "");
  if (raw[`_${field}`] !== undefined) return String(raw[`_${field}`] || "");
  if (typeof raw.getField === "function") {
    try {
      return String(raw.getField(field) || "");
    } catch {
      // ignore
    }
  }
  return "";
}

function parseAnnotationPosition(raw: any): {
  pageIndex?: number;
  rects?: number[][];
} {
  const posStr =
    extractAnnotationField(raw, "annotationPosition") ||
    extractAnnotationField(raw, "position");
  if (!posStr) return {};
  try {
    const parsed = JSON.parse(posStr);
    return {
      pageIndex:
        typeof parsed.pageIndex === "number"
          ? parsed.pageIndex
          : typeof parsed.page === "number"
            ? parsed.page
            : undefined,
      rects: Array.isArray(parsed.rects) ? parsed.rects : undefined,
    };
  } catch {
    return {};
  }
}

function extractAnnotationImageKey(raw: any): string | undefined {
  const key =
    extractAnnotationField(raw, "imageAttachmentKey") ||
    extractAnnotationField(raw, "image");
  return key || undefined;
}

export function extractAnnotations(item: Zotero.Item): ZoteroAnnotation[] {
  const annotations: ZoteroAnnotation[] = [];
  const attIds = item.getAttachments ? item.getAttachments() : [];

  for (const attId of attIds) {
    const att = Zotero.Items.get(attId);
    if (!att || !att.isPDFAttachment || !att.isPDFAttachment()) continue;

    let rawAnnotations: any[] = [];
    try {
      if (att.getAnnotations) {
        rawAnnotations = att.getAnnotations() || [];
      }
    } catch {
      // ignore
    }

    for (const raw of rawAnnotations) {
      const type = extractAnnotationField(raw, "annotationType") || "highlight";
      const text = normalizeAnnotationText(
        extractAnnotationField(raw, "annotationText"),
      );
      const comment = normalizeAnnotationText(
        extractAnnotationField(raw, "annotationComment"),
      );
      const color = extractAnnotationField(raw, "annotationColor");
      const pageLabel =
        extractAnnotationField(raw, "annotationPageLabel") || "0";
      const sortIndex = extractAnnotationField(raw, "annotationSortIndex");
      const position = parseAnnotationPosition(raw);
      const imageAttachmentKey = extractAnnotationImageKey(raw);

      // 跳过完全空内容的批注。
      // image 类型允许无 text/comment（截图本身即内容）；
      // ink 类型通常只有墨迹轨迹，若无评论可跳过；
      // 其他类型允许仅含评论或仅含高亮文本。
      const hasVisualContent =
        type === "image" && (Boolean(imageAttachmentKey) || Boolean(text));
      if (!text && !comment && !hasVisualContent) continue;

      annotations.push({
        key: String(raw.key || raw._key || ""),
        type,
        text,
        comment,
        color,
        pageLabel,
        sortIndex,
        authorName: extractAnnotationField(raw, "annotationAuthorName"),
        dateAdded: extractAnnotationField(raw, "dateAdded"),
        dateModified: extractAnnotationField(raw, "dateModified"),
        tags: extractAnnotationTags(raw),
        position,
        imageAttachmentKey,
        pdfAnchor: (() => {
          const pageIndex = position?.pageIndex;
          if (
            raw.parentID !== att.id ||
            !/^[A-Z0-9]{8}$/i.test(att.key) ||
            pageIndex == null ||
            pageIndex < 0 ||
            !Number.isSafeInteger(pageIndex + 1)
          )
            return undefined;
          const attachmentKey = att.key;
          if (att.libraryID === Zotero.Libraries.userLibraryID)
            return { attachmentKey, pageIndex };
          try {
            const groupId = Zotero.Groups.getGroupIDFromLibraryID(
              att.libraryID,
            );
            if (Number.isSafeInteger(groupId) && groupId > 0)
              return { attachmentKey, pageIndex, groupId };
          } catch {
            // Unknown library: keep the annotation without an actionable link.
          }
          return undefined;
        })(),
      });
    }
  }

  // 按页码、再按位置排序。页码可能是数字或罗马数字，做健壮比较。
  annotations.sort((a, b) => {
    const pageA = Number(a.pageLabel);
    const pageB = Number(b.pageLabel);
    if (!Number.isNaN(pageA) && !Number.isNaN(pageB)) {
      const pageDiff = pageA - pageB;
      if (pageDiff !== 0) return pageDiff;
    } else {
      const pageCompare = String(a.pageLabel).localeCompare(
        String(b.pageLabel),
      );
      if (pageCompare !== 0) return pageCompare;
    }
    return String(a.sortIndex).localeCompare(String(b.sortIndex));
  });

  return annotations;
}

export function getItemModifiedTime(item: Zotero.Item): string {
  try {
    const raw = item.getField("dateModified");
    if (!raw) return "";
    const d = new Date(String(raw));
    if (isNaN(d.getTime())) return String(raw);
    return d.toISOString();
  } catch {
    return "";
  }
}

export function getSelectedItems(
  pane?: ReturnType<typeof Zotero.getActiveZoteroPane> | null,
): Zotero.Item[] {
  const zoteroPane = pane === undefined ? Zotero.getActiveZoteroPane() : pane;
  if (!zoteroPane) return [];
  return (zoteroPane.getSelectedItems?.() || []) as Zotero.Item[];
}

export function getSelectedCollectionItems(
  pane?: ReturnType<typeof Zotero.getActiveZoteroPane> | null,
): Zotero.Item[] {
  const zoteroPane = pane === undefined ? Zotero.getActiveZoteroPane() : pane;
  if (!zoteroPane) return [];
  const collection = zoteroPane.getSelectedCollection?.();
  return collection ? getCollectionItems(collection) : [];
}

export function getCollectionItems(
  collection: Zotero.Collection,
): Zotero.Item[] {
  try {
    return (collection.getChildItems?.() || []).filter((item: Zotero.Item) =>
      item.isRegularItem?.(),
    );
  } catch {
    return [];
  }
}

export interface ExtractOptions {
  includeAbstract?: boolean;
  includeAttachments?: boolean;
  includeAnnotations?: boolean;
  includeTags?: boolean;
  includeNotes?: boolean;
  excludeNoteIds?: readonly number[];
}

export function extractItemData(
  item: Zotero.Item,
  options: ExtractOptions = {},
): ZoteroItemData {
  const opts = {
    includeAbstract: true,
    includeAttachments: true,
    includeAnnotations: true,
    includeTags: true,
    includeNotes: true,
    ...options,
  };

  const creators: string[] = [];
  const rawCreators = item.getCreators ? item.getCreators() : [];
  for (const c of rawCreators) {
    const s = getCreatorString(c);
    if (s) creators.push(s);
  }

  const date = String(item.getField("date") || "");
  const tags =
    opts.includeTags && item.getTags
      ? item
          .getTags()
          .map((t: any) => String(t.tag || ""))
          .filter(Boolean)
      : [];

  const notes: ZoteroNote[] = [];
  if (item.isNote?.()) {
    const content = String(item.getNote() || "");
    notes.push({ title: "", content, images: extractNoteImages(content) });
  } else if (opts.includeNotes && item.getNotes) {
    // 排除回流子笔记：它是同步产物的快照，回同步会造成内容套娃放大。
    // Craft-only 条目无 noteId，getMappedEntry 的 noteId 守卫会漏读——
    // 两个读取器都试（craft 守卫在前），否则排除失效、回流笔记被拼回正文
    const pullId = Number(
      (
        getCraftMappedEntry(mappingKeyFor(item)) ||
        getMappedEntry(mappingKeyFor(item))
      )?.pullNoteId || 0,
    );
    const noteIds = item.getNotes();
    for (const noteId of noteIds) {
      if (noteId === pullId || opts.excludeNoteIds?.includes(noteId)) continue;
      const noteItem = Zotero.Items.get(noteId);
      if (noteItem && noteItem.isNote()) {
        const note = noteItem.getNote ? noteItem.getNote() : "";
        const noteHtml = String(note);
        // 回流快照标记排除：pullNoteId 可能因映射竞态丢失，标记兜底
        if (noteHtml.includes(PULL_NOTE_MARK)) continue;
        notes.push({
          title: String(noteItem.getField("title") || ""),
          content: noteHtml,
          images: extractNoteImages(noteHtml),
        });
      }
    }
  }

  const attachments: ZoteroAttachment[] = [];
  if (opts.includeAttachments && item.getAttachments) {
    const attIds = item.getAttachments();
    for (const attId of attIds) {
      const att = Zotero.Items.get(attId);
      if (!att || isMineruPackage(att)) continue;
      const contentType = String(
        att.getField("contentType") || att.attachmentContentType || "",
      );
      const path = getAttachmentPath(att);
      const url = String(att.getField("url") || "");
      attachments.push({
        id: att.id,
        title: String(att.getField("title") || "附件"),
        key: att.key,
        path,
        url: url || undefined,
        contentType,
        isPDF:
          contentType === "application/pdf" ||
          String(att.getField("title") || "")
            .toLowerCase()
            .endsWith(".pdf"),
      } as ZoteroAttachment);
    }
  }

  const annotations = opts.includeAnnotations ? extractAnnotations(item) : [];

  const userLibraryID = Zotero.Libraries?.userLibraryID ?? 1;
  const groupID =
    item.libraryID === userLibraryID
      ? undefined
      : Zotero.Groups?.getGroupIDFromLibraryID(item.libraryID) || undefined;
  const itemRoute = groupID ? `groups/${groupID}` : "library";
  const firstPdf = attachments.find((a) => a.isPDF);
  const zoteroLink =
    groupID || item.libraryID === userLibraryID
      ? firstPdf
        ? `zotero://open-pdf/${itemRoute}/items/${firstPdf.key}`
        : `zotero://select/${itemRoute}/items/${item.key}`
      : "";

  return {
    key: item.key,
    libraryID: item.libraryID,
    title: String(item.getField("title") || ""),
    itemType: Zotero.ItemTypes.getName(item.itemTypeID) || "document",
    itemTypeLabel: Zotero.ItemTypes.getLocalizedString?.(item.itemTypeID),
    addedDate: String(item.dateAdded || "").match(/^\d{4}-\d{2}-\d{2}/)?.[0],
    creators,
    date: date || undefined,
    year: extractYear(date),
    abstract: opts.includeAbstract
      ? String(item.getField("abstractNote") || "")
      : "",
    url: String(item.getField("url") || ""),
    DOI: String(item.getField("DOI") || ""),
    publicationTitle: String(item.getField("publicationTitle") || ""),
    zoteroLink,
    groupID,
    tags,
    notes,
    attachments,
    annotations,
    citeKey: extractCiteKey(item),
  };
}
