import { createPaperKnowledgeNote } from "../pko/zoteroNote";
import { getSyncTargetsLabel } from "../../utils/prefs";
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
import {
  runAnalysis,
  type AnalysisSources,
  type AnalysisUsage,
} from "./runner";
import {
  writeAnalysisNote,
  bodyKindLabel,
  approveAnalysisWrite,
  snapshotAnalysisTarget,
  renderCitations,
  countChangedEvidenceAttachments,
} from "./notes";
import {
  probeMarkdownExport,
  resolveExportDirectory,
  resolveExportImagesFolder,
} from "../exportDirectory";
import { exportMarkdown } from "../exportSuite";
import { syncItemWithLock } from "../syncEngine";
import { getString } from "../../utils/locale";
import { injectNativeStyles } from "../../utils/nativeStyles";
import {
  listHostSkills,
  requireHostSkill,
  skillVersionBinding,
  type HostSkill,
} from "./hostSkills";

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
export async function openAnalysisWorkbench(item?: Zotero.Item): Promise<void> {
  if (openWindow && !openWindow.closed) {
    // 仅聚焦：重绘会重置勾选状态并清空日志，用户切回窗口不该丢进度
    if (item && !abortController) {
      const root = topLevelHtml(openWindow);
      if (root) renderWorkbench(openWindow, root, [item]);
    }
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
  if (root) renderWorkbench(win, root, item ? [item] : undefined);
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

function renderWorkbench(
  win: Window,
  root: HTMLElement,
  items = selectedItems(),
): void {
  const doc = win.document;
  root.replaceChildren();

  const rows: WorkbenchRow[] = items.map((item) => ({
    item,
    state: "idle",
    detail: "",
    checked: true,
  }));
  const prompts = loadAnalysisPrompts();
  const hostAgent = (Zotero as any).LLMForZotero?.api?.agent;
  const agentAvailable = typeof hostAgent?.runTurn === "function";
  const defaultPromptId =
    getDefaultAnalysisPrompt()?.id || prompts[0]?.id || "";
  let activePromptId = prompts.some((entry) => entry.id === selectedPromptId)
    ? selectedPromptId
    : defaultPromptId;
  let activeSkillId = "";
  let availableSkills: HostSkill[] = [];
  selectedPromptId = activePromptId;

  const heading = makeHtml(doc, "h2");
  heading.textContent = getString("analysis-workbench-title");
  root.append(heading);

  const help = makeHtml(doc, "p", "zws-help-text");
  help.textContent = getString("analysis-workbench-help");
  root.append(help);

  const bnApi = (Zotero as any).BetterNotes?.api;
  const bnReady = typeof bnApi?.editor?.getEditorInstance === "function";
  const missing = [
    !agentAvailable && "Agent.runTurn",
    typeof hostAgent?.getCapabilities !== "function" && "Agent.getCapabilities",
    typeof hostAgent?.registerTool !== "function" && "Agent.registerTool",
    typeof hostAgent?.unregisterTool !== "function" && "Agent.unregisterTool",
    !bnReady && "Better Notes.getEditorInstance",
    typeof bnApi?.sync?.getNoteStatus !== "function" &&
      "Better Notes.getNoteStatus",
  ].filter(Boolean);
  const status = makeHtml(doc, "p", "zws-help-text");
  status.id = "zws-analysis-capabilities";
  const showStatus = (llmVersion?: string, bnVersion?: string) => {
    status.textContent = [
      `llm-for-zotero ${llmVersion || "版本未知"} · ${agentAvailable ? "就绪" : "Agent 不可用，可选用单轮指令"}`,
      `Better Notes ${bnVersion || "版本未知"} · ${bnReady ? "就绪" : "编辑器接口不可用"}`,
      agentAvailable ? "Agent 运行时跟随宿主" : "单轮运行时",
      "宿主权限档位由宿主管理",
      "笔记文件目录尚未配置",
      missing.length && `缺少 ${missing.join("、")}`,
    ]
      .filter(Boolean)
      .join("｜");
  };
  showStatus();
  root.append(status);
  if (items.length === 1) {
    const evidenceStatus = makeHtml(doc, "p", "zws-help-text");
    evidenceStatus.id = "zws-analysis-evidence-status";
    evidenceStatus.setAttribute("role", "status");
    evidenceStatus.hidden = true;
    root.append(evidenceStatus);
    void countChangedEvidenceAttachments(items[0])
      .then((changed) => {
        if (!changed || !evidenceStatus.isConnected) return;
        evidenceStatus.textContent = getString("analysis-evidence-expired", {
          args: { count: changed },
        });
        evidenceStatus.hidden = false;
      })
      .catch((error) => Zotero.logError(error));
  }

  void (async () => {
    try {
      const { AddonManager } = ChromeUtils.importESModule(
        "resource://gre/modules/AddonManager.sys.mjs",
      );
      const [llm, bn] = await Promise.all([
        AddonManager.getAddonByID("zotero-llm@github.com.yilewang"),
        AddonManager.getAddonByID("Knowledge4Zotero@windingwind.com"),
      ]);
      showStatus(llm?.version, bn?.version);
    } catch {
      // The API probes remain useful when version lookup is unavailable.
    }
  })();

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
    updateSkillVisibility();
  };
  promptSelect.addEventListener("command", updateActivePrompt);
  promptSelect.addEventListener("change", updateActivePrompt);
  const refreshBtn = createXulButton(
    doc,
    getString("analysis-refresh-selection"),
    () => renderWorkbench(win, root),
  );
  toolbar.append(promptLabel, promptSelect);
  let skillSelect: any = null;
  let skillLabel: HTMLElement | null = null;
  const updateSkillVisibility = () => {
    if (!skillSelect || !skillLabel) return;
    const visible =
      prompts.find((entry) => entry.id === activePromptId)?.mode === "agent";
    skillSelect.hidden = !visible;
    skillLabel.hidden = !visible;
  };
  if (agentAvailable) {
    skillLabel = makeHtml(doc, "label", "zws-label");
    skillLabel.textContent = "Agent 技能";
    skillSelect = doc.createXULElement("menulist") as any;
    skillSelect.setAttribute("native", "true");
    skillSelect.setAttribute("class", "zwb-prompt-select");
    const skillPopup = doc.createXULElement("menupopup") as any;
    const emptySkill = doc.createXULElement("menuitem") as any;
    emptySkill.setAttribute("value", "");
    emptySkill.setAttribute("label", "自动选择");
    skillPopup.appendChild(emptySkill);
    skillSelect.appendChild(skillPopup);
    skillSelect.value = "";
    const updateSkill = () => {
      activeSkillId = String(skillSelect.value || "");
    };
    skillSelect.addEventListener("command", updateSkill);
    skillSelect.addEventListener("change", updateSkill);
    toolbar.append(skillLabel, skillSelect);
    updateSkillVisibility();
    void listHostSkills().then((skills) => {
      availableSkills = skills;
      for (const skill of skills) {
        const option = doc.createXULElement("menuitem") as any;
        option.setAttribute("value", skill.id);
        option.setAttribute("label", skill.name || skill.id);
        skillPopup.appendChild(option);
      }
    });
  }
  toolbar.append(refreshBtn);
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
    const skill =
      prompt.mode === "agent"
        ? availableSkills.find((entry) => entry.id === activeSkillId)
        : undefined;
    if (prompt.mode === "agent" && activeSkillId && !skill) {
      appendLog(root, "技能已不可用，请刷新后重新选择");
      return;
    }
    void runQueue(root, targets, prompt, setRunning, skill);
  });
  const stopBtn = createXulButton(doc, getString("analysis-stop"), () => {
    abortController?.abort();
    appendLog(root, getString("analysis-stop-requested"));
  });
  stopBtn.disabled = true;
  const localNoteBtn = createXulButton(
    doc,
    getString("analysis-local-note"),
    () => {
      if (running) return;
      const targets = rows.filter((row) => row.checked);
      if (targets.length !== 1) {
        appendLog(root, getString("analysis-local-note-select-one"));
        return;
      }
      setRunning(true);
      stopBtn.disabled = true;
      void createPaperKnowledgeNote(targets[0].item)
        .then((id) => {
          if (id !== undefined)
            appendLog(root, getString("analysis-local-note-created"));
        })
        .catch((error) => appendLog(root, String(error)))
        .finally(() => setRunning(false));
    },
  );
  localNoteBtn.id = "zws-analysis-local-note";
  actions.append(runBtn, stopBtn, localNoteBtn);
  root.append(actions);

  const log = makeHtml(doc, "div", "zwb-log");
  log.id = "zwb-log";
  root.append(log);

  let running = false;

  const setRunning = (value: boolean) => {
    running = value;
    runBtn.disabled = value;
    localNoteBtn.disabled = value;
    stopBtn.disabled = !value;
    promptSelect.disabled = value;
    if (skillSelect) skillSelect.disabled = value;
    refreshBtn.disabled = value;
  };
}

