/**
 * 自动同步的 dirty 队列（纯状态机，无 Zotero 依赖，便于单测）。
 *
 * 背景：Notifier 的 modify 事件触发自动同步时，若恰好有批量同步/回流持有
 * 全局操作锁，旧实现直接 return —— 此后若不再发生修改，这次变更就永久
 * 不会推送。这里把撞锁的条目登记为 dirty，锁释放后由调用方统一补推。
 *
 * 同一 key 重复入队保留最后一次 payload（最新状态）且不重置尝试次数，
 * 防止持续编辑把一个被长期阻塞的条目"续命"成永不放弃的任务。
 */

export interface PendingAutoSync<T> {
  key: string;
  payload: T;
  /** 已尝试但仍未取得锁的次数 */
  attempts: number;
}

export interface AutoSyncQueue<T> {
  /** 登记/刷新一个待补推条目 */
  enqueue(key: string, payload: T): void;
  /** 当前待处理条目的快照（顺序稳定，可直接迭代） */
  snapshot(): Array<PendingAutoSync<T>>;
  /** 补推成功，移除条目 */
  done(key: string): void;
  /** 记录一次「仍未取得锁」；返回 true 表示已达上限并自动移除该条目 */
  recordBusy(key: string): boolean;
  clear(): void;
  readonly size: number;
}

export function createAutoSyncQueue<T>(maxAttempts = 40): AutoSyncQueue<T> {
  const pending = new Map<string, PendingAutoSync<T>>();
  return {
    enqueue(key: string, payload: T): void {
      const existing = pending.get(key);
      pending.set(key, {
        key,
        payload,
        attempts: existing?.attempts ?? 0,
      });
    },
    snapshot(): Array<PendingAutoSync<T>> {
      return [...pending.values()].map((e) => ({ ...e }));
    },
    done(key: string): void {
      pending.delete(key);
    },
    recordBusy(key: string): boolean {
      const entry = pending.get(key);
      if (!entry) return false;
      entry.attempts += 1;
      if (entry.attempts >= maxAttempts) {
        pending.delete(key);
        return true;
      }
      return false;
    },
    clear(): void {
      pending.clear();
    },
    get size(): number {
      return pending.size;
    },
  };
}
