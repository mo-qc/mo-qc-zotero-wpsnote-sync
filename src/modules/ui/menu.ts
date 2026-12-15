import { showResults } from "./dialogs";
import { removeOperationStatus, showOperationStatus } from "./operationNotice";
/** 右键 / 工具菜单注册（文献笔记 ▸ 生命周期分组） */
import { getString } from "../../utils/locale";
import { hostExportFormats, supportsHostExport } from "../exportSuite";
import { exportItems, exportMarkdownSelection } from "./markdownExport";
import { inspectLiveHostCapabilities } from "./hostCapabilities";
import { getPref, getSyncTargetsLabel } from "../../utils/prefs";
import { getSelectedItems } from "../zoteroItem";
import {
  analyzeItemsQuick,
  openAnalysisWorkbench,
} from "../analysis/workbench";
import { runSync } from "./sync";
import { pullFromAllTargets } from "./pull";
import { openSyncHistory } from "./history";
import { openReadingPreview } from "./previewWindow";
import { openCraftTargetDialog } from "./craftTarget";
import { pkoStore } from "../pko/store";
import {
  getCraftMappedEntry,
  getCraftNoteUrl,
  getMappedNote,
} from "../syncMapping";
import { openUrlSafely } from "./shared";
import { bindUiAction } from "./dispatcher";
import { PREFERENCES_PANE_ID } from "./onboarding";
import { openCandidateWindow } from "./candidateWindow";
export type MenuRegistration = { win: Window; id: string };
export const menuRegistrations: MenuRegistration[] = [];

export function getMenuZoteroPane(
  win: Window,
): ReturnType<typeof Zotero.getActiveZoteroPane> | null {
  return (win as any).ZoteroPane;
}

export function appendMenuItem(
  win: Window,
  popupId: string,
  id: string,
  label: string,
  icon: string,
  onCommand: () => void,
) {
  const doc = win.document;
  const popup = doc.getElementById(popupId);
  if (!popup) {
    ztoolkit.log("Menu popup not found", popupId);
    return;
  }
  doc.getElementById(id)?.remove();
  const item = doc.createXULElement("menuitem");
  item.setAttribute("id", id);
  item.setAttribute("label", label);
  if (icon) item.setAttribute("image", icon);
  item.addEventListener("command", onCommand);
  popup.appendChild(item);
  menuRegistrations.push({ win, id });
}

/** 菜单分组分隔线（按笔记生命周期分段：成稿 / 加工 / 对齐） */
export function appendMenuSeparator(win: Window, popupId: string, id: string) {
  const doc = win.document;
  const popup = doc.getElementById(popupId);
  if (!popup) {
    ztoolkit.log("Menu popup not found", popupId);
    return;
  }
  doc.getElementById(id)?.remove();
  const sep = doc.createXULElement("menuseparator");
  sep.setAttribute("id", id);
  popup.appendChild(sep);
  menuRegistrations.push({ win, id });
}

/**
 * 在 popup 里建一个带独立 menupopup 的子菜单，返回其 menupopup id。
 * 失败（父 popup 不存在）返回 null，调用方可降级平铺到原 popup。
 */
export function appendMenuSubmenu(
  win: Window,
  popupId: string,
  menuId: string,
  submenuPopupId: string,
  label: string,
  icon: string,
): string | null {
  const doc = win.document;
  const popup = doc.getElementById(popupId);
  if (!popup) {
    ztoolkit.log("Menu popup not found", popupId);
    return null;
  }
  doc.getElementById(menuId)?.remove();
  const menu = doc.createXULElement("menu");
  menu.setAttribute("id", menuId);
  menu.setAttribute("label", label);
  if (icon) menu.setAttribute("image", icon);
  const subPopup = doc.createXULElement("menupopup");
  subPopup.setAttribute("id", submenuPopupId);
  menu.appendChild(subPopup);
  popup.appendChild(menu);
  menuRegistrations.push({ win, id: menuId });
  return submenuPopupId;
}

