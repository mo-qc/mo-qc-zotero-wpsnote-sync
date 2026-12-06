/**
 * 「AI 论文分析」独立窗口。
 *
 * 三个职责（对齐 llm-for-zotero 的使用习惯）：
 *   1. 批量勾选要处理的论文（默认取主窗口当前选中）
 *   2. 挑选分析指令（设置里维护的 prompt / skill）
 *   3. 看每篇的处理进度，随时停止
 *
 * 执行链路：读正文（MinerU Markdown 优先）→ 套指令 → 模型 → 写子笔记 →
 * 走现有同步链。窗口本身不碰同步，只显示结果。
 */

import { config } from "../../../package.json";
import {
  loadAnalysisPrompts,
  getDefaultAnalysisPrompt,
  type AnalysisPrompt,
} from "./prompts";
import { runAnalysis } from "./runner";
import { writeAnalysisNote, bodyKindLabel } from "./notes";
import { syncItemWithLock } from "../syncEngine";
import { getString } from "../../utils/locale";
import { injectNativeStyles } from "../../utils/nativeStyles";

const WINDOW_ID = "zws-analysis-workbench";
const XHTML_NS = "http://www.w3.org/1999/xhtml";

const WORKBENCH_CSS = `
#zws-analysis-root { font-size: 13px; }
.zwb-toolbar { display: flex; gap: 8px; align-items: center; margin: 10px 0; flex-wrap: wrap; }
.zwb-actions {
  position: sticky;
  bottom: 0;
  z-index: 1;
  padding: 8px 0;
  background: Canvas;
  border-top: 1px solid var(--zws-border);
}
.zwb-list {
  max-height: 320px;
  overflow: auto;
  border: 1px solid var(--zws-border-strong);
  border-radius: 4px;
  padding: 4px;
}
.zwb-row {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 6px 4px;
  border-bottom: 1px solid var(--zws-border);
}
.zwb-row:last-child { border-bottom: none; }
.zwb-row input[type="checkbox"] { flex: 0 0 auto; }
.zwb-title { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.zwb-title strong { overflow: hidden; text-overflow: ellipsis; }
.zwb-sub { color: var(--zws-muted); font-size: 12px; margin-left: 6px; }
.zwb-state { min-width: 5em; text-align: right; font-size: 12px; color: var(--zws-muted); }
.zwb-log {
  margin-top: 12px;
  padding: 8px;
  border: 1px solid var(--zws-border);
  border-radius: 4px;
  background: color-mix(in srgb, CanvasText 5%, Canvas);
  font-family: var(--zws-mono);
  font-size: 11px;
  white-space: pre-wrap;
  max-height: 180px;
  overflow: auto;
}
.zwb-prompt-select { max-width: 320px; }
`;

type RowState = "idle" | "queued" | "running" | "done" | "failed" | "skipped";

interface WorkbenchRow {
  item: Zotero.Item;
  state: RowState;
  detail: string;
  checked: boolean;
}

let openWindow: Window | null = null;
let abortController: { abort: () => void } | null = null;
let selectedPromptId = "";

function topLevelHtml(win: Window): HTMLElement | null {
  return win.document.getElementById("zws-analysis-root") as HTMLElement | null;
}

function makeHtml(doc: Document, tag: string, className?: string): HTMLElement {
  const el = doc.createElementNS(XHTML_NS, tag) as HTMLElement;
  if (className) el.className = className;
  return el;
}

function createXulButton(
  doc: Document,
  label: string,
  onCommand: () => void,
): any {
  const button = doc.createXULElement("button") as any;
  button.setAttribute("native", "true");
  button.setAttribute("label", label);
  button.addEventListener("command", onCommand);
  return button;
}

function selectedItems(): Zotero.Item[] {
  const win = Zotero.getMainWindow();
  const pane = (win as any)?.ZoteroPane;
  const raw =
    (pane?.getSelectedItems?.() as Zotero.Item[] | undefined) ||
    (pane?.getSelectedItems?.(false) as Zotero.Item[] | undefined) ||
    [];
  return (raw || []).filter(
    (item: Zotero.Item) =>
      item && item.isRegularItem && item.isRegularItem() && !item.deleted,
  );
}

