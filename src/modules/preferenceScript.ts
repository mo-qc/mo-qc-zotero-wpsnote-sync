import { bindConnectionSettings } from "./ui/connectionSettings";
import { getPref, setPref, getAutoSyncLibraryIds } from "../utils/prefs";
import { openSyncHistory } from "./ui/history";
import { createCapabilityProbe } from "./ui/capabilityProbe";
import { testExportDirectory } from "./exportDirectory";
import { config } from "../../package.json";
import { bindReadingSettings } from "./ui/readingSettings";
import { bindCraftIndexTemplateEditor } from "./ui/craftIndexTemplateEditor";
import { bindCraftLibrarySettings } from "./ui/craftLibrarySettings";
import { bindNoteTemplateSettings } from "./ui/noteTemplateSettings";
import {
  bindPreferenceDisclosure,
  bindPreferenceTabs,
} from "./ui/preferenceTabs";
import { restartChangePoller } from "./changePoller";
import { getString } from "../utils/locale";
import { injectNativeStyles } from "../utils/nativeStyles";
import { generateAccessToken } from "../utils/secret";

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
  // Native menulists cache the selected label when their value is assigned.
  await _window.document.l10n?.translateElements(
    Array.from(_window.document.querySelectorAll("menuitem[data-l10n-id]")),
  );
  bindPrefEvents();
}

const XUL_NS = "http://www.mozilla.org/keymaster/gatekeeper/there.is.only.xul";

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

function bindPrefEvents() {
  const doc = addon.data.prefs?.window.document;
  if (!doc) return;

  const directoryProbe = createCapabilityProbe(() => {});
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
  bindNoteTemplateSettings(doc);
  bindCraftIndexTemplateEditor(doc);
  const cleanupCraftLibrary = bindCraftLibrarySettings(doc);
  doc.defaultView?.addEventListener("unload", cleanupCraftLibrary, {
    once: true,
  });
  buildLibraryList(doc);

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
  bindConnectionSettings(doc);
  doc
    .getElementById("zws-settings-history")
    ?.addEventListener("click", openSyncHistory);

  ztoolkit.log("Preference window loaded", config.addonRef);
}
