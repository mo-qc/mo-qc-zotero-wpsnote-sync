import { renderZoteroLayout } from "../pko/layout";
import { saveZoteroHtml } from "../pko/render/zoteroHtml";
import { readAttachmentFingerprint } from "./evidenceFingerprint";
import type { AnalysisSources, AnalysisUsage } from "./runner";
import { inspectNoteShell } from "../bnBridge";
/**
 * 把分析结果写成 Zotero 子笔记。
 *
 * 子笔记带隐藏标记 `<!--zotero-wps-sync-analysis-note-->`，重复分析同一篇时
 * 更新这一条而不是堆积；写入后走现有的同步链进 WPS/Craft。
 */

import { markSelfSave, discardSelfSave } from "../../utils/selfSave";
import { getString } from "../../utils/locale";

/** 隐藏标记：识别「这条子笔记是分析产物」，避免和人工笔记混在一起 */
export const ANALYSIS_NOTE_MARK = "<!--zotero-wps-sync-analysis-note-->";

function escapeHtml(text: string): string {
  return String(text || "")
    .replace(/&/g, String.fromCharCode(38) + "amp;")
    .replace(/</g, String.fromCharCode(38) + "lt;")
    .replace(/>/g, String.fromCharCode(38) + "gt;")
    .replace(/"/g, String.fromCharCode(38) + "quot;");
}

function inline(text: string): string {
  let out = escapeHtml(text);
  out = out.replace(/`([^`]+)`/g, "<code>$1</code>");
  out = out.replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>");
  out = out.replace(/(^|[^*])\*([^*]+)\*/g, "$1<em>$2</em>");
  out = out.replace(
    /\[([^\]]+)\]\((https?:[^)\s]+|zotero:\/\/open-pdf\/(?:library|groups\/\d+)\/items\/[A-Z0-9]{8}\?page=\d+)\)/g,
    '<a href="$2">$1</a>',
  );
  return out;
}

/**
 * 轻量 Markdown → HTML。只覆盖笔记里用得上的语法：
 * 标题、段落、有序/无序列表、引用、代码块、水平线、粗斜体与链接。
 * 表格压成 `a | b` 的段落——Zotero 笔记的表格渲染各家不一，宁可朴素。
 */
export function markdownToHtml(markdown: string): string {
  const lines = String(markdown || "")
    .replace(/\r\n?/g, "\n")
    .split("\n");
  const html: string[] = [];
  let paragraph: string[] = [];
  let list: string[] = [];
  let listOrdered = false;
  let inCode = false;
  let code: string[] = [];

  const flushParagraph = () => {
    if (!paragraph.length) return;
    html.push(`<p>${inline(paragraph.join(" "))}</p>`);
    paragraph = [];
  };
  const flushList = () => {
    if (!list.length) return;
    const tag = listOrdered ? "ol" : "ul";
    html.push(
      `<${tag}>${list.map((li) => `<li>${li}</li>`).join("")}</${tag}>`,
    );
    list = [];
    listOrdered = false;
  };

  for (const raw of lines) {
    const line = raw.trimEnd();
    if (/^```/.test(line.trim())) {
      if (inCode) {
        html.push(`<pre>${escapeHtml(code.join("\n"))}</pre>`);
        code = [];
        inCode = false;
      } else {
        flushParagraph();
        flushList();
        inCode = true;
      }
      continue;
    }
    if (inCode) {
      code.push(raw);
      continue;
    }

    if (!line.trim()) {
      flushParagraph();
      flushList();
      continue;
    }
    if (/^(?:-{3,}|\*{3,}|_{3,})$/.test(line.trim())) {
      flushParagraph();
      flushList();
      html.push("<hr/>");
      continue;
    }

    const heading = /^(#{1,6})\s+(.*)$/.exec(line.trim());
    if (heading) {
      flushParagraph();
      flushList();
      const level = Math.min(4, heading[1].length);
      html.push(`<h${level}>${inline(heading[2])}</h${level}>`);
      continue;
    }

    const bullet = /^[-*+]\s+(.*)$/.exec(line.trim());
    const numbered = /^\d+[.)]\s+(.*)$/.exec(line.trim());
    if (bullet || numbered) {
      flushParagraph();
      if (numbered && !listOrdered && !list.length) listOrdered = true;
      if (bullet && listOrdered && list.length) flushList();
      list.push(inline((bullet || numbered)![1]));
      continue;
    }

    const quote = /^>\s?(.*)$/.exec(line);
    if (quote) {
      flushParagraph();
      flushList();
      html.push(`<blockquote>${inline(quote[1])}</blockquote>`);
      continue;
    }

    // 表格行：压成 `a | b` 的普通段落
    const cells = line
      .replace(/^\|/, "")
      .replace(/\|$/, "")
      .split("|")
      .map((cell) => cell.trim());
    if (cells.length > 1 && line.includes("|")) {
      flushParagraph();
      flushList();
      html.push(`<p>${inline(cells.join(" | "))}</p>`);
      continue;
    }

    paragraph.push(line.trim());
  }
  if (inCode && code.length) {
    html.push(`<pre>${escapeHtml(code.join("\n"))}</pre>`);
  }
  flushParagraph();
  flushList();
  return html.join("");
}

