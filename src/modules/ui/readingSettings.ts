import { getString } from "../../utils/locale";
import { getPref, setPref } from "../../utils/prefs";
import { parsePkoNumber, type PkoNumberKey } from "./pkoPreferences";
import { libraryFields } from "../craftLibrary";

export function parseCraftLibraryPreference(
  key: "craftLibraryCollectionId" | "craftLibraryFields",
  raw: string,
): string | undefined {
  if (key === "craftLibraryCollectionId") return raw.trim();
  try {
    const fields: unknown = JSON.parse(raw);
    if (
      !fields ||
      typeof fields !== "object" ||
      Array.isArray(fields) ||
      Object.entries(fields).some(
        ([key, value]) =>
          !(libraryFields as readonly string[]).includes(key) ||
          typeof value !== "string",
      )
    )
      return undefined;
    return JSON.stringify(fields);
  } catch {
    return undefined;
  }
}

const defaults = {
  pkoDraftMode: "enhanced",
  pkoSectionDefault: "all",
  showChangeSummary: true,
  craftLibraryEnabled: false,
  craftLibraryCollectionId: "",
  craftLibraryFields: "{}",
  craftSubpageThreshold: 200,
  wpsLayoutEnabled: true,
  reauthorPollSeconds: 120,
  finalizeRequiresConfirm: true,
  candidateRetentionDays: 0,
  quietMode: true,
};
type Key = keyof typeof defaults;
const groups = {
  "content-group": {
    tab: "content",
    keys: ["pkoDraftMode", "pkoSectionDefault", "showChangeSummary"],
  },
  "sync-layout": {
    tab: "content",
    keys: ["craftSubpageThreshold", "wpsLayoutEnabled"],
  },
  "sync-library": {
    tab: "sync",
    keys: [
      "craftLibraryEnabled",
      "craftLibraryCollectionId",
      "craftLibraryFields",
    ],
  },
  "sync-review": {
    tab: "sync",
    keys: [
      "reauthorPollSeconds",
      "finalizeRequiresConfirm",
      "candidateRetentionDays",
    ],
  },
  notifications: { tab: "export-notify", keys: ["quietMode"] },
} satisfies Record<string, { tab: string; keys: Key[] }>;

const boundApply = new WeakSet<Element>();
const selectValues = {
  pkoDraftMode: ["enhanced", "direct", "skeleton"],
  pkoSectionDefault: ["all", "evidence-only"],
} satisfies Partial<Record<Key, string[]>>;

