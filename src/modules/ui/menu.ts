import { mappingKeyFor } from "../syncMapping";
import { showResults } from "./syncResults";
import { removeOperationStatus, showOperationStatus } from "./operationNotice";
/** 右键 / 工具菜单注册（文献笔记 ▸ 生命周期分组） */
import { getString } from "../../utils/locale";
import { hostExportFormats, supportsHostExport } from "../exportSuite";
import { exportItems, exportMarkdownSelection } from "./markdownExport";
import {
  getPref,
  getSyncTargets,
  getSyncTargetsLabel,
} from "../../utils/prefs";
import { getSelectedItems } from "../zoteroItem";
import { analyzeItemsQuick } from "../analysis/workbench";
import { runSync } from "./sync";
import { pullFromAllTargets } from "./pull";
import { openSyncHistory } from "./history";
import { openSyncSettings } from "./onboarding";
import { getNoteProfile } from "../../utils/noteProfile";
import { pkoStore } from "../pko/store";
import { bindUiAction } from "./dispatcher";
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
export async function analyzeSelection(
  selection = getSelectedItems(),
  mode?: "agent" | "single",
): Promise<void> {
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
  await analyzeItemsQuick(items, mode)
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
  const targetLabel = getSyncTargetsLabel();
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
  const selection = () => getSelectedItems(getMenuZoteroPane(win) ?? undefined);
  appendMenuItem(
    win,
    itemPopup,
    "zotero-wpsnote-sync-menuitem",
    getString("menu-sync-to", { args: { target: targetLabel } }),
    menuIcon,
    bindUiAction("sync", () =>
      getSyncTargets().length
        ? runSync(false, getMenuZoteroPane(win) ?? undefined, "items")
        : openSyncSettings(),
    ),
  );
  appendMenuItem(
    win,
    itemPopup,
    "zotero-wpsnote-sync-pull-menuitem",
    getString("menu-pull-snapshot"),
    menuIcon,
    bindUiAction("pull", () => pullFromAllTargets(selection())),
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
    bindUiAction("export", () => void exportMarkdownSelection(selection())),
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
      bindUiAction("export", () => void exportItems(selection(), format)),
    );
    win.document
      .getElementById(exportPopup)
      ?.addEventListener("popupshowing", () => {
        const node = win.document.getElementById(id);
        node?.toggleAttribute("hidden", !supportsHostExport(format));
      });
  }

  appendMenuSeparator(win, itemPopup, "zws-sync-tools-divider");
  appendMenuItem(
    win,
    itemPopup,
    "zws-item-history",
    getString("menu-sync-history"),
    "",
    bindUiAction("history", () => openSyncHistory()),
  );
  const more =
    appendMenuSubmenu(
      win,
      itemPopup,
      "zws-sync-tools",
      "zws-sync-tools-popup",
      getString("menu-sync-tools"),
      "",
    ) ?? itemPopup;
  appendMenuItem(
    win,
    more,
    "zotero-wpsnote-sync-force-menuitem",
    getString("menu-force-sync-to-wpsnote", { args: { target: targetLabel } }),
    menuIcon,
    bindUiAction("force-sync", () =>
      runSync(true, getMenuZoteroPane(win) ?? undefined, "items"),
    ),
  );
  appendMenuItem(
    win,
    more,
    "zws-sync-paper",
    getString("pref-paper-manual"),
    menuIcon,
    bindUiAction("force-sync", () =>
      runSync(
        true,
        getMenuZoteroPane(win) ?? undefined,
        "items",
        undefined,
        true,
      ),
    ),
  );
  const selected = () => {
    const items = selection();
    return items.length === 1 && items[0].isRegularItem?.()
      ? items[0]
      : undefined;
  };
  appendMenuItem(
    win,
    more,
    "zws-read-legacy-draft",
    getString("candidate-history-title"),
    "",
    bindUiAction("preview", async () => {
      const item = selected();
      if (!item) return;
      const saved = await pkoStore.readOnly(mappingKeyFor(item));
      const markdown = saved?.composeTree?.slots
        .map((slot) => "## " + slot.heading + "\n\n" + slot.rendered)
        .join("\n\n");
      if (!markdown) return;
      const copy = Services.prompt.confirm(
        win,
        getString("candidate-history-title"),
        markdown,
      );
      if (copy) {
        const clipboard = Cc[
          "@mozilla.org/widget/clipboardhelper;1"
        ].getService(Ci.nsIClipboardHelper);
        clipboard.copyString(markdown);
      }
    }),
  );

  for (const target of ["wps", "craft"] as const) {
    appendMenuItem(
      win,
      more,
      "zws-sync-only-" + target,
      getString("menu-sync-to", {
        args: { target: getSyncTargetsLabel([target]) },
      }),
      "",
      bindUiAction("sync", () =>
        runSync(false, getMenuZoteroPane(win) ?? undefined, "items", target),
      ),
    );
  }
  appendMenuItem(
    win,
    more,
    "zws-item-settings",
    getString("menu-sync-settings"),
    "",
    bindUiAction("capability", () => openSyncSettings()),
  );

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
    bindUiAction("sync", () =>
      getSyncTargets().length
        ? runSync(false, getMenuZoteroPane(win) ?? undefined, "collection")
        : openSyncSettings(),
    ),
  );
  appendMenuItem(
    win,
    "menu_ToolsPopup",
    "zotero-wpsnote-sync-history-menuitem",
    getString("menu-sync-history"),
    menuIcon,
    bindUiAction("history", () => openSyncHistory()),
  );

  appendMenuItem(
    win,
    "menu_ToolsPopup",
    "zws-tools-settings",
    getString("menu-sync-settings"),
    "",
    bindUiAction("capability", () => openSyncSettings()),
  );
  const refreshSyncMenuLabels = () => {
    const items = selection();
    const eligible = items.some(
      (item) => !item.deleted && (item.isRegularItem?.() || item.isNote?.()),
    );
    const mapped = items.some((item) => {
      const profile = getNoteProfile(mappingKeyFor(item));
      return profile?.craft.id || profile?.wps.id;
    });
    const targets = getSyncTargets();
    for (const single of ["wps", "craft"] as const)
      win.document
        .getElementById("zws-sync-only-" + single)
        ?.toggleAttribute("hidden", targets.length < 2 || !eligible);
    const target = getSyncTargetsLabel(targets);
    const pairs = [
      ["zotero-wpsnote-sync-menuitem", "menu-sync-to"],
      ["zotero-wpsnote-sync-force-menuitem", "menu-force-sync-to-wpsnote"],
      [
        "zotero-wpsnote-sync-collection-menuitem",
        "menu-sync-collection-to-wpsnote",
      ],
    ] as const;
    for (const [id, key] of pairs)
      win.document
        .getElementById(id)
        ?.setAttribute(
          "label",
          targets.length
            ? getString(key, { args: { target } })
            : getString("menu-sync-settings"),
        );
    win.document
      .getElementById("zotero-wpsnote-sync-menuitem")
      ?.toggleAttribute("disabled", Boolean(targets.length && !eligible));
    win.document
      .getElementById("zotero-wpsnote-sync-force-menuitem")
      ?.toggleAttribute("hidden", !targets.length || !eligible);
    win.document
      .getElementById("zotero-wpsnote-sync-pull-menuitem")
      ?.toggleAttribute("hidden", !mapped);
    win.document
      .getElementById("zws-read-legacy-draft")
      ?.toggleAttribute("hidden", !selected());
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
