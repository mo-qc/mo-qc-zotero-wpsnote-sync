/** 右键 / 工具菜单注册（文献笔记 ▸ 生命周期分组） */
import { getString } from "../../utils/locale";
import { hostExportFormats, supportsHostExport } from "../exportSuite";
import { exportItems, exportMarkdownSelection } from "./markdownExport";
import { getSyncTargetsLabel } from "../../utils/prefs";
import { getSelectedItems } from "../zoteroItem";
import {
  analyzeItemsQuick,
  openAnalysisWorkbench,
} from "../analysis/workbench";
import { runSync } from "./sync";
import { pullFromAllTargets } from "./pull";
import { openSyncHistory } from "./history";
export type MenuRegistration = { win: Window; id: string };
export const menuRegistrations: MenuRegistration[] = [];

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
export function analyzeSelection() {
  const items = getSelectedItems().filter(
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
  void analyzeItemsQuick(items)
    .then((result) => {
      popup
        .createLine({
          text: result.ok
            ? getString("analysis-done", {
                args: { title: items[0].getField("title") || "" },
              })
            : getString("analysis-failed", {
                args: { error: result.errors[0] || "unknown" },
              }),
          type: result.errors.length ? "warning" : "success",
        })
        .show();
      if (result.ok) {
        for (const error of result.errors) {
          popup.createLine({ text: error, type: "warning" }).show();
        }
      }
    })
    .catch((error) => {
      popup
        .createLine({
          text: getString("analysis-failed", {
            args: { error: String(error?.message || error).slice(0, 120) },
          }),
          type: "error",
        })
        .show();
    });
}

export function registerMenus(win: Window) {
  const menuIcon = `chrome://${addon.data.config.addonRef}/content/icons/favicon@0.5x.png`;
  // 菜单在窗口注册时求值一次：设置页改勾选后新开窗口/重启生效
  const targetLabel = getSyncTargetsLabel();

  // 条目右键：全部收进「文献笔记」子菜单，按笔记生命周期分组：
  // 成稿（生成/更新 + AI 深化）→ 对齐（取回）→ 档案
  const itemPopup =
    appendMenuSubmenu(
      win,
      "zotero-itemmenu",
      "zotero-wpsnote-sync-menu",
      "zotero-wpsnote-sync-submenu-popup",
      getString("menu-submenu-title"),
      menuIcon,
    ) ?? "zotero-itemmenu";

  // ── 成稿：生成 / 更新笔记内容 ──
  appendMenuItem(
    win,
    itemPopup,
    "zotero-wpsnote-sync-menuitem",
    getString("menu-sync-to", { args: { target: targetLabel } }),
    menuIcon,
    () => {
      runSync();
    },
  );
  appendMenuItem(
    win,
    itemPopup,
    "zotero-wpsnote-sync-force-menuitem",
    getString("menu-force-sync-to-wpsnote", { args: { target: targetLabel } }),
    menuIcon,
    () => {
      runSync(true);
    },
  );
  // ── 成稿 · AI 分析：单篇快捷 + 工作台（批量 / 换指令）──
  const aiPopup =
    appendMenuSubmenu(
      win,
      itemPopup,
      "zotero-wpsnote-sync-ai-menu",
      "zotero-wpsnote-sync-ai-submenu-popup",
      getString("menu-analysis-group"),
      "",
    ) ?? itemPopup;

  // command 事件可能被 menupopup 层捕获监听拦截，补 click 双保险并加锁防双触发。
  let analyzeBusy = false;
  const runQuick = () => {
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
  };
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
    () => {
      void openAnalysisWorkbench();
    },
  );

  // ── 对齐：取回远端修改（合并 WPS / Craft 入口）+ 档案 ──
  appendMenuSeparator(win, itemPopup, "zotero-wpsnote-sync-menu-sep-pull");
  appendMenuItem(
    win,
    itemPopup,
    "zotero-wpsnote-sync-pull-menuitem",
    getString("menu-pull-remote", { args: { target: targetLabel } }),
    menuIcon,
    () => {
      void pullFromAllTargets();
    },
  );
  appendMenuItem(
    win,
    itemPopup,
    "zotero-wpsnote-sync-archive-menuitem",
    getString("menu-sync-history"),
    menuIcon,
    () => {
      openSyncHistory();
    },
  );

  const exportPopup =
    appendMenuSubmenu(
      win,
      itemPopup,
      "zws-export-copy",
      "zws-export-copy-popup",
      getString("menu-export-copy"),
      "",
    ) ?? itemPopup;
  appendMenuItem(
    win,
    exportPopup,
    "zotero-wpsnote-sync-export-markdown-menuitem",
    getString("menu-export-markdown"),
    "",
    () => void exportMarkdownSelection(),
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
      () => void exportItems(getSelectedItems(), format),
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
    () => {
      runSync();
    },
  );
  appendMenuItem(
    win,
    collectionPopup,
    "zotero-wpsnote-sync-force-collection-menuitem",
    getString("menu-force-sync-collection-to-wpsnote", {
      args: { target: targetLabel },
    }),
    menuIcon,
    () => {
      runSync(true);
    },
  );
  appendMenuItem(
    win,
    "menu_ToolsPopup",
    "zotero-wpsnote-sync-history-menuitem",
    getString("menu-sync-history"),
    menuIcon,
    () => {
      openSyncHistory();
    },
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
