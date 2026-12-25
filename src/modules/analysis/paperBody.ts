/**
 * 论文正文获取基底。
 *
 * llm-for-zotero 用 MinerU 把 PDF 转成 Markdown，落在
 * `{Zotero 数据目录}/llm-for-zotero-mineru/{PDF附件ID}/full.md`，同时把整份
 * 缓存打成 ZIP 作为子附件挂在条目上（`[LLM for Zotero] MinerU cache …zip`），
 * 换设备或清缓存时由它还原。原生 `paper_read` 读的就是这份 Markdown。
 *
 * 这里按同样的顺序取正文：
 *   1. 缓存目录里的 full.md      —— 最快，结构完整
 *   2. 条目附件里的 cache ZIP    —— 缓存被清 / 换设备也能用
 *   3. PDF 文本                  —— 对方没装 / 没开自动解析时的退路
 *   4. 条目摘要                  —— 兜底
 *
 * 没有 Markdown 时会「借道」对方的自动解析队列补一次转换，但**不阻塞等待**：
 * 转换在后台跑，本次先用 PDF 文本，下一次分析就有 Markdown 了。等 240 秒
 * 只会让人对着进度条发呆，而解析能力本身并不属于这条链路的核心。
 *
 * 只读不写：解包出的 Markdown 不回写对方的缓存目录，避免和对方抢写同一份
 * 文件；对方下次自己打开时仍会按需还原。
 */

/** 对方缓存根目录名（llm-for-zotero 源码常量） */
const MINERU_CACHE_DIR_NAME = "llm-for-zotero-mineru";
/** 对方把缓存打成 ZIP 时的附件命名 */
const MINERU_PACKAGE_NAME = /^LLM-for-Zotero-MinerU-cache-[\w-]+\.zip$/i;
const MINERU_PACKAGE_TITLE = /^\[LLM for Zotero\]\s*MinerU cache/i;
const LLMFZ_PREF_PREFIX = "extensions.zotero.llmforzotero";
const MIN_TEXT_CHARS = 400;

export type PaperBodyKind =
  | "agent-context"
  | "mineru-cache"
  | "mineru-package"
  | "pdf-text"
  | "abstract";

export interface PaperBody {
  kind: PaperBodyKind;
  text: string;
  /** Markdown 来源时的本地路径（解包来源没有路径） */
  markdownPath?: string;
  manifestText?: string;
  manifestPath?: string;
  zipAttachmentId?: number;
  pages: number;
  attachmentId: number | null;
  attachmentName: string;
  /** 是否已把这篇 PDF 排进对方的转换队列（本次仍是 PDF 文本） */
  conversionQueued?: boolean;
}

export interface PaperBodyOptions {
  /** 没有 Markdown 时是否触发对方的后台转换（默认 true） */
  convert?: boolean;
  includeManifest?: boolean;
  onProgress?: (message: string) => void;
}

export function isMineruPackage(attachment: Zotero.Item): boolean {
  return (
    MINERU_PACKAGE_NAME.test(String(attachment.attachmentFilename || "")) ||
    MINERU_PACKAGE_TITLE.test(String(attachment.getField("title") || ""))
  );
}

function dataDir(): string {
  return String((Zotero as any).DataDirectory?.dir || "");
}

export function findPdfAttachment(item: Zotero.Item): Zotero.Item | null {
  const ids = item.getAttachments ? item.getAttachments() : [];
  let fallback: Zotero.Item | null = null;
  for (const id of ids || []) {
    const attachment = Zotero.Items.get(id);
    if (!attachment) continue;
    const contentType = String(attachment.attachmentContentType || "");
    if (contentType === "application/pdf") return attachment;
    if (!fallback && attachment.isPDFAttachment?.()) fallback = attachment;
  }
  return fallback;
}

/** 对方的 MinerU 缓存里 full.md 的路径 */
export function mineruMarkdownPath(attachmentId: number): string {
  return PathUtils.join(
    dataDir(),
    MINERU_CACHE_DIR_NAME,
    String(attachmentId),
    "full.md",
  );
}