export async function snapshotAnalysisTarget(item: Zotero.Item) {
  const note = await findAnalysisNote(item);
  return note ? JSON.stringify([note.id, note.getNote()]) : "new";
}

const trustedReadingBodies = new WeakMap<ReadingLayoutBody, string>();

export interface ReadingLayoutBody {
  readonly html: string;
}

const readingCitationPattern = /\[\[(?:cite|quote):[\w, -]+\]\]/g;

async function renderReadingCitations(
  item: Zotero.Item,
  template: string,
  quotes: unknown[],
) {
  const markers = [...new Set(template.match(readingCitationPattern) ?? [])];
  if (!markers.length) return template;
  const labels = (
    await renderCitations(item, markers.join("\n"), quotes)
  ).split("\n");
  const substitutions = new Map(
    markers.map((marker, index) => [marker, inline(labels[index])]),
  );
  // Only process text, not markup attributes or destinations.
  return template
    .split(/(<[^>]+>)/g)
    .map((part, index) =>
      index % 2
        ? part
        : part.replace(
            readingCitationPattern,
            (marker) => substitutions.get(marker) ?? marker,
          ),
    )
    .join("");
}

export async function prepareReadingLayoutBody(
  item: Zotero.Item,
  quotes: unknown[],
  ...args: Parameters<typeof renderZoteroLayout>
): Promise<ReadingLayoutBody> {
  const { html } = renderZoteroLayout(...args);
  if (!html.trim()) throw new Error("Unable to render reading layout");
  const body = Object.freeze({
    html: await renderReadingCitations(item, html, quotes),
  });
  trustedReadingBodies.set(body, html);
  return body;
}

const approvals = new WeakMap<
  object,
  {
    item: string;
    markdown: string;
    expires: number;
    snapshot?: string;
    rendered: string;
    includeLedger: boolean;
    nativeHtml?: string;
    nativeTemplate?: string;
  }
>();

export function approveAnalysisWrite(
  item: Zotero.Item,
  markdown: string,
  snapshot?: string,
  rendered = markdown,
  includeLedger = false,
  nativeBody?: ReadingLayoutBody,
): object {
  const nativeTemplate = nativeBody && trustedReadingBodies.get(nativeBody);
  if (nativeBody && !nativeTemplate)
    throw new Error("Untrusted reading layout");
  const token = {};
  approvals.set(token, {
    item: `${item.libraryID}:${item.key}`,
    markdown,
    snapshot,
    rendered,
    includeLedger,
    nativeHtml: nativeBody?.html,
    nativeTemplate,
    expires: Date.now() + 30_000,
  });
  return token;
}

