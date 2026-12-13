import { parsePresentationProfile } from "./pko/layout/profile";
import { createAbortController } from "./ui/shared";

import {
  canWriteCraft,
  probeCraftBoundary,
  recordCraftCapability,
  type CraftCapabilityState,
} from "./pko/craftProbe";
import { renderOperationError } from "./ui/operationNotice";
import { pkoStore } from "./pko/store";
import { createCapabilityProbe } from "./ui/capabilityProbe";
import { testExportDirectory } from "./exportDirectory";
import { config } from "../../package.json";
import { buildNoteTitle, buildNoteXml } from "../utils/xmlBuilder";
import type { ZoteroItemData } from "../utils/xmlBuilder";
import {
  getPref,
  getMcpConfig,
  parseMcpConfigJson,
  getApiKey,
  setApiKey,
  getLocalMcpToken,
  setLocalMcpToken,
  getCraftApiToken,
  setCraftApiToken,
  getCraftConfig,
  setPref,
  getAutoSyncLibraryIds,
} from "../utils/prefs";
import { bindReadingSettings } from "./ui/readingSettings";
import { inspectLiveHostCapabilities } from "./ui/hostCapabilities";
import {
  bindPreferenceDisclosure,
  bindPreferenceTabs,
} from "./ui/preferenceTabs";
import { WpsMcpClient } from "./wpsMcpClient";
import { CraftClient } from "./craftClient";
import { restartChangePoller } from "./changePoller";
import { renderCraftBody } from "../utils/craftLayout";
import { renderSemanticXml } from "../utils/semanticRender";
import { extractItemData } from "./zoteroItem";
import { TEMPLATE_PRESETS } from "../utils/template";
import {
  loadAnalysisPrompts,
  saveAnalysisPrompts,
  type AnalysisPrompt,
  type AnalysisPromptMode,
} from "./analysis/prompts";
import { bindUiAction } from "./ui/dispatcher";
import { openAnalysisWorkbench } from "./analysis/workbench";
import { getString } from "../utils/locale";
import { injectNativeStyles } from "../utils/nativeStyles";
import { generateAccessToken } from "../utils/secret";

/** 预览数据源：真实选中文献（优先）或 null（回退示例） */
let previewData: { data: ZoteroItemData; label: string } | null = null;

const ANALYSIS_PROMPT_PLACEHOLDERS =
  "{{title}} {{authors}} {{year}} {{venue}} {{body}}";

export async function registerPrefsScripts(_window: Window) {
  // 原生样式表：设置页是 chrome:// 文档，这里注入同一份 CSS，
  // 历史窗口与对话框则内联 ZOTERO_NATIVE_CSS，保证三处视觉一致。
  injectNativeStyles(_window.document);
  // XUL 控件结构修复：Fluent 的 data-l10n-id 默认把译文写为 textContent，
  // 会冲掉 MozCheckbox 生成的勾选图标子结构。取 Fluent 已翻译的文本写入
  // label 属性并克隆替换元素（重建内部结构），移除 l10n 标记防二次覆盖。
  const l10nControls = Array.from(
    _window.document.querySelectorAll(
      "checkbox[data-l10n-id], button[data-l10n-id]",
    ),
  ) as Element[];
  for (const el of l10nControls) {
    // 类型选择器在 XML 文档中跨命名空间匹配，HTML tab/chip 按钮不能动
    if (el.namespaceURI !== XUL_NS) continue;
    const text = el.getAttribute("label") || el.textContent || "";
    const clone = el.cloneNode(false) as Element;
    clone.setAttribute("label", text);
    clone.removeAttribute("data-l10n-id");
    el.replaceWith(clone);
  }
  addon.data.prefs = {
    window: _window,
  };
  bindPrefEvents();
  bindAnalysisTab();
  await loadSelectedForPreview();
}

