/**
 * 全局操作互斥锁（纯状态机，无 Zotero 依赖，便于单测）。
 *
 * 同步 / 回流 / 改动检测 / 外部 API 单条同步共用一个槽位，避免并发写同一篇
 * 笔记或轮询读到同步中途的基准造成误报。锁只负责"同一时刻只允许一个操作"，
 * 具体任务由 withOperationLock 包装，异常路径也必须释放。
 */

export const OPERATION_LOCK_BUSY_MESSAGE =
  "另一同步/回流操作正在进行，请稍后再试。";

export interface OperationLock {
  /** 尝试取得锁，已有操作在进行时返回 false */
  begin(kind: string): boolean;
  /** 释放锁 */
  end(): void;
  /** 当前占用锁的操作名，空闲为 null */
  current(): string | null;
  /**
   * 订阅「锁释放」事件，返回取消订阅函数。
   * 用于把撞锁时被丢弃的自动同步改成 dirty 队列，等锁释放后补推。
   * 监听器抛错不会影响 end() 本身。
   */
  onRelease(listener: () => void): () => void;
}

export function createOperationLock(): OperationLock {
  let currentKind: string | null = null;
  const releaseListeners = new Set<() => void>();
  return {
    begin(kind: string): boolean {
      if (currentKind !== null) return false;
      currentKind = kind;
      return true;
    },
    end(): void {
      const wasHeld = currentKind !== null;
      currentKind = null;
      if (!wasHeld) return;
      // 复制一份，允许监听器内部重新订阅/退订而不影响本轮遍历
      for (const listener of [...releaseListeners]) {
        try {
          listener();
        } catch {
          /* 监听器异常不应阻断锁释放 */
        }
      }
    },
    current(): string | null {
      return currentKind;
    },
    onRelease(listener: () => void): () => void {
      releaseListeners.add(listener);
      return () => {
        releaseListeners.delete(listener);
      };
    },
  };
}

/**
 * 在一个操作锁保护下执行异步任务。
 * - 撞锁时拒绝执行 task 并抛错（不会静默排队）；
 * - 无论成功或抛错，finally 中必定释放，避免锁永久卡死。
 */
export async function withOperationLock<T>(
  lock: OperationLock,
  kind: string,
  task: () => Promise<T>,
): Promise<T> {
  if (!lock.begin(kind)) {
    throw new Error(OPERATION_LOCK_BUSY_MESSAGE);
  }
  try {
    return await task();
  } finally {
    lock.end();
  }
}

/** 插件进程内共用的唯一一把锁。 */
export const operationLock = createOperationLock();
