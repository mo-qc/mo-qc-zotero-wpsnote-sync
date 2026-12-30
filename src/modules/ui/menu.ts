import { mappingKeyFor } from "../syncMapping";
import { showResults } from "./syncResults";
import { showOperationStatus } from "./operationNotice";
/** 右键 / 工具菜单注册（文献笔记 ▸ 生命周期分组） */
import { getString } from "../../utils/locale";
import { hostExportFormats, supportsHostExport } from "../exportSuite";
import { exportItems, exportMarkdownSelection } from "./markdownExport";
import {
  getPref,
  getSyncTargets,
  getSyncTargetsLabel,
} from "../../utils/prefs";
import { getCollectionItems, getSelectedItems } from "../zoteroItem";
import { analyzeItemsQuick } from "../analysis/workbench";
import { runSyncForSelection } from "./sync";
import { pullFromAllTargets } from "./pull";
import { openSyncHistory } from "./history";
import { openSyncSettings } from "./onboarding";
import { getNoteProfile } from "../../utils/noteProfile";
import { pkoStore } from "../pko/store";
import { bindUiAction } from "./dispatcher";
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

type MenuContext = _ZoteroTypes.MenuManager.BaseMenuContext;
type LibraryMenuContext = _ZoteroTypes.MenuManager.LibraryMenuContext & {
  collectionTreeRows?: Zotero.CollectionTreeRow[];
};
type MenuData<Context> = _ZoteroTypes.MenuManager.MenuData<Context>;
const registeredMenuIds: string[] = [];

function menuItem<Context extends MenuContext>(
  id: string,
  label: string | ((context: Context) => string),
  options: MenuData<Context>,
): MenuData<Context> {
  return {
    ...options,
    onShowing(event, context) {
      context.menuElem.id = id;
      context.menuElem.setAttribute(
        "label",
        typeof label === "string" ? label : label(context),
      );
      options.onShowing?.(event, context);
    },
  };
}

function eligibleForSync(item: Zotero.Item) {
  return !item.deleted && (item.isRegularItem?.() || item.isNote?.());
}

function selectedPaper(items?: Zotero.Item[]) {
  return items?.length === 1 && items[0].isRegularItem?.()
    ? items[0]
    : undefined;
}

function selectedCollection({ collectionTreeRows }: LibraryMenuContext) {
  const row =
    collectionTreeRows?.length === 1 ? collectionTreeRows[0] : undefined;
  return row?.isCollection() ? (row.ref as Zotero.Collection) : undefined;
}