function itemSubtitle(item: Zotero.Item): string {
  const year = String(item.getField("year") || "");
  const venue = String(
    item.getField("publicationTitle") ||
      item.getField("proceedingsTitle") ||
      "",
  );
  return [year, venue].filter(Boolean).join(" · ");
}

function stateLabel(state: RowState): string {
  switch (state) {
    case "queued":
      return getString("analysis-state-queued");
    case "running":
      return getString("analysis-state-running");
    case "done":
      return getString("analysis-state-done");
    case "failed":
      return getString("analysis-state-failed");
    case "skipped":
      return getString("analysis-state-skipped");
    default:
      return "";
  }
}

/** 打开（或聚焦）分析工作台窗口。 */
export async function openAnalysisWorkbench(): Promise<void> {
  if (openWindow && !openWindow.closed) {
    // 仅聚焦：重绘会重置勾选状态并清空日志，用户切回窗口不该丢进度
    openWindow.focus();
    return;
  }
  const parent = Zotero.getMainWindow();
  const url = `chrome://${config.addonRef}/content/analysis-workbench.xhtml`;
  const win = parent.openDialog(
    url,
    WINDOW_ID,
    "chrome,dialog=no,resizable,centerscreen,width=780,height=660",
  ) as Window | null;
  if (!win) return;

  await new Promise<void>((resolve) => {
    if (win.document?.readyState === "complete") resolve();
    else win.addEventListener("load", () => resolve(), { once: true });
  });
  injectNativeStyles(win.document);
  // XUL 文档没有 HTML head；把专用样式挂到 documentElement 才会生效。
  const style = win.document.createElementNS(XHTML_NS, "style");
  style.id = "zws-analysis-workbench-styles";
  style.textContent = WORKBENCH_CSS;
  (win.document.documentElement || win.document).appendChild(style);
  openWindow = win;
  win.addEventListener("unload", () => {
    openWindow = null;
    abortController?.abort();
    abortController = null;
  });
  const root = topLevelHtml(win);
  if (root) renderWorkbench(win, root);
}

/**
 * 插件关闭时调用：中止批量队列并关掉工作台窗口，
 * 避免禁用/重载后残留孤儿窗口与在途模型请求。
 */
export function closeAnalysisWorkbench(): void {
  try {
    abortController?.abort();
  } catch (e) {
    ztoolkit.log("Failed to abort analysis queue on shutdown", e);
  }
  abortController = null;
  const win = openWindow;
  openWindow = null;
  try {
    if (win && !win.closed) win.close();
  } catch (e) {
    ztoolkit.log("Failed to close analysis workbench", e);
  }
}

function appendLog(root: HTMLElement, text: string): void {
  const log = root.ownerDocument?.getElementById(
    "zwb-log",
  ) as HTMLElement | null;
  if (!log) return;
  log.textContent = `${log.textContent || ""}${text}\n`;
  log.scrollTop = log.scrollHeight;
}

