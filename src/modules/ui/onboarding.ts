import { getString } from "../../utils/locale";
import { getPref, setPref } from "../../utils/prefs";
import { dispatchUiAction } from "./dispatcher";
import { trackQuietPreview } from "./quietMode";
import { bindPreviewEscape, openReadingPreview } from "./previewWindow";

export const PREFERENCES_PANE_ID = "zws-literature-note-settings";

let shown = false;
let onboardingWindow: Window | undefined;

export function closeOnboarding() {
  const window = onboardingWindow;
  onboardingWindow = undefined;
  window?.close();
}

function track(window: Window) {
  onboardingWindow = window;
  window.addEventListener(
    "unload",
    () => {
      if (onboardingWindow === window) onboardingWindow = undefined;
    },
    { once: true },
  );
  bindPreviewEscape(window);
}
export function showOnboarding(win: _ZoteroTypes.MainWindow) {
  if (win.closed || shown || getPref("onboardingDone")) return;
  const dialog = new ztoolkit.Dialog(1, 1)
    .addCell(0, 0, {
      tag: "p",
      namespace: "html",
      properties: { textContent: getString("onboarding-steps") },
      styles: { whiteSpace: "pre-line" },
    })
    .addButton(getString("onboarding-connect"), "connect")
    .addButton(getString("onboarding-example"), "example")
    .addButton(getString("onboarding-skip"), "skip");
  dialog.open(getString("onboarding-title"), {
    width: 580,
    height: 320,
    centerscreen: true,
  });
  const lock = dialog.dialogData.unloadLock;
  if (!dialog.window || !lock) return;
  shown = true;
  track(dialog.window);
  void lock.promise
    .then(async () => {
      if (!addon.data.alive || win.closed) return;
      const action = dialog.dialogData._lastButtonId;
      if (action !== "skip" && action !== "example" && action !== "connect")
        return;
      setPref("onboardingDone", true);
      if (action === "connect") {
        dispatchUiAction("capability", () =>
          Zotero.Utilities.Internal.openPreferences(PREFERENCES_PANE_ID),
        );
        return;
      }
      if (action !== "example") return;
      const item = win.ZoteroPane.getSelectedItems().find((i) =>
        i.isRegularItem(),
      );
      await dispatchUiAction("preview", async () => {
        if (item) {
          await openReadingPreview(item, false, true);
          return;
        }
        const example = new ztoolkit.Dialog(1, 1)
          .addCell(0, 0, {
            tag: "p",
            namespace: "html",
            properties: { textContent: getString("onboarding-sample") },
          })
          .addButton(getString("analysis-preview-cancel"), "cancel");
        example.open(getString("onboarding-example"));
        if (example.window) {
          track(example.window);
          trackQuietPreview(example.window);
        }
      });
    })
    .catch((error) => ztoolkit.log("Onboarding failed", error));
}
