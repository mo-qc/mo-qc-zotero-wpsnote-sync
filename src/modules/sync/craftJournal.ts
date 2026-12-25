import { getPref, setPref } from "../../utils/prefs";
import { CraftError } from "../craftClient";
import type { PaperRegionProgress } from "../paperRegion";

export type PendingCraftWrite = {
  scope: string;
  bodyHash: string;
  phase:
    | "creating"
    | "empty"
    | "body"
    | "marker"
    | "updating"
    | "row-marker"
    | "row-body"
    | "row-verified"
    | "paper";
  paperRegion?: PaperRegionProgress;
  paperKey?: string;
  markerInitial?: string;
  preservedOwnership?: string;
  anchorId?: string;
  approved: boolean;
  docId?: string;
  noteUrl?: string;
  writeHash?: string;
  blockIds?: string[];
  ownership?: string;
  originalOwnership?: string;
  rowTarget?: boolean;
  expectedMarkdown?: string;
};

const activeCraftWrites = new Set<string>();

export function beginCraftWrite(key: string): boolean {
  if (activeCraftWrites.has(key)) return false;
  activeCraftWrites.add(key);
  return true;
}

export function endCraftWrite(key: string): void {
  activeCraftWrites.delete(key);
}

export function discardPendingCraftWrite(key: string): void {
  if (activeCraftWrites.has(key))
    throw new Error("此条目的 Craft 同步正在进行。");
  if (getPendingCraftWrite(key)) savePendingCraftWrite(key);
}

function pendingCraftWrites(): Record<string, PendingCraftWrite> {
  return JSON.parse(getPref("craftPendingWrites") || "{}");
}

export function savePendingCraftWrite(
  key: string,
  pending?: PendingCraftWrite,
) {
  const journal = pendingCraftWrites();
  if (pending) journal[key] = pending;
  else delete journal[key];
  if (setPref("craftPendingWrites", JSON.stringify(journal)) === false) {
    throw new Error("Craft 同步进度保存失败，已停止同步。");
  }
  if (typeof Services !== "undefined") Services.prefs.savePrefFile(null);
}

export function getPendingCraftWrite(
  key: string,
): Readonly<PendingCraftWrite> | undefined {
  return pendingCraftWrites()[key];
}

export function pendingWriteConflict() {
  return new CraftError(
    "Craft 上次写入尚未核实。请检查原连接和远端文档，或显式关联要使用的目标。",
    0,
    "CRAFT_PENDING_WRITE",
  );
}