function renderWorkbench(win: Window, root: HTMLElement): void {
  const doc = win.document;
  root.replaceChildren();

  const rows: WorkbenchRow[] = selectedItems().map((item) => ({
    item,
    state: "idle",
    detail: "",
    checked: true,
  }));
  const prompts = loadAnalysisPrompts();
  const defaultPromptId =
    getDefaultAnalysisPrompt()?.id || prompts[0]?.id || "";
  let activePromptId = prompts.some((entry) => entry.id === selectedPromptId)
    ? selectedPromptId
    : defaultPromptId;
  selectedPromptId = activePromptId;

  const heading = makeHtml(doc, "h2");
  heading.textContent = getString("analysis-workbench-title");
  root.append(heading);

  const help = makeHtml(doc, "p", "zws-help-text");
  help.textContent = getString("analysis-workbench-help");
  root.append(help);

  // ── 指令选择 ──
  const toolbar = makeHtml(doc, "div", "zwb-toolbar");
  const promptLabel = makeHtml(doc, "label", "zws-label");
  promptLabel.textContent = getString("analysis-prompt-label");
  // XUL 文档里的 HTML select 无法可靠展开，改用原生 menulist。
  const promptSelect = doc.createXULElement("menulist") as any;
  promptSelect.setAttribute("id", "zws-analysis-prompt-select");
  promptSelect.setAttribute("native", "true");
  promptSelect.setAttribute("class", "zwb-prompt-select");
  const promptPopup = doc.createXULElement("menupopup") as any;
  for (const prompt of prompts) {
    const option = doc.createXULElement("menuitem") as any;
    option.setAttribute("value", prompt.id);
    option.setAttribute(
      "label",
      `${prompt.name}${prompt.mode === "agent" ? " · Agent" : ""}`,
    );
    promptPopup.appendChild(option);
  }
  promptSelect.appendChild(promptPopup);
  promptSelect.value = activePromptId;
  const updateActivePrompt = () => {
    const value = String(promptSelect.value || "");
    if (!prompts.some((entry) => entry.id === value)) return;
    activePromptId = value;
    selectedPromptId = value;
  };
  promptSelect.addEventListener("command", updateActivePrompt);
  promptSelect.addEventListener("change", updateActivePrompt);
  const refreshBtn = createXulButton(
    doc,
    getString("analysis-refresh-selection"),
    () => renderWorkbench(win, root),
  );
  toolbar.append(promptLabel, promptSelect, refreshBtn);
  root.append(toolbar);

  // ── 论文列表 ──
  const list = makeHtml(doc, "div", "zwb-list");
  if (!rows.length) {
    const empty = makeHtml(doc, "p", "zws-help-text");
    empty.textContent = getString("analysis-workbench-empty");
    list.append(empty);
  }
  const rowEls: Array<{ row: WorkbenchRow; state: HTMLElement }> = [];
  for (const row of rows) {
    const line = makeHtml(doc, "div", "zwb-row");
    // XUL checkbox 没有 label 时尺寸为 0；这里保留 HTML checkbox 以确保可见可点。
    const check = makeHtml(doc, "input") as HTMLInputElement;
    check.type = "checkbox";
    check.checked = row.checked;
    check.addEventListener("change", () => {
      row.checked = check.checked;
    });

    const title = makeHtml(doc, "div", "zwb-title");
    const strong = makeHtml(doc, "strong");
    strong.textContent = String(row.item.getField("title") || "（未命名）");
    const sub = makeHtml(doc, "span", "zwb-sub");
    sub.textContent = itemSubtitle(row.item);
    title.append(strong, sub);

    const state = makeHtml(doc, "div", "zwb-state");
    state.textContent = stateLabel(row.state);
    line.append(check, title, state);
    list.append(line);
    rowEls.push({ row, state });
  }
  root.append(list);

  // ── 操作按钮 ──
  const actions = makeHtml(doc, "div", "zwb-toolbar zwb-actions");
  const runBtn = createXulButton(doc, getString("analysis-run"), () => {
    if (running) return;
    const prompt = prompts.find((entry) => entry.id === activePromptId);
    if (!prompt) {
      appendLog(root, getString("analysis-no-prompt"));
      return;
    }
    const targets = rowEls.filter(
      (entry) => entry.row.checked && entry.row.state !== "done",
    );
    if (!targets.length) {
      appendLog(root, getString("analysis-nothing-selected"));
      return;
    }
    void runQueue(root, targets, prompt, setRunning);
  });
  const stopBtn = createXulButton(doc, getString("analysis-stop"), () => {
    abortController?.abort();
    appendLog(root, getString("analysis-stop-requested"));
  });
  stopBtn.disabled = true;
  actions.append(runBtn, stopBtn);
  root.append(actions);

  const log = makeHtml(doc, "div", "zwb-log");
  log.id = "zwb-log";
  root.append(log);

  let running = false;

  const setRunning = (value: boolean) => {
    running = value;
    runBtn.disabled = value;
    stopBtn.disabled = !value;
    promptSelect.disabled = value;
    refreshBtn.disabled = value;
  };
}