export interface WriteNoteOptions {
  approval: object;
  validateBeforeWrite?: () => Promise<void>;
  validateAtCommit?: () => void;
  signal?: AbortSignal;
  quotes?: unknown[];
  usage?: AnalysisUsage;
  sources?: AnalysisSources;
  promptName: string;
  bodyKind: string;
  elapsedMs?: number;
}

/** Never turn a model-supplied URL or an unchecked page hint into a PDF link. */
export async function renderCitations(
  item: Zotero.Item,
  markdown: string,
  quotes: unknown[] = [],
  includeLedger = false,
  usage?: AnalysisUsage,
  sourceCounts?: AnalysisSources,
) {
  // The trusted linker below is the only source of active PDF destinations.
  markdown = markdown.replace(/zotero:\/\/open-pdf\//gi, "zotero: //open-pdf/");
  const citationPattern = /\[\[(?:cite|quote):([^\]]+)\]\]/g;
  const citations = [...markdown.matchAll(citationPattern)];
  if (!citations.length && !includeLedger) return markdown;
  const rows = new Map(
    quotes.flatMap((entry) => {
      if (!entry || typeof entry !== "object") return [];
      const q = entry as Record<string, unknown>;
      return typeof q.id === "string" && /^Q_[\w-]+$/.test(q.id)
        ? [[q.id, q] as const]
        : [];
    }),
  );
  const attachmentIds = new Set(citations.length ? item.getAttachments() : []);
  const sources = new Map<number, { key: string; fingerprint: string }>();
  const requiredIds = new Set<number>();
  for (const [, ids] of citations) {
    for (const id of ids.split(",")) {
      const contextId = rows.get(id.trim())?.contextItemId;
      if (typeof contextId === "number" && attachmentIds.has(contextId))
        requiredIds.add(contextId);
    }
  }
  for (const id of requiredIds) {
    const pdf = Zotero.Items.get(id);
    if (
      !pdf ||
      pdf.deleted ||
      !(
        pdf.attachmentContentType === "application/pdf" ||
        pdf.isPDFAttachment?.()
      )
    )
      continue;
    const fingerprint = (await readAttachmentFingerprint(pdf)) || "";
    sources.set(id, { key: pdf.key, fingerprint });
  }
  const ledger = new Map<
    string,
    { label: string; state: import("../../types/pko").CiteState; href?: string }
  >();
  const rendered = markdown.replace(citationPattern, (_, ids: string) =>
    ids
      .split(",")
      .map((id) => {
        const safeId = /^Q_[\w-]+$/.test(id.trim()) ? id.trim() : "未知引用";
        const record = (
          label: string,
          state: import("../../types/pko").CiteState,
          href?: string,
        ) => {
          ledger.set(safeId, { label, state, href });
          return label;
        };
        const q = rows.get(id.trim());
        if (!q) return record("[未核实]", "unverified");
        const pdf =
          typeof q.contextItemId === "number"
            ? sources.get(q.contextItemId)
            : undefined;
        const fingerprint = pdf?.fingerprint;
        // The host can fingerprint extracted text instead of the PDF file.
        // Only comparable file fingerprints can establish that a PDF changed.
        const sourceFileFingerprint =
          typeof q.sourceFingerprint === "string" &&
          /^\d+:\d+(?:\.\d+)?$/.test(q.sourceFingerprint)
            ? q.sourceFingerprint
            : undefined;
        if (
          (q.itemId != null && q.itemId !== item.id) ||
          (q.contextItemId != null && !pdf) ||
          (fingerprint &&
            ((sourceFileFingerprint && sourceFileFingerprint !== fingerprint) ||
              (typeof q.attachmentFingerprint === "string" &&
                q.attachmentFingerprint !== fingerprint)))
        )
          return record("[证据过期]", "unverified");
        const userLibraryID = Zotero.Libraries?.userLibraryID ?? 1;
        const groupID =
          item.libraryID === userLibraryID
            ? undefined
            : Zotero.Groups?.getGroupIDFromLibraryID(item.libraryID);
        const itemRoute = groupID ? `groups/${groupID}` : "library";
        const page =
          typeof q.pageHintIndex === "number" &&
          Number.isSafeInteger(q.pageHintIndex) &&
          q.pageHintIndex >= 0 &&
          q.pageHintIndex < Number.MAX_SAFE_INTEGER
            ? q.pageHintIndex + 1
            : null;
        if (
          page &&
          pdf &&
          fingerprint &&
          (sourceFileFingerprint === fingerprint ||
            q.attachmentFingerprint === fingerprint) &&
          (groupID || item.libraryID === userLibraryID) &&
          /^[A-Z0-9]{8}$/.test(pdf.key)
        ) {
          return record(
            `[第 ${page} 页](zotero://open-pdf/${itemRoute}/items/${pdf.key}?page=${page})`,
            "verified",
            `zotero://open-pdf/${itemRoute}/items/${pdf.key}?page=${page}`,
          );
        }
        const label =
          typeof q.pageHintLabel === "string" &&
          /^[\p{L}\p{N} .–-]{1,32}$/u.test(q.pageHintLabel.trim())
            ? q.pageHintLabel.trim()
            : "";
        if (label || page)
          return record(
            `第 ${label || page} 页 [页码定位不可用]`,
            q.anchorMatch === "passage" ||
              q.sourceMatchSource === "context-text"
              ? "passage"
              : "conservative",
          );
        if (
          q.anchorMatch === "passage" ||
          q.sourceMatchSource === "context-text"
        )
          return record("[段落证据]", "passage");
        return record("[保守引用]", "conservative");
      })
      .join(" "),
  );
  if (!includeLedger) return rendered;
  const entries = [...ledger];
  const expired = entries.filter(
    ([, { label }]) => label === "[证据过期]",
  ).length;
  const verified = entries.filter(
    ([, { state }]) => state === "verified",
  ).length;
  const input = usage?.inputTokens ?? "未报告";
  const output = usage?.outputTokens ?? "未报告";
  const window = usage?.contextWindow || "未报告";
  const percentage =
    usage?.contextWindow && usage.percentage !== undefined
      ? `${usage.percentage}%（${usage.contextWindowIsAuthoritative === true ? "服务商报告" : "宿主报告"}）`
      : "未报告";
  const bullets = entries.map(
    ([id, { label, state, href }]) =>
      `- ${href ? `[${id}](${href})` : id} · ${state} · ${label}`,
  );
  return [
    rendered,
    "## 证据台账",
    bullets.join("\n") || "[未核实] 本次未提供引文锚点",
    "## 本次来源",
    `论文 1 篇 · 引文标记 ${citations.length} 处 · 已验证页码 ${verified} 条 · 证据过期 ${expired} 条`,
    `网页 ${sourceCounts?.webPages ?? "未知"} · 图表 ${sourceCounts?.figures ?? "未知"} · 产物 ${sourceCounts?.artifacts ?? "未知"}`,
    `输入 ${input} / 输出 ${output} tok · 上下文窗口 ${window} tok · 上下文占用 ${percentage}`,
  ].join("\n\n");
}

