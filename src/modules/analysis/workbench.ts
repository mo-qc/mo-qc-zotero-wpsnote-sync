import { showResults } from "../ui/dialogs";
import { showOperationStatus } from "../ui/operationNotice";
import { trackQuietPreview } from "../ui/quietMode";
import {
  persistApprovedComposeTree,
  prepareAnalysisDistribution,
  prepareReadOnlyPaperKnowledge,
  recordPaperAnalysis,
} from "../pko";
import { composeBinding } from "../ui/readingPreviewController";
import {
  assertCommit,
  assertActiveApproval,
  authorizeRemoteReview,
  type AnalysisPreview,
  consumePreview,
  savePreview,
  type ComposePreviewBinding,
} from "./previewStore";
import {
  bindUiAction,
  dispatchAction,
  type UiOperation,
} from "../ui/dispatcher";
import {
  approvalMetadataCell,
  bindPreviewEscape,
  openReadingPreview,
} from "../ui/previewWindow";
import { prepareRemoteLayoutPayload } from "../pko/layout/payload";
import { getSyncTargets, getSyncTargetsLabel } from "../../utils/prefs";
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
import {
  captureAnalysisSyncTarget,
  resolveAnalysisCraftTarget,
  resolveAnalysisWpsTarget,
  syncItemWithLock,
} from "../syncEngine";
import { getCraftMappedEntry } from "../syncMapping";
import { getCraftClient } from "../craftClient";
import { bindRemoteTarget } from "../pko/layout/payload";
import { getCraftConfig } from "../../utils/prefs";
import { getString } from "../../utils/locale";
import { injectNativeStyles } from "../../utils/nativeStyles";
import {
  listHostSkills,
  requireHostSkill,
  skillVersionBinding,
  type HostSkill,
} from "./hostSkills";

const WINDOW_ID = "zws-analysis-workbench";
const STAGE_LABELS = [
  "analysis-stage-read",
  "analysis-stage-structure",
  "analysis-stage-evidence",
  "analysis-stage-compose",
  "analysis-stage-preview",
  "analysis-stage-distribute",
  "analysis-stage-readback",
  "analysis-stage-review",
] as const;
const XHTML_NS = "http://www.w3.org/1999/xhtml";