async function readTextIfExists(path: string): Promise<string | null> {
  try {
    if (!(await IOUtils.exists(path))) return null;
    const text = new TextDecoder().decode(await IOUtils.read(path));
    return text.trim() ? text : null;
  } catch (error) {
    ztoolkit.log("paper body: read failed", path, error);
    return null;
  }
}

/**
 * 从 ZIP 里取出一个文本条目。
 * 用 nsIZipReader + NetUtil：`jar:file:///…!/full.md` 在 Zotero 10 里会抛
 * `nsIURI.username` 失败，不能走那条路。
 */
export function readZipEntryText(
  zipPath: string,
  entryName: string,
): string | null {
  let zip: any = null;
  let stream: any = null;
  try {
    const readerClass = Components.classes["@mozilla.org/libjar/zip-reader;1"];
    zip = readerClass.createInstance(Components.interfaces.nsIZipReader);
    zip.open(Zotero.File.pathToFile(zipPath));
    const names: string[] = [];
    const entries = zip.findEntries(null);
    while (entries.hasMore()) names.push(entries.getNext());
    const target =
      names.find((name) => name === entryName) ||
      names.find((name) => name.endsWith(`/${entryName}`));
    if (!target) return null;
    stream = zip.getInputStream(target);
    const { NetUtil } = ChromeUtils.importESModule(
      "resource://gre/modules/NetUtil.sys.mjs",
    );
    const text = NetUtil.readInputStreamToString(stream, stream.available(), {
      charset: "UTF-8",
    });
    return text.trim() ? text : null;
  } catch (error) {
    ztoolkit.log("paper body: zip read failed", zipPath, error);
    return null;
  } finally {
    try {
      stream?.close();
    } catch {
      /* 已关闭 */
    }
    try {
      zip?.close();
    } catch {
      /* 未打开 */
    }
  }
}

/** 在条目的子附件里找对方同步的 cache 包，取出 full.md */
async function readPackageMarkdown(
  item: Zotero.Item,
  includeManifest: boolean,
): Promise<{
  text: string;
  zipAttachmentId: number;
  manifestText?: string;
} | null> {
  const ids = item.getAttachments ? item.getAttachments() : [];
  for (const id of ids || []) {
    const attachment = Zotero.Items.get(id);
    if (!attachment) continue;
    if (!isMineruPackage(attachment)) continue;
    const path = await attachment.getFilePathAsync();
    if (!path) continue;
    const text = readZipEntryText(path, "full.md");
    if (text) {
      const manifestText = includeManifest
        ? (readZipEntryText(path, "manifest.json") ?? undefined)
        : undefined;
      return { text, zipAttachmentId: id, manifestText };
    }
  }
  return null;
}

function llmfzPref(key: string): unknown {
  try {
    return Zotero.Prefs.get(`${LLMFZ_PREF_PREFIX}.${key}`, true);
  } catch {
    return undefined;
  }
}

/** 对方在不在、自动解析开没开——两个条件都满足才能借它的转换能力 */
export function canTriggerMineruConversion(): boolean {
  if (!(Zotero as any).LLMForZotero) return false;
  return (
    Boolean(llmfzPref("mineruEnabled")) &&
    Boolean(llmfzPref("mineruGlobalAutoParse"))
  );
}

/**
 * 把这篇 PDF 排进对方的自动解析队列，然后立刻返回。
 *
 * 对方的自动解析挂在 `Zotero.Notifier` 的 item 观察者上，只处理 add/modify
 * 事件；对已经转换过的 PDF 它会先查 availability 再决定入队，所以重复触发
 * 是空操作。副作用是其他监听 item 的插件也会收到这次 add 事件——比驱动对方
 * UI 干净，但仍然只是「借道」，所以失败一律静默降级。
 */
export function requestMineruConversion(attachmentId: number): boolean {
  if (!canTriggerMineruConversion()) return false;
  try {
    (Zotero.Notifier as any).trigger("add", "item", [attachmentId]);
    return true;
  } catch (error) {
    ztoolkit.log("paper body: trigger conversion failed", attachmentId, error);
    return false;
  }
}

