import { getPref } from "../../utils/prefs";
import { getBetterNotesEditorApi } from "../bnBridge";

export function shouldStayQuiet(
  enabled: boolean,
  fullscreen: boolean,
  editing: boolean,
  previewOpen: boolean,
) {
  return enabled && (fullscreen || editing || previewOpen);
}

const previews = new Set<Window>();
export function trackQuietPreview(window: Window) {
  if (previews.has(window)) return;
  previews.add(window);
  window.addEventListener(
    "unload",
    () => {
      previews.delete(window);
    },
    { once: true },
  );
}

function hasIndependentEditor(
  editor: ReturnType<typeof getBetterNotesEditorApi>,
) {
  if (typeof Services === "undefined") return false;
  // Window types and item accessors from the installed Zotero and Better Notes packages.
  for (const [type, selector] of [
    ["BetterNotes-workspaceWindow", "bn-workspace"],
    ["zotero:note", "#zotero-note-editor"],
  ]) {
    try {
      const windows = Services.wm.getEnumerator(type);
      while (windows.hasMoreElements()) {
        const win = windows.getNext();
        const item = win.document.querySelector(selector)?.item;
        if (
          !win.closed &&
          item?.isNote() &&
          editor.getEditorInstance?.(item.id)
        )
          return true;
      }
    } catch {
      // Host window may be unloading; retain the other context checks.
    }
  }
  return false;
}

export function isQuietNow() {
  if (getPref("quietMode") !== true) return false;
  const main = Zotero.getMainWindow();
  const windows = Zotero.getMainWindows?.() ?? (main ? [main] : []);
  const fullscreen = windows.some((win) => !!win.document.fullscreenElement);
  if (fullscreen || previews.size > 0) return true;
  const editor = getBetterNotesEditorApi();
  if (!editor) return false;
  if (hasIndependentEditor(editor)) return true;
  return windows.some((win) => {
    try {
      return win.ZoteroPane.getSelectedItems().some(
        (item) => item.isNote() && !!editor.getEditorInstance?.(item.id),
      );
    } catch {
      return false;
    }
  });
}