/** 右键快捷：用默认分析指令跑选中的论文，结果写子笔记并同步。 */
export function analyzeSelection(
  selection = getSelectedItems(),
  mode?: "agent" | "single",
) {
  const items = selection.filter(
    (item) => item.isRegularItem && item.isRegularItem(),
  );
  const popup = new ztoolkit.ProgressWindow(addon.data.config.addonName, {
    closeOnClick: true,
    closeTime: 8000,
  });
  if (!items.length) {
    popup
      .createLine({ text: getString("analysis-no-selection"), type: "fail" })
      .show();
    return;
  }
  popup
    .createLine({
      text: getString("analysis-batch-start", {
        args: { n: items.length, name: "" },
      }),
      type: "default",
    })
    .show();
  void analyzeItemsQuick(items, mode)
    .then((result) => {
      if (
        !addon.data.alive ||
        (!result.ok && !result.failed && !result.errors.length)
      )
        return;
      const win = Zotero.getMainWindow();
      if (win && result.syncResults?.length) {
        showResults(
          result.syncResults,
          win,
          Boolean(result.failed || result.errors.length),
        );
      } else if (win)
        showOperationStatus(
          win,
          result.failed || result.errors.length ? "failed" : "done",
        );
    })
    .catch(() => {
      if (!addon.data.alive) return;
      const win = Zotero.getMainWindow();
      if (win) showOperationStatus(win, "failed");
    });
}

