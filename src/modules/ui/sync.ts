import { findPaperSources } from "../syncPaper";
import { removeOperationStatus, showOperationStatus } from "./operationNotice";
/** Manual synchronization with a fixed selection and visible target. */
import { getString } from "../../utils/locale";
import {
  getPref,
  getSyncTargets,
  getSyncTargetsLabel,
  hasSyncConnection,
  type SyncTarget,
} from "../../utils/prefs";
import { getSelectedItems, getSelectedCollectionItems } from "../zoteroItem";
import { openSyncSettings } from "./onboarding";
import { syncSelectedItems } from "../syncEngine";
import { parseDefaultTags } from "./shared";
import { promptConflict, resetConflictBatchChoice } from "./dialogs";
import { showResults } from "./syncResults";
export async function runSync(
  force = false,
  pane?: ReturnType<typeof Zotero.getActiveZoteroPane> | null,
  scope?: "items" | "collection",
  targetOnly?: SyncTarget,
  choosePaper = false,
) {
  const win =
    pane === undefined
      ? Zotero.getMainWindow()
      : (pane?.window ?? Zotero.getMainWindow());
  const selected = getSelectedItems(pane);
  const fromCollection = scope === "collection" || (!scope && !selected.length);
  return runSyncForSelection(
    fromCollection ? getSelectedCollectionItems(pane) : selected,
    win,
    { force, fromCollection, targetOnly, choosePaper },
  );
}

