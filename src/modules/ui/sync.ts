import { showOperationStatus } from "./operationNotice";
/** 成稿主线：生成 / 更新笔记 */
import { getString } from "../../utils/locale";
import { getPref, getSyncTargetsLabel } from "../../utils/prefs";
import { syncSelectedItems } from "../syncEngine";
import { parseDefaultTags } from "./shared";
import { reviewExistingSync } from "./existingSyncReview";
import {
  promptConflict,
  resetConflictBatchChoice,
  showResults,
} from "./dialogs";
export async function runSync(
  force = false,
  pane?: ReturnType<typeof Zotero.getActiveZoteroPane> | null,
) {
  const registry = addon.data.ui.operations;
  const controller = registry.begin();
  if (!controller) return;
  let cancelled = false;
  // 成稿管线：锁定本次生成的选择集，笔记落地后可选接续 AI 深化（同一批文献）
  const win =
    pane === undefined ? Zotero.getMainWindow() : pane?.window || undefined;

  let popup: InstanceType<typeof ztoolkit.ProgressWindow> | undefined;
  const onShutdown = () => {
    cancelled = true;
    popup?.close();
  };
  controller.signal.addEventListener("abort", onShutdown, { once: true });

  try {
    const progressPopup = new ztoolkit.ProgressWindow(
      addon.data.config.addonName,
      {
        closeOnClick: false,
        closeTime: -1,
      },
    )
      .createLine({
        text: getString("sync-begin", {
          args: { target: getSyncTargetsLabel() },
        }),
        type: "default",
        progress: 0,
      })
      .show();
    popup = progressPopup;

    // 关闭进度窗口视为取消同步
    const onPopupUnload = () => {
      cancelled = true;
      controller.abort();
    };
    (popup.win as any)?.addEventListener?.("unload", onPopupUnload);
    resetConflictBatchChoice();
    try {
      const results = await syncSelectedItems({
        pane,
        addTags: parseDefaultTags(),
        updateExisting: Boolean(getPref("updateExisting")),
        incrementalSync: force ? false : Boolean(getPref("incrementalSync")),
        promptOnConflict: Boolean(getPref("promptOnConflict")),
        signal: controller.signal,
        reviewItem: async (item) => {
          const review = await reviewExistingSync(item, controller.signal);
          if (!review) {
            cancelled = true;
            controller.abort();
            progressPopup.close();
          }
          return review;
        },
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
      showResults(results, win);
    } catch {
      if (cancelled || controller.signal.aborted || !addon.data.alive) return;
      if (win) showOperationStatus(win, "failed");
    } finally {
      resetConflictBatchChoice();
      (popup.win as any)?.removeEventListener?.("unload", onPopupUnload);
    }
  } finally {
    controller.signal.removeEventListener("abort", onShutdown);
    popup?.close();
    registry.finish(controller);
  }
}