const ANALYSIS_NOTE_END = "<!--zotero-wps-sync-analysis-end-->";

function replaceGeneratedNote(current: string, generated: string): string {
  const start = current.indexOf(ANALYSIS_NOTE_MARK);
  const contentStart = start + ANALYSIS_NOTE_MARK.length;
  const end = current.indexOf(ANALYSIS_NOTE_END, contentStart);
  if (start < 0 || current.indexOf(ANALYSIS_NOTE_MARK, contentStart) >= 0) {
    throw new Error("无法识别唯一的研读生成区，已保留现有笔记。");
  }
  if (end >= 0) {
    return (
      current.slice(0, start) +
      generated +
      current.slice(end + ANALYSIS_NOTE_END.length)
    );
  }
  const legacy = current.slice(contentStart);
  const footer =
    /<p><em>分析指令：[\s\S]*? ｜ 正文来源：[\s\S]*? ｜ 生成时间：[^<]*<\/em><\/p>/.exec(
      legacy,
    );
  if (!footer && !/^\s*<\/div>\s*$/.test(legacy)) {
    throw new Error("无法识别旧版研读生成区边界，已保留现有笔记。");
  }
  const boundary = footer
    ? contentStart + footer.index + footer[0].length
    : contentStart;
  return current.slice(0, start) + generated + current.slice(boundary);
}