export async function runSyncForSelection(
  selection: readonly Zotero.Item[],
  win: Window | null,
  {
    force = false,
    fromCollection = false,
    targetOnly,
    choosePaper = false,
  }: {
    force?: boolean;
    fromCollection?: boolean;
    targetOnly?: SyncTarget;
    choosePaper?: boolean;
  } = {},
) {
  const items = selection.filter(
    (item) => !item.deleted && (item.isRegularItem?.() || item.isNote?.()),
  );
  if (!items.length) {
    if (win)
      showOperationStatus(win, "failed", [
        getString(
          fromCollection ? "menu-sync-empty-collection" : "err-no-selection",
        ),
      ]);
    return;
  }

  const enabled = getSyncTargets().filter(
    (target) => !targetOnly || target === targetOnly,
  );
  const targets = enabled.filter(hasSyncConnection);
  if (!targets.length) {
    if (
      Services.prompt.confirm(
        win,
        getString("menu-sync-settings"),
        getString("menu-sync-setup-needed"),
      )
    )
      await openSyncSettings();
    return;
  }
  const target = getSyncTargetsLabel(targets);
  if (
    targets.length !== enabled.length &&
    !Services.prompt.confirm(
      win,
      getString("menu-sync-setup-needed-title"),
      getString("menu-sync-some-unconfigured", { args: { target } }),
    )
  )
    return;
  if (
    fromCollection &&
    !Services.prompt.confirm(
      win,
      getString("menu-sync-collection-to-wpsnote", { args: { target } }),
      getString("menu-sync-collection-confirm", {
        args: { n: items.length, target },
      }),
    )
  )
    return;

  let paperSource: string | null | undefined;
  if (choosePaper) {
    if (items.length !== 1 || !items[0].isRegularItem?.()) {
      if (win)
        showOperationStatus(win, "failed", [
          getString("pref-paper-preview-select"),
        ]);
      return;
    }
    const found = await findPaperSources(items[0]);
    const choices = [
      ...new Map(found.map((source) => [source.key, source])).values(),
    ];
    const labels = [
      ...choices.map((source) => source.label),
      getString("pref-paper-remove"),
    ];
    const choice = { value: 0 };
    if (
      !Services.prompt.select(
        win,
        getString("pref-paper-manual"),
        getString("pref-paper-picker-help"),
        labels,
        choice,
      )
    )
      return;
    paperSource = choices[choice.value]?.key ?? null;
  }

  const registry = addon.data.ui.operations;
  const controller = registry.begin();
  if (!controller) return;
  let cancelled = false;
  const notice = (
    status: "pending" | "failed" | "cancelled",
    message:
      | "sync-begin"
      | "operation-sync-review"
      | "operation-sync-incomplete"
      | "operation-sync-cancelled",
  ) => {
    if (win)
      showOperationStatus(
        win,
        status,
        [],
        getString(message, { args: { target } }),
      );
  };

  let popup: InstanceType<typeof ztoolkit.ProgressWindow> | undefined;
  const onShutdown = () => {
    cancelled = true;
    popup?.close();
  };
  controller.signal.addEventListener("abort", onShutdown, { once: true });

  try {
    notice("pending", "sync-begin");
    const progressPopup = new ztoolkit.ProgressWindow(
      addon.data.config.addonName,
      {
        closeOnClick: false,
        closeTime: -1,
      },
    );
    popup = progressPopup;
    progressPopup
      .createLine({
        text: getString("sync-begin", {
          args: { target },
        }),
        type: "default",
        progress: 0,
      })
      .show();

    // 关闭进度窗口视为取消同步
    const onPopupUnload = () => {
      cancelled = true;
      controller.abort();
    };
    (popup.win as any)?.addEventListener?.("unload", onPopupUnload);
    resetConflictBatchChoice();
    try {
      const results = await syncSelectedItems({
        items,
        targets,
        addTags: parseDefaultTags(),
        updateExisting: force || Boolean(getPref("updateExisting")),
        confirmCraftOverwrite: async (title) =>
          Services.prompt.confirm(
            win,
            getString("craft-overwrite-synced-title"),
            getString("craft-overwrite-synced-message", { args: { title } }),
          ),
        confirmCraftRecovery: async (title) =>
          Services.prompt.confirm(
            win,
            getString("craft-overwrite-synced-title"),
            getString("craft-recover-synced-message", { args: { title } }),
          ),
        confirmWpsReplacement: async (title) =>
          Services.prompt.confirm(
            win,
            getString("wps-replace-destination-title"),
            getString("wps-replace-destination-message", { args: { title } }),
          ),
        incrementalSync: force ? false : Boolean(getPref("incrementalSync")),
        promptOnConflict: Boolean(getPref("promptOnConflict")),
        signal: controller.signal,
        indexCraft: true,
        paperSource,
        onProgress: (current, total, title) => {
          if (cancelled) return;
          const percent = Math.round((current / total) * 100);
          progressPopup.changeLine({
            progress: percent,
            text: getString("sync-progress", {
              args: { done: current, total, title: title.slice(0, 30) },
            }),
          });
        },
        onConflict: async (_item, title, _mapping, kind) => {
          return promptConflict(title, kind);
        },
      });

      if (cancelled || controller.signal.aborted || !addon.data.alive) return;
      if (results.length) showResults(results, win ?? undefined, false, target);
      else if (win) removeOperationStatus(win);
    } catch (error) {
      const name = error instanceof Error ? error.name : typeof error;
      const code =
        error &&
        typeof error === "object" &&
        "code" in error &&
        typeof error.code === "string" &&
        /^[A-Z0-9_-]{1,48}$/.test(error.code)
          ? ` code=${error.code}`
          : "";
      (typeof Services === "undefined"
        ? undefined
        : Services.console
      )?.logStringMessage(`[zws-sync-trace] run-sync.failed ${name}${code}`);
      if (cancelled || controller.signal.aborted || !addon.data.alive) return;
      notice("failed", "operation-sync-incomplete");
    } finally {
      resetConflictBatchChoice();
      (popup.win as any)?.removeEventListener?.("unload", onPopupUnload);
    }
  } finally {
    if (cancelled || controller.signal.aborted)
      notice("cancelled", "operation-sync-cancelled");
    controller.signal.removeEventListener("abort", onShutdown);
    popup?.close();
    registry.finish(controller);
  }
}