/** 「分析指令」tab：prompt / skill 列表管理。 */
function bindAnalysisTab(): void {
  const listEl = getElement<HTMLElement>(
    `zotero-prefpane-${config.addonRef}-analysisPromptList`,
  );
  const addBtn = getElement<HTMLButtonElement>(
    `zotero-prefpane-${config.addonRef}-analysisPromptAdd`,
  );
  const workbenchBtn = getElement<HTMLButtonElement>(
    `zotero-prefpane-${config.addonRef}-analysisOpenWorkbench`,
  );
  const doc = listEl?.ownerDocument;
  if (!listEl || !doc) return;
  const XHTML_NS = "http://www.w3.org/1999/xhtml";
  /** 空字符串 = 新增；某个 id = 编辑中 */
  let editingId: string | null = null;

  const render = () => {
    const prompts = loadAnalysisPrompts();
    listEl!.replaceChildren();

    for (const prompt of prompts) {
      const row = doc.createElementNS(XHTML_NS, "div") as HTMLElement;
      row.className = "zws-checkbox-row zws-prompt-row";
      row.style.alignItems = "center";

      const badge = doc.createElementNS(XHTML_NS, "span") as HTMLElement;
      badge.className = "zws-help-text zws-mono";
      badge.textContent = prompt.isDefault ? "★ 默认" : "  ";
      badge.style.minWidth = "3.5em";

      const name = doc.createElementNS(XHTML_NS, "span") as HTMLElement;
      name.className = "zws-prompt-name";
      name.textContent = prompt.name;
      name.style.flex = "1";
      name.style.overflow = "hidden";
      name.style.textOverflow = "ellipsis";

      const mode = doc.createElementNS(XHTML_NS, "span") as HTMLElement;
      mode.className = "zws-help-text zws-prompt-mode";
      mode.textContent =
        prompt.mode === "agent"
          ? getString("pref-prompt-mode-agent")
          : getString("pref-prompt-mode-single");

      const editBtn = createXulButton(
        doc,
        getString("pref-prompt-edit"),
        () => {
          editingId = prompt.id;
          render();
        },
      );

      const defaultBtn = createXulButton(
        doc,
        getString("pref-prompt-set-default"),
        () => {
          const next = prompts.map((entry) => {
            if (entry.id === prompt.id) return { ...entry, isDefault: true };
            const copy = { ...entry };
            delete copy.isDefault;
            return copy;
          });
          saveAnalysisPrompts(next);
          editingId = null;
          render();
        },
        Boolean(prompt.isDefault),
      );

      const deleteBtn = createXulButton(
        doc,
        getString("pref-prompt-delete"),
        () => {
          saveAnalysisPrompts(
            prompts.filter((entry) => entry.id !== prompt.id),
          );
          editingId = null;
          render();
        },
      );

      row.append(badge, name, mode, editBtn, defaultBtn, deleteBtn);
      listEl!.append(row);
    }

    if (editingId !== null) {
      const existing = prompts.find((entry) => entry.id === editingId);
      const box = doc.createElementNS(XHTML_NS, "div") as HTMLElement;
      box.className = "zws-mcp-test-row";
      box.style.flexDirection = "column";
      box.style.alignItems = "stretch";
      box.style.gap = "8px";
      box.style.marginTop = "8px";

      const nameInput = doc.createElementNS(
        XHTML_NS,
        "input",
      ) as HTMLInputElement as HTMLInputElement;
      nameInput.type = "text";
      nameInput.className = "zws-input";
      nameInput.placeholder = getString("pref-prompt-name-placeholder");
      nameInput.value = existing?.name || "";

      // XUL menulist：设置页是 XUL 文档，HTML select 原生弹层不工作
      const modeSelect = doc.createXULElement("menulist") as any;
      modeSelect.setAttribute("native", "true");
      const modePopup = doc.createXULElement("menupopup") as any;
      for (const [value, label] of [
        ["single", "pref-prompt-mode-single"],
        ["agent", "pref-prompt-mode-agent"],
      ] as const) {
        const option = doc.createXULElement("menuitem") as any;
        option.setAttribute("value", value);
        option.setAttribute("label", getString(label));
        modePopup.appendChild(option);
      }
      modeSelect.appendChild(modePopup);
      modeSelect.value = existing?.mode || "single";

      const contentArea = doc.createElementNS(
        XHTML_NS,
        "textarea",
      ) as HTMLTextAreaElement;
      contentArea.className = "zws-input";
      contentArea.rows = 8;
      contentArea.placeholder = getString("pref-prompt-content-placeholder", {
        args: { placeholders: ANALYSIS_PROMPT_PLACEHOLDERS },
      });
      contentArea.value = existing?.content || "";

      const actions = doc.createElementNS(XHTML_NS, "div") as HTMLElement;
      actions.className = "zws-mcp-test-row";

      const saveBtn = createXulButton(
        doc,
        getString("pref-prompt-save"),
        () => {
          const name = nameInput.value.trim();
          const content = contentArea.value.trim();
          if (!name || !content) return;
          const next = loadAnalysisPrompts();
          const entry: AnalysisPrompt = {
            id: editingId || `prompt-${Date.now().toString(36)}`,
            name,
            content,
            mode: (modeSelect.value as AnalysisPromptMode) || "single",
          };
          const index = next.findIndex((item) => item.id === entry.id);
          if (index >= 0)
            next[index] = {
              ...entry,
              ...(next[index].isDefault ? { isDefault: true } : {}),
            };
          else next.push(entry);
          saveAnalysisPrompts(next);
          editingId = null;
          render();
        },
      );

      const cancelBtn = createXulButton(
        doc,
        getString("pref-prompt-cancel"),
        () => {
          editingId = null;
          render();
        },
      );

      actions.append(saveBtn, cancelBtn);
      box.append(nameInput, modeSelect, contentArea, actions);
      listEl!.append(box);
    }

    if (!prompts.length && editingId === null) {
      const empty = doc.createElementNS(XHTML_NS, "p") as HTMLElement;
      empty.className = "zws-help-text";
      empty.textContent = getString("pref-prompt-empty");
      listEl!.append(empty);
    }
  };

  addBtn?.addEventListener("command", () => {
    editingId = "";
    render();
  });
  workbenchBtn?.addEventListener(
    "command",
    bindUiAction("workbench", () => void openAnalysisWorkbench()),
  );
  render();
}

/** 取主窗口当前选中的首条文献作为预览数据源；无选中则回退示例数据 */
async function loadSelectedForPreview(): Promise<void> {
  try {
    const win =
      Zotero.getMainWindow() ||
      (Zotero.getMainWindows()[0] as _ZoteroTypes.MainWindow | undefined);
    const pane = (win as any)?.ZoteroPane;
    const selected: Zotero.Item[] = pane?.getSelectedItems?.() || [];
    const item = selected.find((it) => !it.isNote?.() && !it.isAttachment?.());
    if (!item) {
      previewData = null;
    } else {
      previewData = {
        data: extractItemData(item),
        label: getString("pref-preview-real-item", {
          args: {
            title: String(item.getField("title") || item.key).slice(0, 40),
          },
        }),
      };
    }
  } catch (e: any) {
    ztoolkit.log("loadSelectedForPreview failed, fallback to example", e);
    previewData = null;
  }
  refreshTemplatePreview();
}

