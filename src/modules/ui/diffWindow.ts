import { wordDiff } from "./wordDiff";
import type { ReauthoringCandidate } from "../../types/pko";

export function renderCandidateDiff(
  document: Document,
  candidate: ReauthoringCandidate,
) {
  const root = document.createElement("section");
  root.setAttribute("data-candidate-id", candidate.id);
  root.setAttribute("aria-label", "Candidate change");
  const source = document.createElement("span");
  source.textContent =
    candidate.selectedOrigin ?? candidate.guessedOrigin ?? "unknown";
  source.className = "zws-origin-chip";
  root.append(source);
  for (const token of wordDiff(
    candidate.beforeText ?? "[Missing baseline]",
    candidate.afterText,
  )) {
    const node = document.createElement(
      token.kind === "same" ? "span" : token.kind === "insert" ? "ins" : "del",
    );
    node.textContent = token.text;
    root.append(node);
  }
  return root;
}
