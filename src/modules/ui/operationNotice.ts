import { getString } from "../../utils/locale";

const STATUS_ID = "zws-operation-status";
const CARD_ID = "zws-operation-error";
let failed = false;
let failureDetails = "";

export function renderOperationError(doc: Document) {
  const row = doc.getElementById(CARD_ID);
  if (row) row.textContent = failed ? failureDetails : "";
}

/** Only localized status reaches the UI; never forward transport payloads. */
export function showOperationStatus(
  win: Window,
  status: "failed" | "done" | "degraded",
  details: string[] = [],
) {
  if (!addon.data.alive || win.closed) return;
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
  failed = status !== "done";
  const prefix =
    status === "degraded"
      ? []
      : [
          getString(
            failed ? "analysis-operation-error" : "analysis-operation-done",
          ),
        ];
  row.textContent = [...prefix, ...details].join(" · ");
  failureDetails = failed ? row.textContent : "";
  const preferences = addon.data.prefs?.window.document;
  if (preferences) renderOperationError(preferences);
}

export function removeOperationStatus(win: Window) {
  win.document.getElementById(STATUS_ID)?.remove();
}