export function bindReadingSettings(doc: Document) {
  const apply = doc.getElementById(
    "zws-pref-apply",
  ) as HTMLButtonElement | null;
  const discard = doc.getElementById(
    "zws-pref-discard",
  ) as HTMLButtonElement | null;
  if (!apply || !discard || boundApply.has(apply)) return;
  boundApply.add(apply);
  const preview = doc.getElementById("zws-pref-draft-preview");
  const dirty = new Map<Key, string | number | boolean>();
  const invalid = new Set<Key>();
  type Control = HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement;
  const controls = new Map<Key, Control>();
  const win = doc.defaultView;
  const body = doc.getElementById("zws-pref-preview-body");
  const value = (key: Key) => dirty.get(key) ?? getPref(key) ?? defaults[key];
  const indexIncomplete = () => {
    if (!controls.has("craftLibraryEnabled") || !value("craftLibraryEnabled"))
      return false;
    const rawFields = parseCraftLibraryPreference(
      "craftLibraryFields",
      String(value("craftLibraryFields")),
    );
    const fields = JSON.parse(rawFields || "{}");
    return (
      !String(value("craftLibraryCollectionId")).trim() ||
      !fields.identity?.trim() ||
      fields.identity === fields.detailUrl
    );
  };
  const refresh = () => {
    for (const marker of doc.querySelectorAll("[data-zws-dirty]"))
      marker.setAttribute("hidden", "");
    for (const { tab, keys } of Object.values(groups)) {
      const marker = doc.querySelector(`[data-zws-dirty="${tab}"]`);
      if (marker && keys.some((key) => dirty.has(key) || invalid.has(key)))
        marker.removeAttribute("hidden");
    }
    apply.disabled = !dirty.size || !!invalid.size || indexIncomplete();
    discard.disabled = !dirty.size && !invalid.size;
    const mode = value("pkoDraftMode");
    const modeLabel = getString(
      mode === "skeleton"
        ? "pref-pko-draft-mode-skeleton"
        : mode === "direct"
          ? "pref-pko-draft-mode-direct"
          : "pref-pko-draft-mode-enhanced",
    );
    if (body) {
      const skeleton = mode === "skeleton";
      const sections = [
        ...(value("pkoSectionDefault") === "evidence-only" && !skeleton
          ? []
          : [getString("pref-ui-sample-extract")]),
        getString(
          skeleton ? "pref-ui-sample-unprocessed" : "pref-ui-sample-evidence",
        ),
      ];
      body.textContent = sections.join("\n\n");
    }
    if (preview)
      preview.textContent = indexIncomplete()
        ? getString("pref-flow-index-incomplete")
        : !body && !invalid.size
          ? getString(
              dirty.size
                ? "pref-flow-index-unsaved"
                : "pref-flow-index-current",
            )
          : invalid.size
            ? getString("pref-ui-draft-invalid")
            : getString("pref-ui-draft-preview", {
                args: {
                  mode: modeLabel,
                  sections: getString(
                    value("pkoSectionDefault") === "evidence-only"
                      ? "pref-pko-section-default-evidence-only"
                      : "pref-pko-section-default-all",
                  ),
                  layout: value("wpsLayoutEnabled") ? "WPS" : "—",
                },
              });
  };
  const show = (key: Key, value: string | number | boolean) => {
    const el = controls.get(key);
    if (!el) return;
    if (typeof defaults[key] === "boolean")
      (el as HTMLInputElement).checked = Boolean(value);
    else el.value = String(value);
    el.removeAttribute("aria-invalid");
    if (doc.defaultView)
      el.dispatchEvent(new doc.defaultView.Event("zws-pref-painted"));
  };
  for (const key of Object.keys(defaults) as Key[]) {
    const el = doc.querySelector<Control>(`[data-zws-pref="${key}"]`);
    if (!el) continue;
    controls.set(key, el);
    show(key, getPref(key) ?? defaults[key]);
    const update = () => {
      const choices = (selectValues as Partial<Record<Key, string[]>>)[key];
      const value =
        typeof defaults[key] === "boolean"
          ? (el as HTMLInputElement).checked
          : typeof defaults[key] === "number"
            ? parsePkoNumber(key as PkoNumberKey, el.value)
            : key === "craftLibraryCollectionId" || key === "craftLibraryFields"
              ? parseCraftLibraryPreference(key, el.value)
              : choices?.includes(el.value)
                ? el.value
                : undefined;
      if (value === undefined) {
        invalid.add(key);
        el.setAttribute("aria-invalid", "true");
      } else {
        invalid.delete(key);
        el.removeAttribute("aria-invalid");
        if (value === (getPref(key) ?? defaults[key])) dirty.delete(key);
        else dirty.set(key, value);
      }
      refresh();
    };
    for (const event of ["input", "change", "command"])
      el.addEventListener(event, update);
  }
  const reload = () => {
    dirty.clear();
    invalid.clear();
    for (const key of controls.keys()) show(key, getPref(key) ?? defaults[key]);
    refresh();
  };
  discard.addEventListener("click", reload);
  doc
    .getElementById("zws-craft-library")
    ?.addEventListener("zws-index-applied", reload);
  const save = () => {
    if (invalid.size || indexIncomplete()) return;
    for (const [key, value] of dirty) setPref(key, value);
    reload();
  };
  apply.addEventListener("click", save);
  for (const [group, { keys }] of Object.entries(groups))
    doc.getElementById(`zws-reset-${group}`)?.addEventListener("click", () => {
      for (const key of keys) {
        if (!controls.has(key)) continue;
        const value = defaults[key];
        invalid.delete(key);
        show(key, value);
        if (value === (getPref(key) ?? defaults[key])) dirty.delete(key);
        else dirty.set(key, value);
      }
      refresh();
    });
  const onClose = (event: Event) => {
    if (
      event.defaultPrevented ||
      !event.cancelable ||
      !win ||
      (!dirty.size && !invalid.size)
    )
      return;
    event.preventDefault();
    event.stopImmediatePropagation();
    const canSave = !invalid.size && !indexIncomplete();
    const prompt = Services.prompt;
    const choice = prompt.confirmEx(
      win,
      getString("pref-ui-close-title"),
      getString(canSave ? "pref-ui-close-message" : "pref-ui-close-invalid"),
      prompt.BUTTON_POS_0 * prompt.BUTTON_TITLE_IS_STRING +
        prompt.BUTTON_POS_1 * prompt.BUTTON_TITLE_IS_STRING +
        prompt.BUTTON_POS_1_DEFAULT,
      getString(canSave ? "pref-ui-close-save" : "pref-ui-close-edit"),
      getString("pref-ui-discard"),
      null,
      null,
      {},
    );
    if (choice === 0 && canSave) save();
    else if (choice === 1) reload();
    else return;
    win.close();
  };
  win?.addEventListener("close", onClose, true);
  // Zotero's Cmd/Ctrl+W key calls window.close() directly.
  doc.getElementById("key_close")?.addEventListener("command", onClose, true);
  refresh();
}