async function runQueue(
  root: HTMLElement,
  targets: Array<{ row: WorkbenchRow; state: HTMLElement }>,
  prompt: AnalysisPrompt,
  setRunning: (value: boolean) => void,
  skill?: HostSkill,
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
      const binding = skill ? skillVersionBinding(skill) : undefined;
      if (skill) await requireHostSkill(skill.id, binding);
      const outcome = await runAnalysis(entry.row.item, prompt, {
        ...(signal ? { signal } : {}),
        ...(skill ? { skillId: skill.id } : {}),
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
      const action = signal?.aborted
        ? null
        : await approveAnalysis(
            entry.row.item,
            outcome.markdown,
            outcome.quotes,
            outcome.usage,
            outcome.sources,
            signal,
          );
      if (!action || signal?.aborted) {
        entry.row.state = "skipped";
        entry.state.textContent = stateLabel("skipped");
        continue;
      }
      const written = await writeAnalysisNote(
        entry.row.item,
        outcome.markdown,
        {
          approval: action.token,
          validateBeforeWrite: skill
            ? async () => {
                await requireHostSkill(skill.id, binding);
              }
            : undefined,
          signal,
          quotes: outcome.quotes,
          usage: outcome.usage,
          sources: outcome.sources,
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
      if (action.directory) {
        try {
          const name = await exportWrittenAnalysis(
            entry.row.item,
            written.noteKey,
            action.directory,
            action.imagesFolder,
          );
          appendLog(root, getString("analysis-file-saved", { args: { name } }));
        } catch (error) {
          appendLog(
            root,
            getString("analysis-file-failed", {
              args: { error: String(error) },
            }),
          );
        }
      }
      if (action.kind !== "sync") continue;
      // 落进同步链：失败不影响分析本身，只记一行
      try {
        if (action.target !== getSyncTargetsLabel())
          throw new Error("Sync targets changed; review again");
        const result = await syncItemWithLock(entry.row.item);
        if (!result.success) throw new Error(result.error || "Sync failed");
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

async function exportWrittenAnalysis(
  item: Zotero.Item,
  noteKey: string,
  directory: string,
  imagesFolder: string,
): Promise<string> {
  const note = Zotero.Items.getByLibraryAndKey(item.libraryID, noteKey);
  if (!note || note.parentID !== item.id)
    throw new Error("The saved analysis note could not be located");
  const name = `${noteKey}-${Zotero.Utilities.randomString(12)}.md`;
  await exportMarkdown(note, PathUtils.join(directory, name), imagesFolder);
  return name;
}

/** The existing dialog helper keeps generated text inert and requires an explicit action. */
async function approveAnalysis(
  item: Zotero.Item,
  markdown: string,
  quotes?: unknown[],
  usage?: AnalysisUsage,
  sources?: AnalysisSources,
  signal?: AbortSignal,
): Promise<{
  kind: "save" | "sync";
  token: object;
  target: string;
  directory?: string;
  imagesFolder: string;
} | null> {
  const snapshot = await snapshotAnalysisTarget(item);
  const rendered = await renderCitations(
    item,
    markdown,
    quotes,
    true,
    usage,
    sources,
  );
  if (signal?.aborted) return null;
  const target = getSyncTargetsLabel();
  let exportFile = false;
  let directory: string | undefined;
  let imagesFolder = "";
  let exportError = "";
  try {
    const targetDirectory = await resolveExportDirectory();
    imagesFolder = resolveExportImagesFolder();
    await probeMarkdownExport(targetDirectory, imagesFolder);
    directory = targetDirectory;
  } catch (error) {
    exportError = error instanceof Error ? error.message : String(error);
  }
  if (signal?.aborted) return null;
  const data = {
    beforeUnloadCallback: () => {
      const checkbox = dialog.window?.document.getElementById(
        "zws-analysis-export-file",
      ) as HTMLInputElement | null;
      exportFile = Boolean(checkbox?.checked);
    },
  };
  const dialog = new (ztoolkit as any).Dialog(1, 1)
    .addCell(0, 0, {
      tag: "div",
      namespace: "html",
      children: [
        {
          tag: "p",
          namespace: "html",
          properties: { textContent: String(item.getField("title") || "") },
        },
        {
          tag: "pre",
          namespace: "html",
          styles: {
            whiteSpace: "pre-wrap",
            overflowWrap: "anywhere",
            overflow: "auto",
            maxHeight: "min(380px, 65vh)",
            backgroundColor: "Canvas",
            color: "CanvasText",
            border: "1px solid GrayText",
            padding: "0.75em",
          },
          properties: { textContent: rendered, tabIndex: 0 },
        },
        {
          tag: "label",
          namespace: "html",
          children: [
            {
              tag: "input",
              namespace: "html",
              attributes: { id: "zws-analysis-export-file", type: "checkbox" },
              properties: { disabled: !directory },
            },
            {
              tag: "span",
              namespace: "html",
              properties: {
                textContent: directory
                  ? getString("analysis-file-option", { args: { directory } })
                  : `${getString("analysis-file-unavailable")} ${exportError}`,
              },
            },
          ],
        },
      ],
    })
    .addButton(getString("analysis-preview-save"), "save")
    .addButton(`${getString("analysis-preview-sync")} (${target})`, "sync")
    .addButton(getString("analysis-preview-cancel"), "cancel")
    .setDialogData(data);
  dialog.open(getString("analysis-preview-title"), {
    width: 690,
    height: 530,
    centerscreen: true,
    resizable: true,
  });
  const cancelPreview = () => {
    const dialogWindow = (dialog as any).window as Window | undefined;
    dialogWindow?.close();
  };
  signal?.addEventListener("abort", cancelPreview, { once: true });
  try {
    if (signal?.aborted) cancelPreview();
    await dialog.dialogData.unloadLock.promise;
  } finally {
    signal?.removeEventListener("abort", cancelPreview);
  }
  if (signal?.aborted) return null;
  const action = dialog.dialogData._lastButtonId;
  return action === "save" || action === "sync"
    ? {
        kind: action,
        target,
        directory: exportFile ? directory : undefined,
        imagesFolder,
        token: approveAnalysisWrite(item, markdown, snapshot, rendered, true),
      }
    : null;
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
      const action = await approveAnalysis(
        item,
        outcome.markdown,
        outcome.quotes,
        outcome.usage,
        outcome.sources,
      );
      if (!action) continue;
      const written = await writeAnalysisNote(item, outcome.markdown, {
        approval: action.token,
        quotes: outcome.quotes,
        usage: outcome.usage,
        sources: outcome.sources,
        promptName: prompt.name,
        bodyKind: bodyKindLabel(outcome.body.kind),
        elapsedMs: outcome.elapsedMs,
      });
      if (action.directory) {
        try {
          await exportWrittenAnalysis(
            item,
            written.noteKey,
            action.directory,
            action.imagesFolder,
          );
        } catch (error) {
          errors.push(
            getString("analysis-file-failed", {
              args: { error: String(error) },
            }),
          );
        }
      }
      if (action.kind === "sync") {
        if (action.target !== getSyncTargetsLabel())
          throw new Error("Sync targets changed; review again");
        const result = await syncItemWithLock(item);
        if (!result.success) throw new Error(result.error || "Sync failed");
      }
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
