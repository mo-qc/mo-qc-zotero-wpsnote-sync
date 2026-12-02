/** 同步流程共用的取消检查（AbortSignal → Error）。 */
export function checkCancelled(signal?: AbortSignal): void {
  if (signal?.aborted) {
    throw new Error("Operation cancelled");
  }
}
