import { getString } from "../../utils/locale";
import { inspectBetterNotesCapabilities } from "../bnBridge";

export function renderCapabilityCard(document: Document) {
  const root = document.createElement("section");
  root.setAttribute("aria-label", getString("candidate-review-capabilities"));
  const title = document.createElement("h2");
  title.textContent = getString("candidate-review-capabilities");
  root.append(title);
  for (const [method, available] of Object.entries(
    inspectBetterNotesCapabilities(),
  )) {
    const row = document.createElement("p");
    row.textContent = `${method}: ${getString(available ? "candidate-method-present" : "candidate-method-absent")}`;
    root.append(row);
  }
  return root;
}
