/** 成稿主线：生成 / 更新笔记 */
import { getString } from "../../utils/locale";
import { getPref, getSyncTargetsLabel } from "../../utils/prefs";
import { syncSelectedItems } from "../syncEngine";
import { getSelectedItems } from "../zoteroItem";
import { createAbortController, parseDefaultTags } from "./shared";
import {
  promptConflict,
  resetConflictBatchChoice,
  showResults,
} from "./dialogs";
export async function runSync(force = false) {
  const controller = createAbortController();
  let cancelled = false;
  // 成稿管线：锁定本次生成的选择集，笔记落地后可选接续 AI 深化（同一批文献）
  const selectedItems = getSelectedItems();

  const popup = new ztoolkit.ProgressWindow(addon.data.config.addonName, {
    closeOnClick: false,
    closeTime: -1,
  })
    .createLine({
      text: getString("sync-begin", {
        args: { target: getSyncTargetsLabel() },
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
  (popup.win as any).addEventListener?.("unload", onPopupUnload);

  try {
    resetConflictBatchChoice();
    const results = await syncSelectedItems({
      addTags: parseDefaultTags(),
      updateExisting: Boolean(getPref("updateExisting")),
      incrementalSync: force ? false : Boolean(getPref("incrementalSync")),
      promptOnConflict: Boolean(getPref("promptOnConflict")),
      signal: controller.signal as AbortSignal,
      onProgress: (current, total, title) => {
        if (cancelled) return;
        const percent = Math.round((current / total) * 100);
        popup.changeLine({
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

    if (cancelled) return;

    const succeeded = results.filter((r) => r.success).length;
    popup.changeLine({
      progress: 100,
      text: getString("sync-finish-count", {
        args: { ok: succeeded, total: results.length },
      }),
    });
    popup.startCloseTimer(1500);
    showResults(results);
  } catch (err: any) {
    if (cancelled) return;
    popup.changeLine({
      progress: 100,
      text: err?.message || String(err),
    });
    popup.startCloseTimer(5000);
  } finally {
    resetConflictBatchChoice();
    (popup.win as any).removeEventListener?.("unload", onPopupUnload);
  }
}
