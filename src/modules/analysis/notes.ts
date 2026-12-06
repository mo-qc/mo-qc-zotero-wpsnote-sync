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
  out = out.replace(/\[([^\]]+)\]\((https?:[^)\s]+)\)/g, '<a href="$2">$1</a>');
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

export interface WriteNoteOptions {
  promptName: string;
  bodyKind: string;
  elapsedMs?: number;
}

function renderNoteHtml(markdown: string, options: WriteNoteOptions): string {
  const stamp = new Date().toLocaleString("zh-CN");
  const footer = [
    `分析指令：${escapeHtml(options.promptName)}`,
    `正文来源：${escapeHtml(options.bodyKind)}`,
    `生成时间：${escapeHtml(stamp)}`,
  ].join(" ｜ ");
  return (
    ANALYSIS_NOTE_MARK +
    `<p><strong>AI 分析</strong></p>` +
    markdownToHtml(markdown) +
    `<p><em>${footer}</em></p>`
  );
}

/** 在本条目下找已有的分析子笔记 */
async function findAnalysisNote(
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

/**
 * 写入 / 更新这条论文的分析子笔记。
 *
 * 返回的笔记 key 供调用方确认；写入会派发 Notifier modify，所以标记为
 * 插件自身写入，避免 autoSyncOnModify 又排一轮重复同步。
 */
export async function writeAnalysisNote(
  item: Zotero.Item,
  markdown: string,
  options: WriteNoteOptions,
): Promise<{ noteKey: string; created: boolean }> {
  const existing = await findAnalysisNote(item);
  const note = existing || new Zotero.Item("note");
  if (!existing) note.parentID = item.id;
  note.setNote(renderNoteHtml(markdown, options));
  const selfSaveMarker = markSelfSave(String(item.key || ""));
  try {
    await note.saveTx({ notifierData: selfSaveMarker });
  } catch (e) {
    discardSelfSave(String(item.key || ""), selfSaveMarker);
    throw e;
  }
  return {
    noteKey: String(note.key || ""),
    created: !existing,
  };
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
