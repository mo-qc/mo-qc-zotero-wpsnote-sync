/**
 * 通用并发控制辅助函数。
 *
 * 以固定并发数处理数组中的每一项，保持结果顺序，支持取消信号与进度回调。
 *
 * 失败与取消语义（v0.2.2 起）：
 * - 任一任务抛错 → 停止领取新任务，但**已开始的任务会跑完**，随后抛出首个错误。
 *   旧实现直接 `await Promise.all(workers)` 提前 reject，调用方的 finally
 *   已经释放全局操作锁，其余 worker 却还在写远端，造成两轮同步并发写同一笔记。
 * - 取消 → 同样等待已开始任务结束，`onAborted` 只回调一次，返回值只包含
 *   已完成的结果（不再返回带 empty slot 的稀疏数组）。
 */

export interface RunWithConcurrencyOptions<T, R> {
  concurrency?: number;
  signal?: AbortSignal;
  onProgress?: (
    completed: number,
    total: number,
    result: R,
    index: number,
    item: T,
  ) => void;
  onAborted?: () => void;
}

export async function runWithConcurrency<T, R>(
  items: T[],
  processor: (item: T, index: number) => Promise<R>,
  options?: RunWithConcurrencyOptions<T, R>,
): Promise<R[]> {
  const results: R[] = new Array(items.length);
  const finished: boolean[] = new Array(items.length).fill(false);
  const total = items.length;
  let concurrency = Number(options?.concurrency) || 2;
  if (!Number.isFinite(concurrency) || concurrency < 1) {
    concurrency = 2;
  }
  let index = 0;
  let completed = 0;
  let stopped = false;
  let aborted = false;
  let firstError: unknown;
  let hasError = false;

  async function worker(): Promise<void> {
    while (!stopped && index < total) {
      if (options?.signal?.aborted) {
        aborted = true;
        stopped = true;
        return;
      }
      const currentIndex = index++;
      const item = items[currentIndex];
      try {
        const result = await processor(item, currentIndex);
        results[currentIndex] = result;
        finished[currentIndex] = true;
        completed += 1;
        options?.onProgress?.(completed, total, result, currentIndex, item);
      } catch (e) {
        // 记录首个错误并停止领取新任务；其它 worker 手中任务继续到 settle
        if (!hasError) {
          hasError = true;
          firstError = e;
        }
        stopped = true;
        return;
      }
    }
  }

  await Promise.all(Array.from({ length: concurrency }, () => worker()));

  if (aborted) options?.onAborted?.();
  if (hasError) throw firstError;
  // 取消时只回传已完成的结果，避免调用方把 empty slot 当成有效结果处理
  return aborted ? results.filter((_, i) => finished[i]) : results;
}