const WORKBENCH_CSS = `
#zws-analysis-root { font-size: 13px; }
.zwb-toolbar { display: flex; gap: 8px; align-items: center; margin: 10px 0; flex-wrap: wrap; }
.zwb-phase[aria-current="step"] { font-weight: bold; text-decoration: underline; }
.zwb-phase-failed { outline: 1px solid currentColor; }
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

let abortController: AbortController | null = null;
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
  if (!addon.data.alive) return;
  const ui = addon.data.ui;
  const openWindow = ui.analysisWorkbench;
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

  // openDialog 会先返回 about:blank，再导航到工作台文档；首次导航的
  // unload 不能当成用户关闭，否则窗口会打开却从注册表消失。
  ui.analysisWorkbench = win;
  await new Promise<void>((resolve) => {
    let settled = false;
    const finish = () => {
      if (settled) return;
      settled = true;
      win.removeEventListener("load", loaded);
      win.removeEventListener("unload", unloaded);
      resolve();
    };
    const loaded = () => {
      if (
        String(win.document?.location?.href || "").endsWith(
          "analysis-workbench.xhtml",
        )
      ) {
        finish();
      }
    };
    const unloaded = () => {
      if (win.closed) finish();
    };
    win.addEventListener("load", loaded);
    win.addEventListener("unload", unloaded);
    if (
      win.document?.readyState === "complete" &&
      String(win.document.location?.href || "").endsWith(
        "analysis-workbench.xhtml",
      )
    ) {
      finish();
    }
  });
  if (win.closed && ui.analysisWorkbench === win) {
    delete ui.analysisWorkbench;
  }
  if (!addon.data.alive || win.closed || ui.analysisWorkbench !== win) return;
  win.addEventListener(
    "unload",
    () => {
      if (ui.analysisWorkbench !== win) return;
      delete ui.analysisWorkbench;
      abortController?.abort();
      abortController = null;
    },
    { once: true },
  );
  injectNativeStyles(win.document);
  // XUL 文档没有 HTML head；把专用样式挂到 documentElement 才会生效。
  const style = win.document.createElementNS(XHTML_NS, "style");
  style.id = "zws-analysis-workbench-styles";
  style.textContent = WORKBENCH_CSS;
  (win.document.documentElement || win.document).appendChild(style);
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
  const win = addon.data.ui.analysisWorkbench;
  delete addon.data.ui.analysisWorkbench;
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
  const progress = makeHtml(doc, "p", "zws-help-text");
  progress.id = "zws-analysis-phase";
  progress.setAttribute("role", "status");
  root.append(progress);
  const phases = makeHtml(doc, "ol", "zwb-toolbar");
  phases.id = "zws-analysis-phases";
  for (const key of STAGE_LABELS) {
    const chip = makeHtml(doc, "li", "zwb-phase");
    const button = makeHtml(doc, "button");
    button.setAttribute("type", "button");
    button.setAttribute("disabled", "true");
    button.setAttribute("aria-controls", "zws-analysis-stage-artifact");
    button.textContent = getString(key);
    chip.append(button);
    phases.append(chip);
  }
  root.append(phases);
  const artifact = makeHtml(doc, "pre", "zws-help-text");
  artifact.id = "zws-analysis-stage-artifact";
  artifact.hidden = true;
  artifact.style.whiteSpace = "pre-wrap";
  artifact.style.maxHeight = "16em";
  artifact.style.overflow = "auto";
  artifact.setAttribute("tabindex", "0");
  root.append(artifact);
  for (const target of ["zotero", "wps", "craft"] as const) {
    const line = makeHtml(doc, "p", "zws-help-text");
    line.id = `zws-distribution-${target}`;
    line.setAttribute("role", "status");
    root.append(line);
  }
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
  const runBtn = createXulButton(
    doc,
    getString("analysis-run"),
    bindUiAction("generate", () => {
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
    }),
  );
  const stopBtn = createXulButton(doc, getString("analysis-stop"), () => {
    abortController?.abort();
    appendLog(root, getString("analysis-stop-requested"));
  });
  stopBtn.disabled = true;
  const localNoteBtn = createXulButton(
    doc,
    getString("analysis-local-note"),
    bindUiAction("preview", () => {
      if (running) return;
      const targets = rows.filter((row) => row.checked);
      if (targets.length !== 1) {
        appendLog(root, getString("analysis-local-note-select-one"));
        return;
      }
      setRunning(true);
      stopBtn.disabled = true;
      void openReadingPreview(targets[0].item)
        .then((written) => {
          if (written)
            appendLog(root, getString("analysis-local-note-created"));
        })
        .catch(() => {
          if (root.isConnected) showOperationStatus(win, "failed");
        })
        .finally(() => setRunning(false));
    }),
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
  const progress = root.querySelector("#zws-analysis-phase");
  const chips = root.querySelectorAll("#zws-analysis-phases > li");
  const artifact = root.querySelector<HTMLElement>(
    "#zws-analysis-stage-artifact",
  );
  function setStageArtifact(stage: number, read?: () => string) {
    const button = chips[stage - 1]?.querySelector("button");
    if (!button || !artifact) return;
    button.disabled = !read;
    button.onclick = read
      ? () => {
          artifact.textContent = read();
          artifact.hidden = false;
        }
      : null;
  }
  function clearStageArtifacts() {
    for (let index = 1; index <= chips.length; index++) setStageArtifact(index);
    if (artifact) {
      artifact.hidden = true;
      artifact.textContent = "";
    }
  }
  let lastStage = 0;
  function markStage(stage: number, failed = false) {
    chips.forEach((chip: Element, index: number) => {
      if (index + 1 === stage) chip.setAttribute("aria-current", "step");
      else chip.removeAttribute("aria-current");
      chip.classList.toggle("zwb-phase-failed", failed && index + 1 === stage);
    });
  }
  function advance(
    operation: UiOperation,
    action: Parameters<typeof dispatchAction>[1],
  ) {
    if (!dispatchAction(operation, action)) return false;
    const stage = (
      {
        ingesting: 1,
        structuring: 2,
        understanding: 3,
        composing: 4,
        previewing: 5,
        "awaiting-approval": 5,
        distributing: 6,
        "reading-back": 7,
        "candidate-review": 8,
        finalizing: 8,
      } as Partial<Record<UiOperation["phase"], number>>
    )[operation.phase];
    if (stage) lastStage = stage;
    if (!progress || !root.isConnected) return true;
    if (operation.phase === "selecting") lastStage = 0;
    markStage(
      operation.phase === "failed" ? lastStage : (stage ?? 0),
      operation.phase === "failed",
    );
    progress.textContent =
      operation.phase === "failed"
        ? getString("analysis-phase-failed", { args: { stage: lastStage } })
        : stage
          ? getString("analysis-phase-number", {
              args: {
                stage,
                name: getString(STAGE_LABELS[stage - 1]),
              },
            })
          : operation.phase === "done"
            ? getString("analysis-operation-done")
            : "";
    return true;
  }
  const reportFailure = () => {
    const win = root.ownerDocument?.defaultView;
    if (win && root.isConnected && addon.data.alive)
      showOperationStatus(win, "failed");
  };
  const registry = addon.data.ui.operations;
  const controller = registry.begin();
  if (!controller) return;
  abortController = controller;
  const { signal } = controller;
  setRunning(true);
  try {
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

      for (const line of root.querySelectorAll("[id^=zws-distribution-]"))
        line.textContent = "";
      const local = root.querySelector("#zws-distribution-zotero");
      let localWriting = false;
      let previewId: string | undefined;
      const operation: UiOperation = { phase: "idle", controller };
      try {
        clearStageArtifacts();
        advance(operation, { to: "selecting" });
        advance(operation, { to: "ingesting" });
        const binding = skill ? skillVersionBinding(skill) : undefined;
        if (skill) await requireHostSkill(skill.id, binding);
        if (signal.aborted) break;
        const prepared = await prepareReadOnlyPaperKnowledge(entry.row.item);
        if (!advance(operation, { to: "structuring" })) break;
        setStageArtifact(1, () =>
          getString(
            prepared.pko.sourceMode === "mineru"
              ? "analysis-artifact-mineru"
              : "analysis-artifact-synthetic",
          ),
        );
        setStageArtifact(2, () =>
          prepared.pko.sections.map((section) => section.heading).join("\n"),
        );
        advance(operation, { to: "understanding" });
        const outcome = await runAnalysis(entry.row.item, prompt, {
          ...(signal ? { signal } : {}),
          ...(skill ? { skillId: skill.id } : {}),
          onProgress: (message) => {
            if (!signal.aborted && root.isConnected)
              appendLog(root, `  ${message}`);
          },
        });
        if (signal.aborted) break;
        if (!outcome.ok) {
          advance(operation, { to: "failed" });
          reportFailure();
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
        advance(operation, { to: "composing" });
        const item = entry.row.item;
        const { tree, preview, remote } = await createApprovalPreview(
          item,
          prepared.pko,
          outcome,
        );
        previewId = preview.id;
        if (signal.aborted || !root.isConnected) break;
        setStageArtifact(3, () => outcome.markdown);
        setStageArtifact(4, () =>
          tree.slots.map((slot) => slot.heading).join("\n"),
        );
        setStageArtifact(5, () => preview.markdown);
        if (!advance(operation, { to: "previewing" })) break;
        const action = await approveAnalysis(
          item,
          preview.markdown,
          preview.quotes,
          preview.usage,
          preview.sources,
          signal,
          async () => {
            if (!advance(operation, { to: "awaiting-approval" })) return;
            const current = await prepareDistributionReview(
              item,
              prepared.pko,
              outcome,
            );
            return assertCommit(preview.id, {
              libraryID: item.libraryID,
              itemIds: [item.id],
              compose: current.binding,
              commitDigest: preview.commitDigest,
            });
          },
          preview.compose,
          composeBinding(prepared.preview),
          tree.findingStates,
          remote,
          tree,
        );
        if (signal.aborted) break;
        if (!action) {
          advance(operation, { to: "idle" });
          entry.row.state = "skipped";
          entry.state.textContent = stateLabel("skipped");
          continue;
        }
        if (
          !advance(operation, {
            to: "distributing",
            approval: action.token,
          })
        )
          break;
        localWriting = true;
        if (local)
          local.textContent = `Zotero · ${getString("analysis-stage-distribute")}`;
        const written = await writeAnalysisNote(
          entry.row.item,
          preview.markdown,
          {
            approval: action.token,
            validateAtCommit: action.validateLocalApproval,
            validateBeforeWrite: skill
              ? async () => {
                  await requireHostSkill(skill.id, binding);
                }
              : undefined,
            signal,
            quotes: preview.quotes,
            usage: preview.usage,
            sources: preview.sources,
            promptName: prompt.name,
            bodyKind: bodyKindLabel(outcome.body.kind),
            elapsedMs: outcome.elapsedMs,
          },
        );
        localWriting = false;
        if (signal.aborted) break;
        if (local && root.isConnected)
          local.textContent = `Zotero · ${getString("analysis-operation-done")}`;
        await indexApprovedAnalysis(entry.row.item, prepared, outcome, {
          skillId: skill?.id,
          skillVersion: binding,
        });
        if (signal.aborted) break;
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
              signal,
            );
            appendLog(
              root,
              getString("analysis-file-saved", { args: { name } }),
            );
          } catch (error) {
            appendLog(
              root,
              getString("analysis-file-failed", {
                args: { error: String(error) },
              }),
            );
          }
        }
        if (signal.aborted) break;
        if (action.kind !== "sync") {
          advance(operation, { to: "done" });
          continue;
        }
        // 落进同步链：失败不影响分析本身，只记一行
        let syncReported = false;
        try {
          if (action.target !== getSyncTargetsLabel())
            throw new Error("Sync targets changed; review again");
          const result = await syncItemWithLock(entry.row.item, {
            signal,
            remoteReview: action.remoteReview,
            onTargetProgress(target, stage) {
              if (signal.aborted || !root.isConnected) return;
              const line = root.querySelector(`#zws-distribution-${target}`);
              const label = {
                running: "analysis-stage-distribute",
                done: "analysis-operation-done",
                failed: "analysis-operation-error",
                partial: "analysis-distribution-partial",
              } as const;
              if (line)
                line.textContent = `${target === "wps" ? "WPS" : "Craft"} · ${getString(label[stage])}`;
            },
          });
          const win = root.ownerDocument?.defaultView;
          if (win && root.isConnected && !signal.aborted) {
            showResults([result], win);
            syncReported = true;
          }
          if (!result.success) throw new Error(result.error || "Sync failed");
          appendLog(
            root,
            getString("analysis-item-synced", { args: { title } }),
          );
        } catch (syncError) {
          if (signal.aborted) break;
          advance(operation, { to: "failed" });
          if (!syncReported) reportFailure();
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
          continue;
        }
        if (!advance(operation, { to: "done" })) break;
      } catch (error) {
        if (signal.aborted) break;
        if (localWriting && local && root.isConnected)
          local.textContent = `Zotero · ${getString("analysis-operation-error")}`;
        advance(operation, { to: "failed" });
        reportFailure();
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
      } finally {
        if (previewId) consumePreview(previewId);
      }
    }
  } finally {
    registry.finish(controller);
    if (abortController === controller) {
      abortController = null;
      if (signal.aborted) {
        clearStageArtifacts();
        markStage(0);
        if (progress && root.isConnected)
          progress.textContent = getString("analysis-stop-requested");
        for (const { row, state } of targets) {
          if (
            row.state !== "running" &&
            row.state !== "queued" &&
            row.state !== "idle"
          )
            continue;
          row.state = "skipped";
          state.textContent = stateLabel("skipped");
        }
      }
      setRunning(false);
      appendLog(root, getString("analysis-batch-finished"));
    }
  }
}