function createExampleItem(): ZoteroItemData {
  return {
    key: "EXAMPLE123",
    title: "Example Paper Title: Zotero → WPS Notes Sync via MCP",
    itemType: "journalArticle",
    creators: ["Alice Zhang", "Bob Li"],
    date: "2025-07-27",
    year: "2025",
    abstract:
      "This is a sample abstract. The template engine supports variable substitution, conditionals, and loops, allowing you to customize the format synced to WPS Notes.",
    url: "https://example.com/paper",
    DOI: "10.1000/example",
    publicationTitle: "Journal of Examples",
    tags: ["Zotero", "WPS", "Sync"],
    notes: [
      {
        title: "Reading Notes",
        content:
          '<p>This is a sample note.</p><p>Notes may also include images like <img src="https://example.com/image.png" alt="Example image" />.</p>',
        images: [
          {
            src: "https://example.com/image.png",
            alt: "Example image",
          },
        ],
      },
    ],
    attachments: [
      {
        key: "ATTACH123",
        title: "Example Paper.pdf",
        contentType: "application/pdf",
        isPDF: true,
      },
    ],
    annotations: [
      {
        key: "ANNO1",
        type: "highlight",
        text: "This is an example highlight annotation text.",
        comment: "This is a comment on the highlight.",
        color: "#ffd400",
        pageLabel: "1",
        sortIndex: "00001",
        authorName: "",
        dateAdded: "2025-07-27",
        dateModified: "2025-07-27",
        tags: ["Important", "To Review"],
      },
      {
        key: "ANNO2",
        type: "note",
        text: "",
        comment: "This is a standalone note annotation.",
        color: "#5fb236",
        pageLabel: "2",
        sortIndex: "00002",
        authorName: "",
        dateAdded: "2025-07-27",
        dateModified: "2025-07-27",
        tags: [],
      },
    ],
  };
}

function getElement<T extends HTMLElement>(id: string): T | null {
  const doc = addon.data.prefs?.window.document;
  if (!doc) return null;
  return doc.getElementById(id) as T | null;
}

const XUL_NS = "http://www.mozilla.org/keymaster/gatekeeper/there.is.only.xul";

/** XUL button 文案在 label 属性，HTML button 在 textContent */
function getButtonLabel(el: Element): string {
  return el.namespaceURI === XUL_NS
    ? el.getAttribute("label") || ""
    : el.textContent || "";
}
function setButtonLabel(el: Element, text: string): void {
  if (el.namespaceURI === XUL_NS) el.setAttribute("label", text);
  else el.textContent = text;
}

/** 动态创建 XUL button（原生外观，command 事件） */
function createXulButton(
  doc: Document,
  label: string,
  onCommand: () => void,
  disabled = false,
): any {
  const btn = doc.createXULElement("button") as any;
  btn.setAttribute("native", "true");
  btn.setAttribute("label", label);
  btn.disabled = disabled;
  btn.addEventListener("command", onCommand);
  return btn;
}

/** MCP 接口类型展示名（本地 / 云端）；懒求值 */
function mcpKindLabel(interfaceType: string | undefined): string {
  return interfaceType === "local"
    ? getString("pref-test-local")
    : getString("pref-test-cloud");
}

/** 库类型展示名（设置页文献库多选）；懒求值，模块加载时 locale 可能尚未初始化 */
function libraryTypeLabel(libraryType: string): string {
  const labels: Record<string, string> = {
    user: getString("pref-lib-personal"),
    group: getString("pref-lib-group"),
    feed: getString("pref-lib-feed"),
  };
  return labels[libraryType] || libraryType;
}
/**
 * 动态生成"同步的文献库"多选列表。
 * 未配置时按默认状态展示（订阅不勾、其余勾）；用户任一勾选变化即
 * 落盘显式白名单，此后严格按所选库同步。
 */
function buildLibraryList(doc: Document) {
  const container = doc.getElementById(
    `zotero-prefpane-${config.addonRef}-libraryList`,
  );
  if (!container) return;
  container.replaceChildren();

  let libs: Array<{ libraryID: number; libraryType: string; name: string }> =
    [];
  try {
    libs = (Zotero.Libraries.getAll() as any[]).filter(
      (l) =>
        l.visible !== false &&
        (l.libraryType === "user" ||
          l.libraryType === "group" ||
          l.libraryType === "feed"),
    );
  } catch (e) {
    ztoolkit.log("buildLibraryList: Libraries.getAll failed", e);
  }

  const configured = getAutoSyncLibraryIds();

  for (const lib of libs) {
    const checked = configured
      ? configured.includes(lib.libraryID)
      : lib.libraryType !== "feed";

    const XHTML_NS = "http://www.w3.org/1999/xhtml";
    const row = doc.createElementNS(XHTML_NS, "div") as HTMLElement;
    row.className = "zws-checkbox-row";

    // XUL checkbox：native 开启原生外观 + label 属性文本 + command 事件
    const input = doc.createXULElement("checkbox") as any;
    input.setAttribute("native", "true");
    input.setAttribute(
      "label",
      `${lib.name}（${libraryTypeLabel(lib.libraryType)}）`,
    );
    input.checked = checked;
    input.id = `zotero-prefpane-${config.addonRef}-lib-${lib.libraryID}`;
    input.setAttribute("data-libraryid", String(lib.libraryID));

    input.addEventListener("command", () => {
      const ids = Array.from(container.querySelectorAll("checkbox"))
        .map((el) => el as any)
        .filter((el) => el.checked)
        .map((el) => Number(el.getAttribute("data-libraryid")))
        .filter((n) => Number.isFinite(n) && n > 0);
      setPref("autoSyncLibraries", JSON.stringify(ids));
    });

    row.append(input);
    container.append(row);
  }
}