function renderNoteHtml(
  markdown: string,
  options: WriteNoteOptions,
  nativeHtml?: string,
): string {
  const stamp = new Date().toLocaleString("zh-CN");
  const footer = [
    `分析指令：${escapeHtml(options.promptName)}`,
    `正文来源：${escapeHtml(options.bodyKind)}`,
    `生成时间：${escapeHtml(stamp)}`,
  ].join(" ｜ ");
  const snapshots = new Map<number, string>();
  for (const entry of options.quotes ?? []) {
    if (!entry || typeof entry !== "object") continue;
    const quote = entry as Record<string, unknown>;
    if (
      typeof quote.contextItemId === "number" &&
      Number.isSafeInteger(quote.contextItemId) &&
      quote.contextItemId > 0 &&
      typeof quote.attachmentFingerprint === "string" &&
      /^\d+:\d+(?:\.\d+)?$/.test(quote.attachmentFingerprint)
    )
      snapshots.set(quote.contextItemId, quote.attachmentFingerprint);
  }
  const fingerprintComment = snapshots.size
    ? `<!--zotero-wps-sync-evidence:${JSON.stringify([...snapshots])}-->`
    : "";
  return (
    ANALYSIS_NOTE_MARK +
    `<p><strong>AI 分析</strong></p>` +
    (nativeHtml ?? markdownToHtml(markdown)) +
    `<p><em>${footer}</em></p>` +
    fingerprintComment +
    ANALYSIS_NOTE_END
  );
}

/** 在本条目下找已有的分析子笔记 */
export async function findAnalysisNote(
  item: Zotero.Item,
): Promise<Zotero.Item | null> {
  const noteIds = item.getNotes ? item.getNotes() : [];
  for (const id of noteIds || []) {
    try {
      const note = await Zotero.Items.getAsync(id);
      if (
        !note ||
        note.deleted ||
        !note.isNote() ||
        note.parentID !== item.id
      ) {
        continue;
      }
      if (String(note.getNote() || "").includes(ANALYSIS_NOTE_MARK)) {
        return note;
      }
    } catch {
      /* 单条笔记损坏/已删除时继续找 */
    }
  }
  return null;
}

export async function countChangedEvidenceAttachments(
  item: Zotero.Item,
): Promise<number> {
  const note = await findAnalysisNote(item);
  if (!note) return 0;
  const html = note.getNote();
  const start = html.indexOf(ANALYSIS_NOTE_MARK);
  const end = html.indexOf(ANALYSIS_NOTE_END, start);
  if (end < 0) return 0;
  const snapshot = html
    .slice(start, end)
    .match(
      /<!--zotero-wps-sync-evidence:(\[\[\d+,"\d+:\d+(?:\.\d+)?"\](?:,\[\d+,"\d+:\d+(?:\.\d+)?"\])*)\]-->/,
    );
  if (!snapshot) return 0;
  const attachments = new Set(item.getAttachments());
  const pairs: [number, string][] = JSON.parse(`${snapshot[1]}]`);
  const changed = await Promise.all(
    pairs.map(async ([id, before]) => {
      const attachment = attachments.has(id) ? Zotero.Items.get(id) : undefined;
      if (!attachment || attachment.deleted) return true;
      const current = await readAttachmentFingerprint(attachment);
      return current !== undefined && current !== before;
    }),
  );
  return changed.filter(Boolean).length;
}