/** PDF 文本提取：PDFWorker 优先，不依赖全文索引是否建好。 */
export async function extractPdfText(
  attachment: Zotero.Item,
  minChars = MIN_TEXT_CHARS,
): Promise<{ text: string; pages: number }> {
  let text = "";
  let pages = 0;
  try {
    const result = await (Zotero as any).PDFWorker.getFullText(attachment.id);
    text = String(result?.text || "");
    pages = Number(result?.extractedPages || result?.totalPages || 0);
  } catch (error) {
    ztoolkit.log("paper body: PDFWorker failed", attachment.id, error);
  }
  if (text.trim().length < minChars) {
    text = String((attachment as any).attachmentText || "");
  }
  return { text, pages };
}

/**
 * 取这篇条目的正文。
 *
 * 严格按「MinerU Markdown 优先」的顺序走，取不到才退到 PDF 文本和摘要。
 * 没有 Markdown 时顺手把 PDF 排进对方的转换队列——不等结果，下次就有
 * Markdown 了。
 */
export async function readPaperBody(
  item: Zotero.Item,
  options: PaperBodyOptions = {},
): Promise<PaperBody> {
  const pdf = findPdfAttachment(item);
  const attachmentId = pdf?.id ?? null;
  const attachmentName = pdf
    ? String(pdf.attachmentFilename || pdf.getField("title") || "")
    : "";

  const minChars = options.includeManifest ? 1 : MIN_TEXT_CHARS;
  let conversionQueued = false;
  if (pdf) {
    const cachePath = mineruMarkdownPath(pdf.id);
    const cached = await readTextIfExists(cachePath);
    if (cached && cached.length >= minChars) {
      const cacheDir = options.includeManifest
        ? PathUtils.parent(cachePath)
        : null;
      const manifestPath = cacheDir
        ? PathUtils.join(cacheDir, "manifest.json")
        : undefined;
      const manifestText = manifestPath
        ? ((await readTextIfExists(manifestPath)) ?? undefined)
        : undefined;
      return {
        kind: "mineru-cache",
        text: cached,
        markdownPath: cachePath,
        ...(manifestText ? { manifestPath, manifestText } : {}),
        pages: 0,
        attachmentId,
        attachmentName,
      };
    }

    const packaged = await readPackageMarkdown(
      item,
      options.includeManifest === true,
    );
    if (packaged && packaged.text.length >= minChars) {
      return {
        kind: "mineru-package",
        ...(options.includeManifest ? packaged : { text: packaged.text }),
        pages: 0,
        attachmentId,
        attachmentName,
      };
    }

    if (
      options.convert === true ||
      (!options.includeManifest && options.convert !== false)
    ) {
      conversionQueued = requestMineruConversion(pdf.id);
    }
    const extracted = await extractPdfText(pdf, minChars);
    if (extracted.text.trim().length >= minChars) {
      return {
        kind: "pdf-text",
        text: extracted.text,
        pages: extracted.pages,
        attachmentId,
        attachmentName,
        ...(conversionQueued ? { conversionQueued } : {}),
      };
    }
  }

  // 少数条目把正文放在 HTML/EPUB 附件或父条目摘要里
  const plain = String(
    (item as any).attachmentText || item.getField?.("abstractNote") || "",
  ).trim();
  if (plain.length >= minChars) {
    return {
      kind: "abstract",
      text: plain,
      pages: 0,
      attachmentId,
      attachmentName,
      ...(conversionQueued ? { conversionQueued } : {}),
    };
  }

  const error: any = new Error(
    pdf
      ? "这篇论文读不到正文：PDF 解析不出文字，MinerU 缓存里也没有 Markdown。"
      : "这条目没有 PDF 附件，摘要也不够长，取不到可分析的正文。",
  );
  error.code = pdf ? "unreadable" : "empty-text";
  throw error;
}