const craftCapabilityLabels = {
  connected: "pref-craft-probe-connected",
  partial: "pref-craft-probe-partial",
  blocked: "pref-craft-probe-blocked",
  token_invalid: "pref-craft-probe-token-invalid",
  rate_limited: "pref-craft-probe-rate-limited",
  unreachable: "pref-craft-probe-unreachable",
} as const satisfies Record<CraftCapabilityState, string>;

function showCraftCapability(
  doc: Document,
  state: CraftCapabilityState,
  policyDenied: boolean,
) {
  const level =
    state === "connected"
      ? "ready"
      : state === "partial"
        ? "partial"
        : "failed";
  const message = `${getString(craftCapabilityLabels[state])}${policyDenied ? " · policy_default_denied" : ""}`;
  const row = doc.getElementById("zws-craft-capability");
  row?.setAttribute("data-probe-state", level);
  if (row) row.textContent = message;
  return message;
}

function bindPrefEvents() {
  const doc = addon.data.prefs?.window.document;
  if (!doc) return;

  const makeProbe = (id: string) =>
    createCapabilityProbe((state) => {
      const row = doc.getElementById(id);
      if (!row) return;
      row.setAttribute("data-probe-state", state);
      row.textContent = getString(
        {
          untested: "pref-cap-untested",
          checking: "pref-cap-checking",
          ready: "pref-cap-verified",
          failed: "pref-cap-failed",
        }[state] as
          | "pref-cap-untested"
          | "pref-cap-checking"
          | "pref-cap-verified"
          | "pref-cap-failed",
      );
    });
  const directoryProbe = makeProbe("zws-directory-capability");
  const wpsProbe = makeProbe("zws-wps-capability");
  const craftProbe = makeProbe("zws-craft-capability");
  try {
    const saved = JSON.parse(getPref("craftCapability"));
    if (Object.hasOwn(craftCapabilityLabels, saved?.state)) {
      showCraftCapability(
        doc,
        saved.state,
        Array.isArray(saved.diagnostics) &&
          saved.diagnostics.includes("policy_default_denied"),
      );
    }
  } catch {
    // Keep the untested state for a missing or unreadable snapshot.
  }
  const exportTest = doc.getElementById(
    "zws-markdown-test",
  ) as XUL.Button | null;
  const exportStatus = doc.getElementById("zws-markdown-test-result");
  const exportRoot = doc.getElementById(
    `zotero-prefpane-${config.addonRef}-markdownDirectory`,
  ) as HTMLInputElement | null;
  const exportSubdir = doc.getElementById(
    "zws-markdown-subdirectory",
  ) as HTMLInputElement | null;
  const exportImages = doc.getElementById(
    "zws-markdown-images",
  ) as HTMLInputElement | null;
  const invalidateDirectory = () => {
    directoryProbe.invalidate();
    if (exportStatus) exportStatus.textContent = "";
  };
  for (const field of [exportRoot, exportSubdir, exportImages]) {
    field?.addEventListener("input", invalidateDirectory);
    field?.addEventListener("syncfrompreference", invalidateDirectory);
  }
  exportTest?.addEventListener("command", async () => {
    if (!exportStatus || !exportRoot || !exportSubdir || !exportImages) return;
    const result = directoryProbe.begin();
    exportTest.disabled = true;
    exportStatus.textContent = "";
    try {
      await testExportDirectory(
        exportRoot.value,
        exportSubdir.value,
        exportImages.value,
      );
      if (!result("ready")) return;
      exportStatus.textContent = getString("pref-markdown-test-ok");
    } catch {
      if (!result("failed")) return;
      exportStatus.textContent = getString("pref-cap-directory-failed");
    } finally {
      exportTest.disabled = false;
    }
  });

  bindPreferenceTabs(doc);
  bindPreferenceDisclosure(
    doc,
    () => getPref("prefAdvancedOpen"),
    (value) => setPref("prefAdvancedOpen", value),
  );
  bindReadingSettings(doc);
  renderOperationError(doc);
  const mineruRow = doc.getElementById("zws-mineru-capability");
  const selected = Zotero.getMainWindow()
    ?.ZoteroPane?.getSelectedItems()
    .find((item) => item.isRegularItem());
  if (mineruRow) {
    mineruRow.textContent = getString("pref-cap-mineru-unknown");
    if (selected) {
      void pkoStore
        .readOnly(`${selected.libraryID}:${selected.key}`)
        .then((pko) => {
          if (!pko || !mineruRow.isConnected) return;
          mineruRow.setAttribute(
            "data-probe-state",
            pko.sourceMode === "mineru" ? "ready" : "partial",
          );
          mineruRow.textContent =
            pko.sourceMode === "mineru"
              ? getString("pref-cap-mineru-cached", {
                  args: {
                    sections: pko.sections.length,
                    figures: pko.figures?.length ?? 0,
                  },
                })
              : getString("pref-cap-mineru-synthetic");
        })
        .catch(() => {
          /* An unreadable cache must not trigger a repair. */
        });
    }
  }

  const agentStatus = doc.getElementById("zws-agent-capability");
  const bnStatus = doc.getElementById("zws-bn-capability");
  void inspectLiveHostCapabilities(
    Zotero as Parameters<typeof inspectLiveHostCapabilities>[0],
  ).then((host) => {
    if (agentStatus?.isConnected) {
      agentStatus.setAttribute(
        "data-probe-state",
        host.agent ? "ready" : "partial",
      );
      agentStatus.textContent = host.agent
        ? getString("pref-cap-agent-ready")
        : getString("pref-cap-agent-degraded");
    }
    if (bnStatus?.isConnected) {
      bnStatus.setAttribute(
        "data-probe-state",
        host.betterNotes ? "ready" : "partial",
      );
      bnStatus.textContent = host.betterNotes
        ? getString("pref-cap-bn-ready")
        : getString("pref-cap-bn-degraded");
    }
  });

  buildLibraryList(doc);

  const titleInput = doc.getElementById(
    `zotero-prefpane-${config.addonRef}-titleTemplate`,
  ) as HTMLTextAreaElement | null;
  const bodyInput = doc.getElementById(
    `zotero-prefpane-${config.addonRef}-bodyTemplate`,
  ) as HTMLTextAreaElement | null;
  const mcpConfigInput = doc.getElementById(
    `zotero-prefpane-${config.addonRef}-mcpConfigJson`,
  ) as HTMLTextAreaElement | null;
  const mcpConfigStatus = doc.getElementById(
    `zotero-prefpane-${config.addonRef}-mcpConfigStatus`,
  ) as HTMLParagraphElement | null;
  // macOS 原生 menulist 选完可能只发 command 不发 change，两个都听
  const mcpInterfaceSelect = doc.getElementById(
    `zotero-prefpane-${config.addonRef}-mcpInterfaceType`,
  ) as HTMLElement | null;
  const mcpAuthInput = doc.getElementById(
    `zotero-prefpane-${config.addonRef}-mcpAuth`,
  ) as HTMLInputElement | null;
  const mcpTestBtn = doc.getElementById(
    `zotero-prefpane-${config.addonRef}-mcpTestBtn`,
  ) as HTMLButtonElement | null;
  const mcpTestResult = doc.getElementById(
    `zotero-prefpane-${config.addonRef}-mcpTestResult`,
  ) as HTMLSpanElement | null;

  // 逐键触发全量渲染很贵（子笔记/批注转换 + 语义 HTML + DOM 重建），
  // 250ms 防抖合并连续输入；切回渲染视图时立即刷新一次（见下方 viewSwitch）
  let previewTimer: ReturnType<typeof setTimeout> | undefined;
  const refresh = () => {
    if (previewTimer) clearTimeout(previewTimer);
    previewTimer = setTimeout(() => {
      previewTimer = undefined;
      refreshTemplatePreview();
    }, 250);
  };

  titleInput?.addEventListener("input", refresh);
  bodyInput?.addEventListener("input", refresh);

  // 用主窗口当前选中文献刷新预览数据源
  doc
    .getElementById(`zotero-prefpane-${config.addonRef}-previewRefreshBtn`)
    ?.addEventListener("command", () => {
      loadSelectedForPreview();
    });

  // 模板预设：填充模板框并持久化
  doc
    .getElementById(`zotero-prefpane-${config.addonRef}-presetBar`)
    ?.addEventListener("click", (ev: Event) => {
      const btn = (ev.target as HTMLElement | null)?.closest(
        "[data-preset]",
      ) as HTMLElement | null;
      const preset = TEMPLATE_PRESETS.find(
        (p) => p.id === btn?.getAttribute("data-preset"),
      );
      if (!preset || !titleInput || !bodyInput) return;
      titleInput.value = preset.titleTemplate;
      bodyInput.value = preset.bodyTemplate;
      setPref("titleTemplate", preset.titleTemplate);
      setPref("bodyTemplate", preset.bodyTemplate);
      refresh();
    });

  // 变量 chips：点击在正文模板光标处插入 {{var}}
  const chips = doc.getElementById(
    `zotero-prefpane-${config.addonRef}-varChips`,
  );
  chips?.addEventListener("click", (ev: Event) => {
    const target = (ev.target as HTMLElement | null)?.closest(
      ".zws-chip",
    ) as HTMLElement | null;
    if (!target || !bodyInput) return;
    const variable = target.getAttribute("data-var");
    if (!variable) return;
    const snippet = `{{${variable}}}`;
    const start = bodyInput.selectionStart ?? bodyInput.value.length;
    const end = bodyInput.selectionEnd ?? start;
    bodyInput.value =
      bodyInput.value.slice(0, start) + snippet + bodyInput.value.slice(end);
    const pos = start + snippet.length;
    bodyInput.setSelectionRange(pos, pos);
    bodyInput.focus();
    // 插件沙箱不保证存在全局 Event 构造器；从当前文档的 window 取。
    const EventCtor = bodyInput.ownerDocument?.defaultView?.Event;
    if (EventCtor) {
      bodyInput.dispatchEvent(new EventCtor("input", { bubbles: true }));
    } else {
      refreshTemplatePreview();
    }
  });

  // 预览视图切换：渲染预览 / 源码
  const viewSwitch = doc.getElementById(
    `zotero-prefpane-${config.addonRef}-viewSwitch`,
  );
  const bodyPreviewEl = doc.getElementById(
    `zotero-prefpane-${config.addonRef}-bodyPreview`,
  ) as HTMLTextAreaElement | null;
  const renderEl = doc.getElementById(
    `zotero-prefpane-${config.addonRef}-bodyPreviewRender`,
  ) as HTMLDivElement | null;
  viewSwitch?.addEventListener("click", (ev: Event) => {
    const btn = (ev.target as HTMLElement | null)?.closest(
      ".zws-view-btn",
    ) as HTMLElement | null;
    if (!btn) return;
    const view = btn.getAttribute("data-view");
    viewSwitch
      .querySelectorAll(".zws-view-btn")
      .forEach((b: Element) => b.classList.toggle("active", b === btn));
    bodyPreviewEl?.classList.toggle("zws-hidden", view !== "source");
    renderEl?.classList.toggle("zws-hidden", view !== "render");
    // 源码视图期间渲染预览是暂停的，切回来时立即补一次
    if (view === "render") refreshTemplatePreview();
  });

  // MCP 简单配置：接口类型 + 单密钥输入
  // menulist 与 select 都暴露 value 属性（XUL menulist 的 value = 选中项 value）
  const currentInterface = (): "cloud" | "local" =>
    (mcpInterfaceSelect as unknown as { value?: string } | null)?.value ===
    "local"
      ? "local"
      : "cloud";
  const loadAuthValue = () => {
    if (!mcpAuthInput) return;
    mcpAuthInput.value =
      currentInterface() === "local" ? getLocalMcpToken() : getApiKey();
  };
  const refreshMcpStatus = () => {
    if (mcpConfigInput && mcpConfigStatus) {
      updateMcpConfigStatus(mcpConfigInput, mcpConfigStatus);
    }
  };
  loadAuthValue();
  refreshMcpStatus();
  // preference 属性回填 textarea 是异步的，回填后再刷一次状态
  setTimeout(refreshMcpStatus, 200);

  const onInterfaceChange = () => {
    loadAuthValue();
    refreshMcpStatus();
  };
  mcpInterfaceSelect?.addEventListener("change", onInterfaceChange);
  mcpInterfaceSelect?.addEventListener("command", onInterfaceChange);
  // Zotero 在 preference 写盘完成后派发 synctopreference；此时读取到的是新值。
  const pollToggle = doc.getElementById(
    `zotero-prefpane-${config.addonRef}-changePollEnabled`,
  );
  pollToggle?.addEventListener("synctopreference", () => restartChangePoller());

  // MCP Server 访问令牌：一键生成 32 字节随机 token。
  // 直接写 pref——XUL preference 绑定要等 change 才落盘，而开启写操作后
  // 端点立刻要求 token 已配置，不能出现「界面显示了、pref 还是空」的窗口。
  const serverTokenInput = doc.getElementById(
    `zotero-prefpane-${config.addonRef}-mcpServerToken`,
  ) as HTMLInputElement | null;
  serverTokenInput?.addEventListener("input", () => {
    if (serverTokenInput.value !== getPref("mcpServerToken"))
      setPref("mcpServerToken", serverTokenInput.value);
  });
  doc
    .getElementById(`zotero-prefpane-${config.addonRef}-mcpServerTokenGenerate`)
    ?.addEventListener("command", () => {
      try {
        const token = generateAccessToken();
        setPref("mcpServerToken", token);
        if (serverTokenInput) serverTokenInput.value = token;
      } catch (e) {
        ztoolkit.log("Failed to generate MCP server token", e);
      }
    });
  const saveMcpAuth = () => {
    if (!mcpAuthInput) return;
    const value = mcpAuthInput.value.trim();
    if (currentInterface() === "local") {
      setLocalMcpToken(value);
    } else {
      setApiKey(value);
    }
    // 简单配置接管：清空已粘贴的 JSON，避免旧 JSON 静默覆盖新密钥
    if (mcpConfigInput && mcpConfigInput.value.trim()) {
      mcpConfigInput.value = "";
    }
    setPref("mcpConfigJson", "");
    refreshMcpStatus();
  };
  mcpAuthInput?.addEventListener("input", saveMcpAuth);
  mcpAuthInput?.addEventListener("change", saveMcpAuth);

  // MCP JSON 配置实时校验与状态提示
  if (mcpConfigInput && mcpConfigStatus) {
    mcpConfigInput.addEventListener("input", () => {
      updateMcpConfigStatus(mcpConfigInput, mcpConfigStatus);
    });
    mcpConfigInput.addEventListener("change", () => {
      updateMcpConfigStatus(mcpConfigInput, mcpConfigStatus);
    });
  }

  // 验证配置：解析 JSON（或回退简单配置）后实际连接 MCP 端点
  if (mcpTestBtn && mcpTestResult) {
    const btnLabel =
      getButtonLabel(mcpTestBtn) || getString("pref-test-verify");
    mcpTestBtn.addEventListener("command", async () => {
      // 先落盘输入框当前值：change 可能尚未触发，否则验证的是 pref 旧值
      const authVal = mcpAuthInput?.value.trim() || "";
      if (authVal) {
        if (currentInterface() === "local") {
          setLocalMcpToken(authVal);
        } else {
          setApiKey(authVal);
        }
      }
      const json = mcpConfigInput?.value.trim() || "";
      const parsed = json ? parseMcpConfigJson(json) : getMcpConfig();
      const result = wpsProbe.begin();
      if (!parsed || !parsed.apiKey) {
        result("failed");
        mcpTestResult.className = "zws-mcp-test-result error";
        mcpTestResult.textContent = json
          ? getString("pref-test-json-invalid")
          : getString("pref-test-json-empty");
        return;
      }
      mcpTestBtn.disabled = true;
      setButtonLabel(mcpTestBtn, getString("pref-test-testing"));
      mcpTestResult.className = "zws-mcp-test-result pending";
      mcpTestResult.textContent = getString("pref-cap-checking");
      try {
        const client = new WpsMcpClient({
          ...parsed,
          timeout: 15000,
          retries: 0,
        });
        await client.initialize();
        if (!result("ready")) return;
        mcpTestResult.className = "zws-mcp-test-result ok";
        mcpTestResult.textContent = getString("pref-cap-verified");
      } catch {
        if (!result("failed")) return;
        mcpTestResult.className = "zws-mcp-test-result error";
        mcpTestResult.textContent = getString("pref-cap-failed");
      } finally {
        mcpTestBtn.disabled = false;
        setButtonLabel(mcpTestBtn, btnLabel);
      }
    });
  }

  const invalidateWps = () => {
    wpsProbe.invalidate();
    if (mcpTestResult) mcpTestResult.textContent = "";
  };
  for (const field of [mcpAuthInput, mcpConfigInput, mcpInterfaceSelect]) {
    for (const event of ["input", "change", "command", "syncfrompreference"])
      field?.addEventListener(event, invalidateWps);
  }

  const paletteInput = doc.getElementById(
    "zws-craft-palette",
  ) as HTMLTextAreaElement | null;
  if (paletteInput) {
    paletteInput.value = getPref("craftPaletteJson");
    const updatePalette = () => {
      const valid = parsePresentationProfile(paletteInput.value) !== null;
      if (!valid) {
        paletteInput.setAttribute("aria-invalid", "true");
        return;
      }
      paletteInput.removeAttribute("aria-invalid");
      if (paletteInput.value !== getPref("craftPaletteJson"))
        setPref("craftPaletteJson", paletteInput.value);
    };
    paletteInput.addEventListener("input", updatePalette);
  }

  // Craft 连接：token 即时加密存储+ 连接测试
  const craftTokenInput = doc.getElementById(
    `zotero-prefpane-${config.addonRef}-craftApiToken`,
  ) as HTMLInputElement | null;
  const craftTestBtn = doc.getElementById(
    `zotero-prefpane-${config.addonRef}-craftTestBtn`,
  ) as HTMLButtonElement | null;
  const craftTestResult = doc.getElementById(
    `zotero-prefpane-${config.addonRef}-craftTestResult`,
  ) as HTMLSpanElement | null;
  const craftLinkInput = doc.getElementById(
    `zotero-prefpane-${config.addonRef}-craftApiLink`,
  );
  let craftValidation: AbortController | undefined;
  doc.defaultView?.addEventListener("unload", () => craftValidation?.abort(), {
    once: true,
  });
  const invalidateCraft = () => {
    craftValidation?.abort();
    craftProbe.invalidate();
    if (getPref("craftCapability")) setPref("craftCapability", "");
    if (craftTestResult) {
      craftTestResult.textContent = "";
      craftTestResult.removeAttribute("data-probe-state");
    }
  };
  for (const field of [craftTokenInput, craftLinkInput]) {
    for (const event of ["input", "change", "syncfrompreference"])
      field?.addEventListener(event, invalidateCraft);
  }
  if (craftTokenInput) {
    craftTokenInput.value = getCraftApiToken();
    const saveCraftToken = () => {
      const v = craftTokenInput.value.trim();
      if (v !== getCraftApiToken()) setCraftApiToken(v);
    };
    craftTokenInput.addEventListener("input", saveCraftToken);
    craftTokenInput.addEventListener("change", saveCraftToken);
  }
  if (craftTestBtn && craftTestResult) {
    const craftBtnLabel =
      getButtonLabel(craftTestBtn) || getString("pref-test-verify");
    craftTestBtn.addEventListener("command", async () => {
      if (craftValidation) return;
      const cfg = getCraftConfig();
      cfg.token = craftTokenInput?.value.trim() ?? cfg.token;
      const result = craftProbe.begin();
      if (!cfg.link || !cfg.token) {
        result("failed");
        craftTestResult.className = "zws-mcp-test-result error";
        craftTestResult.textContent = getString("pref-test-craft-missing");
        return;
      }
      const controller = createAbortController();
      craftValidation = controller;
      craftTestBtn.disabled = true;
      craftTestResult.removeAttribute("data-probe-state");
      setButtonLabel(craftTestBtn, getString("pref-test-testing"));
      craftTestResult.className = "zws-mcp-test-result pending";
      craftTestResult.textContent = getString("pref-test-craft-connecting");
      try {
        const client = new CraftClient({
          link: cfg.link,
          token: cfg.token,
          timeoutMs: 15000,
          signal: controller.signal,
        });
        const documentId = (
          doc.getElementById(
            "zws-craft-probe-document",
          ) as HTMLInputElement | null
        )?.value.trim();
        const probeClient = client;
        const capability = await probeCraftBoundary(
          probeClient,
          documentId || undefined,
        );
        const allowed = canWriteCraft(capability);
        if (controller.signal.aborted || !result(allowed ? "ready" : "failed"))
          return;
        recordCraftCapability(capability);
        const message = showCraftCapability(
          doc,
          capability.state,
          capability.diagnostics.includes("policy_default_denied"),
        );
        const details = capability.diagnostics.filter(
          (value) => value !== "policy_default_denied",
        );
        craftTestResult.className = "zws-mcp-test-result";
        craftTestResult.setAttribute(
          "data-probe-state",
          capability.state === "partial"
            ? "partial"
            : allowed
              ? "ready"
              : "failed",
        );
        craftTestResult.textContent = [message, ...details].join(" · ");
      } catch {
        if (controller.signal.aborted || !result("failed")) return;
        craftTestResult.className = "zws-mcp-test-result error";
        craftTestResult.textContent = getString("pref-cap-failed");
      } finally {
        craftValidation = undefined;
        craftTestBtn.disabled = false;
        setButtonLabel(craftTestBtn, craftBtnLabel);
      }
    });
  }

  ztoolkit.log("Preference window loaded", config.addonRef);
}

