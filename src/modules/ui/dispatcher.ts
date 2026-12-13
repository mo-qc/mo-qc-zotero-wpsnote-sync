export const UI_ACTION_IDS = [
  "generate",
  "sync",
  "force-sync",
  "history",
  "rebuild",
  "preview",
  "workbench",
  "followup",
  "freshness",
  "open-craft",
  "craft-target",
  "open-wps",
  "open-zotero",
  "copy-links",
  "pull",
  "review-candidates",
  "four-way-diff",
  "new-version",
  "finalize",
  "export",
  "capability",
] as const;
export type UiActionId = (typeof UI_ACTION_IDS)[number];

export function assertUiAction(id: string): asserts id is UiActionId {
  if (!UI_ACTION_IDS.includes(id as UiActionId)) {
    throw new Error(`E024 未登记 UI action: ${id}`);
  }
}

export function dispatchUiAction<T>(id: UiActionId, handler: () => T): T {
  assertUiAction(id);
  return handler();
}

export function bindUiAction<T>(id: UiActionId, handler: () => T) {
  assertUiAction(id);
  return () => dispatchUiAction(id, handler);
}

const legal = {
  idle: ["selecting", "ingesting", "candidate-review", "failed"],
  selecting: ["ingesting", "idle", "failed"],
  ingesting: ["structuring", "idle", "failed"],
  structuring: ["understanding", "composing", "idle", "failed"],
  understanding: ["composing", "idle", "failed"],
  composing: ["previewing", "idle", "failed"],
  previewing: ["awaiting-approval", "composing", "idle", "failed"],
  "awaiting-approval": ["distributing", "previewing", "idle", "failed"],
  distributing: ["reading-back", "done", "failed"],
  "reading-back": ["candidate-review", "done", "failed"],
  "candidate-review": ["composing", "finalizing", "done", "idle", "failed"],
  finalizing: ["distributing", "done", "failed"],
  done: ["idle", "selecting"],
  failed: ["idle", "selecting", "previewing"],
} as const;

export type UiState = keyof typeof legal;
export interface UiOperation {
  phase: UiState;
  controller: AbortController;
}

type Transition =
  | { to: Exclude<UiState, "distributing"> }
  | { to: "distributing"; approval: object };

export function dispatchAction(operation: UiOperation, action: Transition) {
  if (operation.controller.signal.aborted) return false;
  const allowed: readonly UiState[] = legal[operation.phase];
  if (!allowed.includes(action.to)) {
    throw new Error(`Invalid UI transition: ${operation.phase} → ${action.to}`);
  }
  if (action.to === "distributing" && !action.approval) {
    throw new Error("Distribution requires approval");
  }
  operation.phase = action.to;
  return true;
}