async function exportWrittenAnalysis(
  item: Zotero.Item,
  noteKey: string,
  directory: string,
  imagesFolder: string,
  signal: AbortSignal,
): Promise<string> {
  if (signal.aborted) throw new Error("Analysis cancelled");
  await probeMarkdownExport(directory, imagesFolder);
  if (signal.aborted) throw new Error("Analysis cancelled");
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
  quotes: unknown[] | undefined,
  usage: AnalysisUsage | undefined,
  sources: AnalysisSources | undefined,
  signal: AbortSignal,
  validateApproval: () => Promise<AnalysisPreview | undefined>,
  approval?: ComposePreviewBinding,
  baseline?: ComposePreviewBinding,
  findingStates?: import("../../types/pko").ComposeTree["findingStates"],
  remote: Awaited<ReturnType<typeof prepareDistributionReview>>["remote"] = [],
  composeTree?: import("../../types/pko").ComposeTree,
): Promise<{
  kind: "save" | "sync";
  token: object;
  validateLocalApproval: () => void;
  remoteReview?: object;
  target: string;
  directory?: string;
  imagesFolder: string;
} | null> {
  const snapshot = await snapshotAnalysisTarget(item);
  if (signal.aborted) return null;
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
    directory = targetDirectory;
  } catch (error) {
    exportError = error instanceof Error ? error.message : String(error);
  }
  if (signal?.aborted) return null;
  const assertReviewedTargets = (only?: "craft" | "wps") => {
    for (const { surface, targetId } of remote) {
      if (only && only !== surface) continue;
      const current =
        surface === "craft"
          ? resolveAnalysisCraftTarget(item)
          : resolveAnalysisWpsTarget(item);
      if ((current ?? "") !== (targetId ?? ""))
        throw new Error("Remote sync destination changed; review again");
    }
  };
  const validateRemoteTarget = remote.length
    ? await (async () => {
        assertReviewedTargets();
        const validate = await captureAnalysisSyncTarget(item, signal);
        assertReviewedTargets();
        return validate;
      })().catch(() => undefined)
    : undefined;
  const validateTarget = validateRemoteTarget
    ? async (surface?: "craft" | "wps") => {
        assertReviewedTargets(surface);
        await validateRemoteTarget(surface);
        assertReviewedTargets(surface);
      }
    : undefined;
  let craftTargetLabel = "未指定";
  const craftTargetId = resolveAnalysisCraftTarget(item);
  if (craftTargetId) {
    try {
      const config = getCraftConfig();
      if (config.link && config.token) {
        const documents = await getCraftClient(
          config.link,
          config.token,
          signal,
        ).listDocuments({ fetchMetadata: true });
        const match = documents.items.find(
          (document) => document.id === craftTargetId,
        );
        craftTargetLabel = match?.title
          ? `${match.title} · ${craftTargetId}`
          : craftTargetId;
      } else craftTargetLabel = craftTargetId;
    } catch {
      craftTargetLabel = `${craftTargetId}（标题暂不可读）`;
    }
  }
  if (signal.aborted) return null;
  let remoteMounted = false;
  const data = {
    beforeUnloadCallback: () => {
      const checkbox = dialog.window?.document.getElementById(
        "zws-analysis-export-file",
      ) as HTMLInputElement | null;
      exportFile = Boolean(checkbox?.checked);
      const doc = dialog.window?.document;
      remoteMounted = remote.every(({ surface, body }) => {
        const node = doc?.getElementById(`zws-analysis-review-${surface}`);
        return node?.isConnected && node.textContent === body;
      });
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
        ...(approval
          ? [approvalMetadataCell(approval, baseline, findingStates)]
          : []),
        {
          tag: "p",
          namespace: "html",
          id: "zws-analysis-craft-target",
          properties: { textContent: `Craft 目标 · ${craftTargetLabel}` },
        },
        {
          tag: "pre",
          namespace: "html",
          styles: {
            whiteSpace: "pre-wrap",
            overflowWrap: "anywhere",
            overflow: "auto",
            maxHeight: approval ? "min(250px, 42vh)" : "min(380px, 65vh)",
            backgroundColor: "Canvas",
            color: "CanvasText",
            border: "1px solid GrayText",
            padding: "0.75em",
          },
          properties: { textContent: rendered, tabIndex: 0 },
        },
        ...remote.map(({ surface, body }) => ({
          tag: "details",
          namespace: "html",
          attributes: { open: "" },
          children: [
            {
              tag: "summary",
              namespace: "html",
              properties: {
                textContent:
                  surface === "craft"
                    ? "Craft (Markdown draft)"
                    : "WPS (XML draft)",
              },
            },
            {
              tag: "pre",
              namespace: "html",
              attributes: { id: `zws-analysis-review-${surface}` },
              styles: {
                whiteSpace: "pre-wrap",
                overflow: "auto",
                maxHeight: "30vh",
              },
              properties: { textContent: body },
            },
          ],
        })),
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
    .addButton(getString("analysis-preview-save"), "save");
  if (validateTarget)
    dialog.addButton(
      `${getString("analysis-preview-sync")} (${target})`,
      "sync",
    );
  dialog
    .addButton(getString("analysis-preview-cancel"), "cancel")
    .setDialogData(data);
  dialog.open(getString("analysis-preview-title"), {
    width: 690,
    height: 530,
    centerscreen: true,
    resizable: true,
  });
  if (dialog.window) {
    trackQuietPreview(dialog.window);
    bindPreviewEscape(dialog.window);
  }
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
  if (action === "sync" && !remoteMounted) return null;
  const approved =
    action === "save" || action === "sync"
      ? await validateApproval()
      : undefined;
  if (!approved) return null;
  const remoteReview =
    action === "sync"
      ? authorizeRemoteReview(
          approved,
          item,
          remote,
          validateTarget,
          approved.compose?.remoteTargetIds,
          composeTree,
        )
      : undefined;
  if (signal?.aborted) return null;
  return action === "save" || action === "sync"
    ? {
        kind: action,
        validateLocalApproval: () => assertActiveApproval(approved),
        remoteReview,
        target,
        directory: exportFile ? directory : undefined,
        imagesFolder,
        token: approveAnalysisWrite(item, markdown, snapshot, rendered, true),
      }
    : null;
}

async function indexApprovedAnalysis(
  item: Zotero.Item,
  prepared: Awaited<ReturnType<typeof prepareReadOnlyPaperKnowledge>>,
  outcome: Parameters<typeof recordPaperAnalysis>[2],
  binding?: Parameters<typeof recordPaperAnalysis>[3],
) {
  try {
    await recordPaperAnalysis(item, prepared.pko, outcome, binding);
  } catch (error) {
    ztoolkit.log("PKO analysis indexing failed", error);
  }
}

async function prepareDistributionReview(
  ...args: Parameters<typeof prepareAnalysisDistribution>
) {
  const { tree, plan } = await prepareAnalysisDistribution(...args);
  const remote = await Promise.all(
    getSyncTargets().map(async (target) => {
      const body = await prepareRemoteLayoutPayload(plan, target);
      const id =
        target === "craft"
          ? resolveAnalysisCraftTarget(args[0])
          : resolveAnalysisWpsTarget(args[0]);
      return bindRemoteTarget(body, id ?? "");
    }),
  );
  const remoteLayoutDigests = Object.fromEntries(
    remote.map(({ surface, digest }) => [surface, digest]),
  );
  const remoteTargetIds = Object.fromEntries(
    remote.map(({ surface, targetId }) => [surface, targetId]),
  );
  return {
    tree,
    remote,
    binding: { ...composeBinding(tree), remoteLayoutDigests, remoteTargetIds },
  };
}

async function createApprovalPreview(
  ...args: Parameters<typeof prepareAnalysisDistribution>
) {
  const [item] = args;
  const { tree, remote, binding } = await prepareDistributionReview(...args);
  const preview = await savePreview({
    libraryID: item.libraryID,
    itemIds: [item.id],
    compose: binding,
    markdown: tree.slots
      .map((slot) => `## ${slot.heading}\n\n${slot.rendered}`)
      .join("\n\n"),
    quotes: tree.quoteCitations ?? [],
    usage: args[2].usage,
    sources: args[2].sources,
  });
  return { tree, preview, remote };
}

/** 供右键快捷方式：用默认指令跑单篇，结果写子笔记并同步。 */
export async function analyzeItemsQuick(
  items: Zotero.Item[],
  mode?: AnalysisPrompt["mode"],
): Promise<{
  ok: number;
  failed: number;
  errors: string[];
  syncResults?: import("../syncTypes").SyncResult[];
}> {
  const configured = getDefaultAnalysisPrompt();
  const prompt = configured && mode ? { ...configured, mode } : configured;
  if (!prompt) {
    return {
      ok: 0,
      failed: items.length,
      errors: [getString("analysis-no-default-prompt")],
    };
  }
  let ok = 0;
  let failed = 0;
  const syncResults: import("../syncTypes").SyncResult[] = [];
  const errors: string[] = [];
  const registry = addon.data.ui.operations;
  const controller = registry.begin();
  if (!controller) return { ok, failed, errors };
  const { signal } = controller;
  try {
    for (const item of items) {
      if (signal.aborted) break;
      const operation: UiOperation = { phase: "idle", controller };
      let previewId: string | undefined;
      try {
        dispatchAction(operation, { to: "selecting" });
        dispatchAction(operation, { to: "ingesting" });
        const prepared = await prepareReadOnlyPaperKnowledge(item);
        if (!dispatchAction(operation, { to: "structuring" })) break;
        if (!dispatchAction(operation, { to: "understanding" })) break;
        const outcome = await runAnalysis(item, prompt, { signal });
        if (signal.aborted) break;
        if (!outcome.ok) {
          dispatchAction(operation, { to: "failed" });
          failed += 1;
          errors.push(
            `${String(item.getField("title") || "").slice(0, 30)}: ${outcome.error}`,
          );
          continue;
        }
        dispatchAction(operation, { to: "composing" });
        const { tree, preview, remote } = await createApprovalPreview(
          item,
          prepared.pko,
          outcome,
        );
        previewId = preview.id;
        if (!dispatchAction(operation, { to: "previewing" })) break;
        const action = await approveAnalysis(
          item,
          preview.markdown,
          preview.quotes,
          preview.usage,
          preview.sources,
          signal,
          async () => {
            dispatchAction(operation, { to: "awaiting-approval" });
            const current = await prepareDistributionReview(
              item,
              prepared.pko,
              outcome,
            );
            return assertCommit(preview.id, {
              libraryID: item.libraryID,
              itemIds: [item.id],
              compose: current.binding,
              commitDigest: preview.commitDigest,
            });
          },
          preview.compose,
          composeBinding(prepared.preview),
          tree.findingStates,
          remote,
          tree,
        );
        if (signal.aborted) break;
        if (!action) {
          dispatchAction(operation, { to: "idle" });
          continue;
        }
        if (
          !dispatchAction(operation, {
            to: "distributing",
            approval: action.token,
          })
        )
          break;
        const written = await writeAnalysisNote(item, preview.markdown, {
          approval: action.token,
          validateAtCommit: action.validateLocalApproval,
          signal,
          quotes: preview.quotes,
          usage: preview.usage,
          sources: preview.sources,
          promptName: prompt.name,
          bodyKind: bodyKindLabel(outcome.body.kind),
          elapsedMs: outcome.elapsedMs,
        });
        if (signal.aborted) break;
        await indexApprovedAnalysis(item, prepared, outcome);
        if (signal.aborted) break;
        if (action.kind === "sync") {
          const approvedTree = await prepareAnalysisDistribution(
            item,
            prepared.pko,
            outcome,
          );
          if (approvedTree.tree.payloadDigest !== tree.payloadDigest)
            throw new Error("Approved ComposeTree changed; review again");
          await persistApprovedComposeTree(tree.pkoId, approvedTree.tree);
        }
        if (action.directory) {
          try {
            await exportWrittenAnalysis(
              item,
              written.noteKey,
              action.directory,
              action.imagesFolder,
              signal,
            );
          } catch (error) {
            errors.push(
              getString("analysis-file-failed", {
                args: { error: String(error) },
              }),
            );
          }
        }
        if (signal.aborted) break;
        if (action.kind === "sync") {
          if (action.target !== getSyncTargetsLabel())
            throw new Error("Sync targets changed; review again");
          const result = await syncItemWithLock(item, {
            signal,
            remoteReview: action.remoteReview,
          });
          if (!signal.aborted) syncResults.push(result);
          if (!result.success) throw new Error(result.error || "Sync failed");
        }
        if (!dispatchAction(operation, { to: "done" })) break;
        ok += 1;
      } catch (error) {
        if (signal.aborted) break;
        dispatchAction(operation, { to: "failed" });
        failed += 1;
        errors.push(
          `${String(item.getField("title") || "").slice(0, 30)}: ${String(
            (error as any)?.message || error,
          ).slice(0, 80)}`,
        );
      } finally {
        if (previewId) consumePreview(previewId);
      }
    }
  } finally {
    registry.finish(controller);
  }
  return { ok, failed, errors, syncResults };
}
