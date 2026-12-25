import { getString } from "../../utils/locale";

const STATUS_ID = "zws-operation-status";
const CARD_ID = "zws-operation-error";
let failed = false;
let failureDetails = "";
const timers = new WeakMap<Window, number>();

export function renderOperationError(doc: Document) {
  const row = doc.getElementById(CARD_ID);
  if (row) row.textContent = failed ? failureDetails : "";
}

/** Only localized status reaches the UI; never forward transport payloads. */
export function showOperationStatus(
  win: Window,
  status: "failed" | "done" | "degraded" | "pending" | "cancelled",
  details: string[] = [],
  summary?: string,
) {
  if (!addon.data.alive || win.closed) return;
  clearDismissTimer(win);
  const doc = win.document;
  let row = doc.getElementById(STATUS_ID);
  if (!row) {
    row = doc.createElementNS(
      "http://www.mozilla.org/keymaster/gatekeeper/there.is.only.xul",
      "description",
    );
    row.id = STATUS_ID;
    row.setAttribute("role", "status");
    doc.documentElement?.append(row);
  }
  failed = status === "failed" || status === "degraded";
  const prefix =
    status === "degraded"
      ? []
      : [
          getString(
            failed ? "analysis-operation-error" : "analysis-operation-done",
          ),
        ];
  row.textContent = summary ?? prefix[0] ?? details[0] ?? "";
  const diagnostic = [new Date().toLocaleString(), ...details].join("\n");
  const html = "http://www.w3.org/1999/xhtml";
  const panel = details.length
    ? (doc.createElementNS(html, "div") as HTMLDivElement)
    : undefined;
  if (panel) {
    const toggle = doc.createElementNS(html, "button") as HTMLButtonElement;
    panel.hidden = true;
    panel.style.whiteSpace = "pre-wrap";
    panel.style.overflowWrap = "anywhere";
    panel.style.maxHeight = "10em";
    panel.style.overflow = "auto";
    panel.textContent = diagnostic;
    toggle.type = "button";
    toggle.textContent = getString("operation-notice-details");
    toggle.setAttribute("aria-expanded", "false");
    toggle.addEventListener("click", () => {
      panel.hidden = !panel.hidden;
      toggle.setAttribute("aria-expanded", String(!panel.hidden));
    });
    row.append(" ", toggle);
  }
  if (failed) {
    const dismiss = doc.createElementNS(html, "button") as HTMLButtonElement;
    dismiss.type = "button";
    dismiss.textContent = getString("operation-notice-dismiss");
    dismiss.addEventListener("click", () => removeOperationStatus(win));
    row.append(" ", dismiss);
  }
  if (panel) row.append(panel);
  failureDetails = failed
    ? [summary ?? prefix[0], diagnostic].filter(Boolean).join(" · ")
    : "";
  const preferences = addon.data.prefs?.window.document;
  if (preferences) renderOperationError(preferences);
  if (status === "done" || status === "cancelled")
    timers.set(
      win,
      win.setTimeout(() => removeOperationStatus(win), 5000),
    );
}

function clearDismissTimer(win: Window) {
  const timer = timers.get(win);
  if (timer === undefined) return;
  win.clearTimeout(timer);
  timers.delete(win);
}

export function removeOperationStatus(win: Window) {
  clearDismissTimer(win);
  win.document.getElementById(STATUS_ID)?.remove();
}