function updateMcpConfigStatus(
  input: HTMLTextAreaElement,
  status: HTMLParagraphElement,
) {
  const value = input.value.trim();
  if (!value) {
    const config = getMcpConfig();
    if (config.apiKey) {
      status.className = "zws-mcp-status ok";
      status.textContent = getString("pref-mcp-status-simple", {
        args: {
          kind: mcpKindLabel(config.interfaceType),
          endpoint: config.endpoint,
        },
      });
    } else {
      status.className = "zws-mcp-status fallback";
      status.textContent = getString("pref-test-no-key");
    }
    return;
  }

  const parsed = parseMcpConfigJson(value);
  if (parsed) {
    status.className = "zws-mcp-status ok";
    status.textContent = getString("pref-mcp-status-json", {
      args: {
        kind: mcpKindLabel(parsed.interfaceType),
        endpoint: parsed.endpoint,
      },
    });
  } else {
    status.className = "zws-mcp-status error";
    status.textContent = getString("pref-test-json-invalid");
  }
}

function refreshTemplatePreview() {
  const doc = addon.data.prefs?.window.document;
  if (!doc) return;

  const titleInput = doc.getElementById(
    `zotero-prefpane-${config.addonRef}-titleTemplate`,
  ) as HTMLTextAreaElement | null;
  const bodyInput = doc.getElementById(
    `zotero-prefpane-${config.addonRef}-bodyTemplate`,
  ) as HTMLTextAreaElement | null;
  const titlePreview = doc.getElementById(
    `zotero-prefpane-${config.addonRef}-titlePreview`,
  ) as HTMLTextAreaElement | null;
  const bodyPreview = doc.getElementById(
    `zotero-prefpane-${config.addonRef}-bodyPreview`,
  ) as HTMLTextAreaElement | null;
  const bodyPreviewRender = doc.getElementById(
    `zotero-prefpane-${config.addonRef}-bodyPreviewRender`,
  ) as HTMLDivElement | null;

  if (!titlePreview || !bodyPreview) return;

  const source = previewData;
  const example = source ? source.data : createExampleItem();
  const sourceLabel = doc.getElementById(
    `zotero-prefpane-${config.addonRef}-previewSourceLabel`,
  );
  if (sourceLabel) {
    sourceLabel.textContent = source
      ? source.label
      : getString("pref-preview-sample");
  }
  try {
    titlePreview.value = buildNoteTitle(example, titleInput?.value || "");
  } catch (e: any) {
    titlePreview.value = getString("pref-preview-title-error", {
      args: { error: e?.message || String(e) },
    });
  }

  const craftPreview = doc.getElementById(
    `zotero-prefpane-${config.addonRef}-craftMarkdownPreview`,
  ) as HTMLTextAreaElement | null;
  if (craftPreview) {
    try {
      craftPreview.value = renderCraftBody(
        example,
        bodyInput?.value || "",
        String(getPref("readingPreset") || "full"),
      ).markdown;
    } catch (e: any) {
      craftPreview.value = getString("pref-preview-body-error", {
        args: { error: e?.message || String(e) },
      });
    }
  }

  let xml = "";
  try {
    xml = buildNoteXml(example, bodyInput?.value || "");
    bodyPreview.value = xml;
  } catch (e: any) {
    bodyPreview.value = getString("pref-preview-body-error", {
      args: { error: e?.message || String(e) },
    });
  }

  // 源码视图下不生成渲染 DOM：此时用户只看 XML，语义转换纯属浪费主线程
  if (
    bodyPreviewRender &&
    !bodyPreviewRender.classList.contains("zws-hidden")
  ) {
    const html = xml ? renderSemanticXml(xml) : "";
    if (html) {
      // XUL 文档内元素直接赋 innerHTML 会被剥掉标签，经游离元素中转再移动子节点
      const tmp = doc.createElement("div");
      tmp.innerHTML = html;
      const nodes = Array.from(tmp.childNodes).filter(
        (n): n is Node => n !== null,
      );
      bodyPreviewRender.replaceChildren(...nodes);
    } else {
      bodyPreviewRender.textContent = getString("pref-preview-invalid-xml");
    }
  }
}
