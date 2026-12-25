import { getString } from "../../utils/locale";
import type { SyncResult, TargetSyncResult } from "../syncTypes";

export function toTargetResult(
  r: SyncResult,
  target: TargetSyncResult["target"],
): TargetSyncResult {
  return {
    target,
    outcome: r.outcome ?? (r.success ? "success" : "failed"),
    ...(r.readback ? { readback: r.readback } : {}),
    success: r.success,
    ...(r.partialWarning ? { partial: true, warning: r.partialWarning } : {}),
    ...(r.unchanged ? { unchanged: true } : {}),
    ...(r.success && r.paper ? { paper: r.paper } : {}),
    ...(r.craftLibrary ? { craftLibrary: r.craftLibrary } : {}),
    noteId: r.noteId,
    noteUrl: r.noteUrl,
    error: r.error,
  };
}

/**
 * 双目标结果聚合：
 * - 无论成功失败都保留每个目标的独立结果（docId / URL / 错误明细）；
 * - 兼容字段 noteId / noteUrl 取 WPS 结果（保持单目标与旧消费者行为不变）；
 * - 任一目标失败则整体 success=false，并按目标名拼接错误。
 */
export function mergeSyncResults(
  results: SyncResult[],
  targets: ("wps" | "craft")[],
): SyncResult {
  const targetResults = results.map((result, index) =>
    toTargetResult(result, targets[index]),
  );
  const failedIdx = results
    .map((r, i) => (r.success ? -1 : i))
    .filter((i) => i >= 0);
  const wpsIdx = targets.indexOf("wps");
  const primary = results[wpsIdx >= 0 ? wpsIdx : 0];
  if (!failedIdx.length) {
    return { ...primary, success: true, targetResults };
  }
  const errText = failedIdx
    .map((i) =>
      getString("err-target-failed", {
        args: {
          target: targets[i] === "wps" ? "WPS" : "Craft",
          error: results[i].error || getString("err-unknown"),
        },
      }),
    )
    .join("；");
  return {
    ...results[failedIdx[0]],
    success: false,
    error: errText,
    targetResults,
  };
}