async function runQueue(
  root: HTMLElement,
  targets: Array<{ row: WorkbenchRow; state: HTMLElement }>,
  prompt: AnalysisPrompt,
  setRunning: (value: boolean) => void,
): Promise<void> {
  setRunning(true);
  const Ctor =
    (Zotero.getMainWindow() as any)?.AbortController ||
    (globalThis as any).AbortController;
  abortController = Ctor ? new Ctor() : { abort: () => undefined };
  const signal = (abortController as any).signal as AbortSignal | undefined;

  appendLog(
    root,
    getString("analysis-batch-start", {
      args: { n: targets.length, name: prompt.name },
    }),
  );

  for (const entry of targets) {
    if (signal?.aborted) {
      entry.row.state = "skipped";
      entry.state.textContent = stateLabel("skipped");
      continue;
    }
    const title = String(entry.row.item.getField("title") || "").slice(0, 40);
    entry.row.state = "running";
    entry.state.textContent = stateLabel("running");
    appendLog(root, getString("analysis-item-start", { args: { title } }));

    try {
      const outcome = await runAnalysis(entry.row.item, prompt, {
        ...(signal ? { signal } : {}),
        onProgress: (message) => appendLog(root, `  ${message}`),
      });
      if (!outcome.ok) {
        entry.row.state = "failed";
        entry.state.textContent = stateLabel("failed");
        appendLog(
          root,
          getString("analysis-item-failed", {
            args: { title, error: outcome.error || "" },
          }),
        );
        continue;
      }
      const written = await writeAnalysisNote(
        entry.row.item,
        outcome.markdown,
        {
          promptName: prompt.name,
          bodyKind: bodyKindLabel(outcome.body.kind),
          elapsedMs: outcome.elapsedMs,
        },
      );
      entry.row.state = "done";
      entry.state.textContent = stateLabel("done");
      appendLog(
        root,
        getString("analysis-item-done", {
          args: {
            title,
            kind: bodyKindLabel(outcome.body.kind),
            seconds: Math.round(outcome.elapsedMs / 1000),
            note: written.created ? "new" : "updated",
          },
        }),
      );
      // 落进同步链：失败不影响分析本身，只记一行
      try {
        await syncItemWithLock(entry.row.item);
        appendLog(root, getString("analysis-item-synced", { args: { title } }));
      } catch (syncError) {
        appendLog(
          root,
          getString("analysis-item-sync-failed", {
            args: {
              title,
              error: String((syncError as any)?.message || syncError).slice(
                0,
                80,
              ),
            },
          }),
        );
      }
    } catch (error) {
      entry.row.state = "failed";
      entry.state.textContent = stateLabel("failed");
      appendLog(
        root,
        getString("analysis-item-failed", {
          args: {
            title,
            error: String((error as any)?.message || error).slice(0, 120),
          },
        }),
      );
    }
  }

  abortController = null;
  setRunning(false);
  appendLog(root, getString("analysis-batch-finished"));
}

/** 供右键快捷方式：用默认指令跑单篇，结果写子笔记并同步。 */
export async function analyzeItemsQuick(
  items: Zotero.Item[],
): Promise<{ ok: number; failed: number; errors: string[] }> {
  const prompt = getDefaultAnalysisPrompt();
  if (!prompt) {
    return {
      ok: 0,
      failed: items.length,
      errors: [getString("analysis-no-default-prompt")],
    };
  }
  let ok = 0;
  let failed = 0;
  const errors: string[] = [];
  for (const item of items) {
    try {
      const outcome = await runAnalysis(item, prompt);
      if (!outcome.ok) {
        failed += 1;
        errors.push(
          `${String(item.getField("title") || "").slice(0, 30)}: ${outcome.error}`,
        );
        continue;
      }
      await writeAnalysisNote(item, outcome.markdown, {
        promptName: prompt.name,
        bodyKind: bodyKindLabel(outcome.body.kind),
        elapsedMs: outcome.elapsedMs,
      });
      await syncItemWithLock(item).catch(() => undefined);
      ok += 1;
    } catch (error) {
      failed += 1;
      errors.push(
        `${String(item.getField("title") || "").slice(0, 30)}: ${String(
          (error as any)?.message || error,
        ).slice(0, 80)}`,
      );
    }
  }
  return { ok, failed, errors };
}