export function registerMenus(win: Window) {
  const menuIcon = `chrome://${addon.data.config.addonRef}/content/icons/favicon@0.5x.png`;
  // 菜单在窗口注册时求值一次：设置页改勾选后新开窗口/重启生效
  const targetLabel = getSyncTargetsLabel();

  // 条目右键：全部收进「文献笔记」子菜单，按笔记生命周期分组：
  // 成稿（生成/更新 + AI 深化）→ 对齐（取回）→ 档案
  const itemPopup = appendMenuSubmenu(
    win,
    "zotero-itemmenu",
    "zotero-wpsnote-sync-menu",
    "zotero-wpsnote-sync-submenu-popup",
    getString("menu-submenu-title"),
    menuIcon,
  );

  if (!itemPopup) return;
  const popup = win.document.getElementById(itemPopup);
  if (!popup) return;
  const selected = () => {
    const items = getSelectedItems();
    return items.length === 1 && items[0].isRegularItem()
      ? items[0]
      : undefined;
  };
  const preview = (skeleton = false, annotationFirst = false) => {
    const item = selected();
    if (!item) return;
    void openReadingPreview(item, false, skeleton, annotationFirst).catch(
      () => {
        if (addon.data.alive && !win.closed) showOperationStatus(win, "failed");
      },
    );
  };
  const generateId = "zws-generate-note";
  const previewId = "zws-preview-note";
  const annotationsId = "zws-preview-annotations";
  const candidatesId = "zws-review-candidates";
  appendMenuItem(
    win,
    itemPopup,
    generateId,
    getString("menu-generate-note"),
    menuIcon,
    bindUiAction("generate", async () => {
      const item = selected();
      if (!item) return;
      const mode = getPref("pkoDraftMode");
      if (mode === "skeleton") {
        preview(true);
        return;
      }
      if (
        mode !== "direct" &&
        !(
          await inspectLiveHostCapabilities(
            Zotero as Parameters<typeof inspectLiveHostCapabilities>[0],
          )
        ).agent
      ) {
        showOperationStatus(win, "degraded", [
          `E025: ${getString("pref-cap-agent-degraded")}`,
        ]);
        preview(true);
        return;
      }
      analyzeSelection([item], mode === "direct" ? "single" : "agent");
    }),
  );
  appendMenuItem(
    win,
    itemPopup,
    previewId,
    getString("menu-preview-note"),
    "",
    bindUiAction("preview", () => preview()),
  );
  appendMenuItem(
    win,
    itemPopup,
    candidatesId,
    getString("menu-review-candidates", { args: { n: 0 } }),
    "",
    bindUiAction("review-candidates", () => {
      const item = selected();
      if (item)
        void openCandidateWindow(item).catch((error) =>
          ztoolkit.log("Candidate review failed", error),
        );
    }),
  );
  const candidates = win.document.getElementById(candidatesId);
  candidates?.setAttribute("hidden", "true");
  candidates?.removeAttribute("disabled");
  candidates?.removeAttribute("tooltiptext");

  const openPopup = appendMenuSubmenu(
    win,
    itemPopup,
    "zws-open-in",
    "zws-open-in-popup",
    getString("menu-open-in"),
    "",
  );
  const morePopup = appendMenuSubmenu(
    win,
    itemPopup,
    "zws-more",
    "zws-more-popup",
    getString("menu-more"),
    "",
  );
  if (!openPopup || !morePopup) return;
  appendMenuItem(
    win,
    morePopup,
    annotationsId,
    getString("menu-preview-annotations"),
    "",
    bindUiAction("preview", () => preview(false, true)),
  );
  const links = (item: Zotero.Item) => {
    const key = `${item.libraryID}:${item.key}`;
    const craft = getCraftMappedEntry(key);
    return {
      Craft: craft ? getCraftNoteUrl(craft) : "",
      WPS: getMappedNote(key)?.noteUrl,
      Zotero: `zotero://select/${item.libraryID === Zotero.Libraries.userLibraryID ? "library" : `groups/${Zotero.Groups.getGroupIDFromLibraryID(item.libraryID)}`}/items/${item.key}`,
    };
  };
  const surfaces = ["Craft", "WPS", "Zotero"] as const;
  const actions = {
    Craft: "open-craft",
    WPS: "open-wps",
    Zotero: "open-zotero",
  } as const;
  for (const surface of surfaces) {
    appendMenuItem(
      win,
      openPopup,
      `zws-open-${surface}`,
      getString(`menu-action-${actions[surface]}`),
      "",
      bindUiAction(actions[surface], () => {
        const item = selected();
        const url = item && links(item)[surface];
        if (url) openUrlSafely(url);
      }),
    );
  }
  let menuRequest = 0;
  popup.addEventListener("popupshowing", (event: Event) => {
    if (event.target !== popup) return;
    const request = ++menuRequest;
    const item = selected();
    for (const [id, action] of [
      [generateId, "generate"],
      [previewId, "preview"],
      [annotationsId, "preview"],
    ] as const) {
      const node = win.document.getElementById(id);
      node?.toggleAttribute("disabled", !item);
      if (item) node?.removeAttribute("tooltiptext");
      else
        node?.setAttribute(
          "tooltiptext",
          getString(`menu-action-${action}-disabled`),
        );
    }
    const urls = item && links(item);
    for (const surface of surfaces) {
      const link = win.document.getElementById(`zws-open-${surface}`);
      link?.toggleAttribute("disabled", !urls?.[surface]);
      link?.setAttribute(
        "tooltiptext",
        urls?.[surface]
          ? ""
          : getString(`menu-action-${actions[surface]}-disabled`),
      );
    }
    candidates?.setAttribute("hidden", "true");
    candidates?.toggleAttribute("disabled", !item);
    if (!item || !candidates) return;
    void pkoStore
      .readOnly(`${item.libraryID}:${item.key}`)
      .then((pko) => {
        const n =
          pko?.candidates.filter((entry) => entry.decision === "pending")
            .length ?? 0;
        const hasHistory = pko?.versions.some(
          (entry) => entry.reason === "finalized",
        );
        if (
          request !== menuRequest ||
          !candidates.isConnected ||
          selected()?.id !== item.id
        )
          return;
        if (n > 0) {
          candidates.setAttribute(
            "label",
            getString("menu-review-candidates", { args: { n } }),
          );
          candidates.removeAttribute("hidden");
        } else if (hasHistory || pko?.composeTree) {
          candidates.setAttribute(
            "label",
            getString(
              hasHistory
                ? "candidate-history-title"
                : "candidate-final-preview",
            ),
          );
          candidates.removeAttribute("hidden");
        } else {
          candidates.setAttribute("hidden", "true");
        }
      })
      .catch((error) =>
        ztoolkit.log("Could not read pending candidates", error),
      );
  });
  popup.addEventListener("popuphiding", (event: Event) => {
    if (event.target === popup) menuRequest++;
  });

  appendMenuItem(
    win,
    morePopup,
    "zws-capability-report",
    getString("menu-capability-report"),
    "",
    bindUiAction("capability", () =>
      Zotero.Utilities.Internal.openPreferences(PREFERENCES_PANE_ID),
    ),
  );

  appendMenuItem(
    win,
    morePopup,
    "zws-craft-target-menuitem",
    getString("menu-action-craft-target"),
    "",
    bindUiAction("craft-target", () => {
      const item = selected();
      if (item) void openCraftTargetDialog(item);
    }),
  );

  // ── 成稿：生成 / 更新笔记内容 ──
  appendMenuItem(
    win,
    morePopup,
    "zotero-wpsnote-sync-menuitem",
    getString("menu-sync-to", { args: { target: targetLabel } }),
    menuIcon,
    bindUiAction("sync", () => runSync(false, getMenuZoteroPane(win))),
  );
  appendMenuItem(
    win,
    morePopup,
    "zotero-wpsnote-sync-force-menuitem",
    getString("menu-force-sync-to-wpsnote", { args: { target: targetLabel } }),
    menuIcon,
    bindUiAction("force-sync", () => runSync(true, getMenuZoteroPane(win))),
  );
  // ── 成稿 · AI 分析：单篇快捷 + 工作台（批量 / 换指令）──
  const aiPopup =
    appendMenuSubmenu(
      win,
      morePopup,
      "zotero-wpsnote-sync-ai-menu",
      "zotero-wpsnote-sync-ai-submenu-popup",
      getString("menu-analysis-group"),
      "",
    ) ?? morePopup;

  // command 事件可能被 menupopup 层捕获监听拦截，补 click 双保险并加锁防双触发。
  let analyzeBusy = false;
  const runQuick = bindUiAction("generate", () => {
    if (analyzeBusy) return;
    analyzeBusy = true;
    // analyzeSelection 内部是异步的模型调用 + 写笔记：busy 必须覆盖整个任务，
    // 否则启动后立即复位，command / click 双通道会触发两次分析
    Promise.resolve()
      .then(() => analyzeSelection())
      .catch((e) => ztoolkit.log("Quick analysis failed", e))
      .finally(() => {
        analyzeBusy = false;
      });
  });
  appendMenuItem(
    win,
    aiPopup,
    "zotero-wpsnote-sync-analysis-menuitem",
    getString("menu-analysis-item"),
    menuIcon,
    runQuick,
  );
  win.document
    .getElementById("zotero-wpsnote-sync-analysis-menuitem")
    ?.addEventListener("click", runQuick);
  appendMenuItem(
    win,
    aiPopup,
    "zotero-wpsnote-sync-analysis-workbench-menuitem",
    getString("menu-analysis-workbench"),
    menuIcon,
    bindUiAction("workbench", () => void openAnalysisWorkbench()),
  );

  // ── 对齐：取回远端修改（合并 WPS / Craft 入口）+ 档案 ──
  appendMenuSeparator(win, morePopup, "zotero-wpsnote-sync-menu-sep-pull");
  appendMenuItem(
    win,
    morePopup,
    "zotero-wpsnote-sync-pull-menuitem",
    getString("menu-pull-remote", { args: { target: targetLabel } }),
    menuIcon,
    bindUiAction("pull", () => void pullFromAllTargets()),
  );
  appendMenuItem(
    win,
    morePopup,
    "zotero-wpsnote-sync-archive-menuitem",
    getString("menu-sync-history"),
    menuIcon,
    bindUiAction("history", () => openSyncHistory()),
  );

  const exportPopup =
    appendMenuSubmenu(
      win,
      morePopup,
      "zws-export-copy",
      "zws-export-copy-popup",
      getString("menu-export-copy"),
      "",
    ) ?? morePopup;
  appendMenuItem(
    win,
    exportPopup,
    "zotero-wpsnote-sync-export-markdown-menuitem",
    getString("menu-export-markdown"),
    "",
    bindUiAction("export", () => void exportMarkdownSelection()),
  );

  const labels = {
    docx: "DOCX",
    mm: "FreeMind (.mm)",
    tex: "LaTeX (.tex + .bib)",
  };
  for (const format of hostExportFormats) {
    const id = `zws-export-${format}`;
    appendMenuItem(
      win,
      exportPopup,
      id,
      labels[format],
      "",
      bindUiAction(
        "export",
        () => void exportItems(getSelectedItems(), format),
      ),
    );
    win.document
      .getElementById(exportPopup)
      ?.addEventListener("popupshowing", () => {
        const node = win.document.getElementById(id);
        node?.toggleAttribute("hidden", !supportsHostExport(format));
      });
  }

  // 文件夹右键：2 项收进同名子菜单
  const collectionPopup =
    appendMenuSubmenu(
      win,
      "zotero-collectionmenu",
      "zotero-wpsnote-sync-collection-menu",
      "zotero-wpsnote-sync-collection-submenu-popup",
      getString("menu-submenu-title"),
      menuIcon,
    ) ?? "zotero-collectionmenu";

  appendMenuItem(
    win,
    collectionPopup,
    "zotero-wpsnote-sync-collection-menuitem",
    getString("menu-sync-collection-to-wpsnote", {
      args: { target: targetLabel },
    }),
    menuIcon,
    bindUiAction("sync", () => runSync(false, getMenuZoteroPane(win))),
  );
  appendMenuItem(
    win,
    collectionPopup,
    "zotero-wpsnote-sync-force-collection-menuitem",
    getString("menu-force-sync-collection-to-wpsnote", {
      args: { target: targetLabel },
    }),
    menuIcon,
    bindUiAction("force-sync", () => runSync(true, getMenuZoteroPane(win))),
  );
  appendMenuItem(
    win,
    "menu_ToolsPopup",
    "zotero-wpsnote-sync-history-menuitem",
    getString("menu-sync-history"),
    menuIcon,
    bindUiAction("history", () => openSyncHistory()),
  );

  // 同步目标文案实时化：targetLabel 只在菜单注册时求值一次，
  // 用户在设置页改勾选后菜单仍显示旧目标（误以为勾选无效）。
  // 挂 popupshowing 每次打开菜单时按当前勾选重算同步项 label。
  const refreshSyncMenuLabels = () => {
    const target = getSyncTargetsLabel();
    const pairs: Array<[string, string]> = [
      [
        "zotero-wpsnote-sync-menuitem",
        getString("menu-sync-to", { args: { target } }),
      ],
      [
        "zotero-wpsnote-sync-force-menuitem",
        getString("menu-force-sync-to-wpsnote", { args: { target } }),
      ],
      [
        "zotero-wpsnote-sync-pull-menuitem",
        getString("menu-pull-remote", { args: { target } }),
      ],
      [
        "zotero-wpsnote-sync-collection-menuitem",
        getString("menu-sync-collection-to-wpsnote", { args: { target } }),
      ],
      [
        "zotero-wpsnote-sync-force-collection-menuitem",
        getString("menu-force-sync-collection-to-wpsnote", {
          args: { target },
        }),
      ],
    ];
    for (const [id, label] of pairs) {
      win.document.getElementById(id)?.setAttribute("label", label);
    }
  };
  for (const popupId of [itemPopup, collectionPopup]) {
    const popup = win.document.getElementById(popupId);
    if (!popup) continue;
    const prev = (popup as any).__zwsLabelRefresh as EventListener | undefined;
    if (prev) popup.removeEventListener("popupshowing", prev);
    (popup as any).__zwsLabelRefresh = refreshSyncMenuLabels;
    popup.addEventListener("popupshowing", refreshSyncMenuLabels);
  }
}

export function unregisterMenus(win?: Window) {
  for (const window of win ? [win] : Zotero.getMainWindows())
    removeOperationStatus(window);
  for (let i = menuRegistrations.length - 1; i >= 0; i--) {
    const reg = menuRegistrations[i];
    if (win && reg.win !== win) continue;
    try {
      reg.win.document.getElementById(reg.id)?.remove();
    } catch (e) {
      ztoolkit.log("Failed to remove menuitem", reg.id, e);
    }
    menuRegistrations.splice(i, 1);
  }
}