export function registerMenus() {
  if (registeredMenuIds.length) return;
  const { addonID: pluginID, addonRef } = addon.data.config;
  const icon = `chrome://${addonRef}/content/icons/favicon@0.5x.png`;
  const syncLabel = (
    key:
      | "menu-sync-to"
      | "menu-force-sync-to-wpsnote"
      | "menu-sync-collection-to-wpsnote",
    targets = getSyncTargets(),
  ) =>
    targets.length
      ? getString(key, { args: { target: getSyncTargetsLabel(targets) } })
      : getString("menu-sync-settings");
  const itemMenu = (
    id: string,
    label: string | (() => string),
    options: MenuData<LibraryMenuContext>,
  ) => menuItem(id, label, options);
  const syncSelection = (
    context: LibraryMenuContext,
    options?: Parameters<typeof runSyncForSelection>[2],
  ) =>
    runSyncForSelection(
      context.items ?? [],
      context.menuElem.ownerDocument?.defaultView ?? null,
      options,
    );

  const item = Zotero.MenuManager.registerMenu({
    menuID: "zws-item-menu",
    pluginID,
    target: "main/library/item",
    menus: [
      itemMenu("zotero-wpsnote-sync-menu", getString("menu-submenu-title"), {
        menuType: "submenu",
        icon,
        menus: [
          itemMenu(
            "zotero-wpsnote-sync-menuitem",
            () => syncLabel("menu-sync-to"),
            {
              menuType: "menuitem",
              icon,
              onShowing: (_event, context) =>
                context.setEnabled(
                  !getSyncTargets().length ||
                    Boolean(context.items?.some(eligibleForSync)),
                ),
              onCommand: (_event, context) =>
                void bindUiAction("sync", () =>
                  getSyncTargets().length
                    ? syncSelection(context)
                    : openSyncSettings(),
                )(),
            },
          ),
          itemMenu(
            "zotero-wpsnote-sync-pull-menuitem",
            getString("menu-pull-snapshot"),
            {
              menuType: "menuitem",
              icon,
              onShowing: (_event, context) =>
                context.setVisible(
                  Boolean(
                    context.items?.some((item) => {
                      const profile = getNoteProfile(mappingKeyFor(item));
                      return profile?.craft.id || profile?.wps.id;
                    }),
                  ),
                ),
              onCommand: (_event, { items }) =>
                void bindUiAction("pull", () =>
                  pullFromAllTargets(items ?? []),
                )(),
            },
          ),
          itemMenu("zws-export-copy", getString("menu-export-copy"), {
            menuType: "submenu",
            menus: [
              itemMenu(
                "zotero-wpsnote-sync-export-markdown-menuitem",
                getString("menu-export-markdown"),
                {
                  menuType: "menuitem",
                  onCommand: (_event, { items }) =>
                    void bindUiAction("export", () =>
                      exportMarkdownSelection(items ?? []),
                    )(),
                },
              ),
              ...hostExportFormats.map((format) =>
                itemMenu(
                  "zws-export-" + format,
                  {
                    docx: "DOCX",
                    mm: "FreeMind (.mm)",
                    tex: "LaTeX (.tex + .bib)",
                  }[format],
                  {
                    menuType: "menuitem",
                    onShowing: (_event, context) =>
                      context.setVisible(supportsHostExport(format)),
                    onCommand: (_event, { items }) =>
                      void bindUiAction("export", () =>
                        exportItems(items ?? [], format),
                      )(),
                  },
                ),
              ),
            ],
          }),
          { menuType: "separator" },
          itemMenu("zws-item-history", getString("menu-sync-history"), {
            menuType: "menuitem",
            onCommand: bindUiAction("history", openSyncHistory),
          }),
          itemMenu("zws-sync-tools", getString("menu-sync-tools"), {
            menuType: "submenu",
            menus: [
              itemMenu(
                "zotero-wpsnote-sync-force-menuitem",
                () => syncLabel("menu-force-sync-to-wpsnote"),
                {
                  menuType: "menuitem",
                  icon,
                  onShowing: (_event, context) =>
                    context.setVisible(
                      Boolean(
                        getSyncTargets().length &&
                        context.items?.some(eligibleForSync),
                      ),
                    ),
                  onCommand: (_event, context) =>
                    void bindUiAction("force-sync", () =>
                      syncSelection(context, { force: true }),
                    )(),
                },
              ),
              itemMenu("zws-sync-paper", getString("pref-paper-manual"), {
                menuType: "menuitem",
                icon,
                onCommand: (_event, context) =>
                  void bindUiAction("force-sync", () =>
                    syncSelection(context, { force: true, choosePaper: true }),
                  )(),
              }),
              itemMenu(
                "zws-read-legacy-draft",
                getString("candidate-history-title"),
                {
                  menuType: "menuitem",
                  onShowing: (_event, context) =>
                    context.setVisible(Boolean(selectedPaper(context.items))),
                  onCommand: (_event, context) =>
                    void bindUiAction("preview", () =>
                      readLegacyDraft(context),
                    )(),
                },
              ),
              ...(["wps", "craft"] as const).map((target) =>
                itemMenu(
                  "zws-sync-only-" + target,
                  () => syncLabel("menu-sync-to", [target]),
                  {
                    menuType: "menuitem",
                    onShowing: (_event, context) =>
                      context.setVisible(
                        Boolean(
                          getSyncTargets().length > 1 &&
                          context.items?.some(eligibleForSync),
                        ),
                      ),
                    onCommand: (_event, context) =>
                      void bindUiAction("sync", () =>
                        syncSelection(context, { targetOnly: target }),
                      )(),
                  },
                ),
              ),
              itemMenu("zws-item-settings", getString("menu-sync-settings"), {
                menuType: "menuitem",
                onCommand: bindUiAction("capability", openSyncSettings),
              }),
            ],
          }),
        ],
      }),
    ],
  });
  const collection = Zotero.MenuManager.registerMenu({
    menuID: "zws-collection-menu",
    pluginID,
    target: "main/library/collection",
    menus: [
      itemMenu(
        "zotero-wpsnote-sync-collection-menu",
        getString("menu-submenu-title"),
        {
          menuType: "submenu",
          icon,
          onShowing: (_event, context) =>
            context.setVisible(Boolean(selectedCollection(context))),
          menus: [
            itemMenu(
              "zotero-wpsnote-sync-collection-menuitem",
              () => syncLabel("menu-sync-collection-to-wpsnote"),
              {
                menuType: "menuitem",
                icon,
                onCommand: (_event, context) =>
                  void bindUiAction("sync", () => {
                    const collection = selectedCollection(context);
                    if (!collection) return;
                    if (!getSyncTargets().length) return openSyncSettings();
                    return runSyncForSelection(
                      getCollectionItems(collection),
                      context.menuElem.ownerDocument?.defaultView ?? null,
                      { fromCollection: true },
                    );
                  })(),
              },
            ),
          ],
        },
      ),
    ],
  });
  const tools = Zotero.MenuManager.registerMenu({
    menuID: "zws-tools-menu",
    pluginID,
    target: "main/menubar/tools",
    menus: [
      menuItem<_ZoteroTypes.MenuManager.MenubarMenuContext>(
        "zotero-wpsnote-sync-history-menuitem",
        getString("menu-sync-history"),
        {
          menuType: "menuitem",
          icon,
          onCommand: bindUiAction("history", openSyncHistory),
        },
      ),
      menuItem<_ZoteroTypes.MenuManager.MenubarMenuContext>(
        "zws-tools-settings",
        getString("menu-sync-settings"),
        {
          menuType: "menuitem",
          onCommand: bindUiAction("capability", openSyncSettings),
        },
      ),
    ],
  });
  for (const id of [item, collection, tools]) {
    if (id) registeredMenuIds.push(id);
  }
}

async function readLegacyDraft(context: LibraryMenuContext) {
  const item = selectedPaper(context.items);
  if (!item) return;
  const win = context.menuElem.ownerDocument?.defaultView ?? null;
  const saved = await pkoStore.readOnly(mappingKeyFor(item));
  const markdown = saved?.composeTree?.slots
    .map((slot) => "## " + slot.heading + "\n\n" + slot.rendered)
    .join("\n\n");
  if (!markdown || !win || win.closed) return;
  if (
    Services.prompt.confirm(win, getString("candidate-history-title"), markdown)
  ) {
    Cc["@mozilla.org/widget/clipboardhelper;1"]
      .getService(Ci.nsIClipboardHelper)
      .copyString(markdown);
  }
}

export function unregisterMenus() {
  for (const id of registeredMenuIds.splice(0))
    Zotero.MenuManager.unregisterMenu(id);
}