/**
 * 写入 / 更新这条论文的分析子笔记。
 *
 * 返回的笔记 key 供调用方确认；写入会派发 Notifier modify，所以标记为
 * 插件自身写入，避免 autoSyncOnModify 又排一轮重复同步。
 */
const activeAnalysisWrites = new Set<string>();

export async function writeAnalysisNote(
  item: Zotero.Item,
  markdown: string,
  options: WriteNoteOptions,
): Promise<{ noteKey: string; created: boolean }> {
  const grant = approvals.get(options.approval);
  approvals.delete(options.approval);
  if (
    !grant ||
    grant.expires <= Date.now() ||
    grant.item !== `${item.libraryID}:${item.key}` ||
    grant.markdown !== markdown
  ) {
    throw new Error("Analysis write was not approved or approval expired");
  }
  if (activeAnalysisWrites.has(grant.item)) {
    throw new Error("An analysis write is already running; review again");
  }
  activeAnalysisWrites.add(grant.item);
  try {
    while (true) {
      if (options.signal?.aborted) throw new Error("Analysis cancelled");
      if (grant.expires <= Date.now())
        throw new Error("Analysis write approval expired; review again");
      const rendered = await renderCitations(
        item,
        markdown,
        options.quotes,
        grant.includeLedger,
        options.usage,
        options.sources,
      );
      if (
        rendered !== grant.rendered ||
        (grant.nativeTemplate &&
          (await renderReadingCitations(
            item,
            grant.nativeTemplate,
            options.quotes ?? [],
          )) !== grant.nativeHtml)
      )
        throw new Error(
          "Analysis evidence changed since preview; review again",
        );
      await options.validateBeforeWrite?.();
      const existing = await findAnalysisNote(item);
      const snapshot = existing
        ? JSON.stringify([existing.id, existing.getNote()])
        : "new";
      if (grant.expires <= Date.now() || grant.snapshot !== snapshot)
        throw new Error("Analysis note changed since preview; review again");
      const note = existing || new Zotero.Item("note");
      if (
        item.deleted ||
        (existing &&
          (existing.libraryID !== item.libraryID ||
            existing.parentID !== item.id))
      ) {
        throw new Error("Analysis note target changed");
      }
      if (!existing) {
        note.libraryID = item.libraryID;
        note.parentID = item.id;
      }
      const status = existing && inspectNoteShell(existing.id);
      if (status && status.occupied) {
        await new Promise<void>((resolve) => setTimeout(resolve, 250));
        continue;
      }
      if (options.signal?.aborted) throw new Error("Analysis cancelled");
      const current = existing?.getNote() || "";
      const generated = renderNoteHtml(rendered, options, grant.nativeHtml);
      const html = existing
        ? replaceGeneratedNote(current, generated)
        : `<div data-schema-version="9">${generated}</div>`;
      options.validateAtCommit?.();
      const selfSaveMarker = markSelfSave(String(item.key || ""));
      try {
        await saveZoteroHtml(note, html, { notifierData: selfSaveMarker });
      } catch (e) {
        discardSelfSave(String(item.key || ""), selfSaveMarker);
        throw e;
      }
      return {
        noteKey: String(note.key || ""),
        created: !existing,
      };
    }
  } finally {
    activeAnalysisWrites.delete(grant.item);
  }
}

/** 供 UI 显示用的来源标签 */
export function bodyKindLabel(kind: string): string {
  switch (kind) {
    case "mineru-cache":
    case "mineru-package":
      return "MinerU Markdown";
    case "pdf-text":
      return "PDF 文本";
    case "abstract":
      return "条目摘要";
    default:
      return kind || getString("analysis-body-unknown");
  }
}
