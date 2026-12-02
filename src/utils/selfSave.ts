/**
 * 插件自身保存条目（写 extra 冗余）的时间戳记录。
 *
 * saveTx 会触发 Notifier modify → 自动同步再排一轮全量同步，
 * 内容没变但白写一遍远端（双倍请求/限流压力）。hooks.onNotify
 * 在排程前用 isSelfSave 过滤掉这类自我触发；窗口期后自然失效，
 * 真实用户编辑不受影响（后续 modify 或手动同步仍会推送）。
 *
 * 独立于 syncEngine / craftSync，避免两个同步实现互相依赖。
 */
const SELF_SAVE_WINDOW_MS = 10_000;
const recentSelfSaves = new Map<string, number>();

export function markSelfSave(itemKey: string): void {
  recentSelfSaves.set(itemKey, Date.now());
  // 防无界增长：超限时淘汰最早条目（Map 保插入序）。
  // 用迭代器 done 判断空表——键可能是 undefined（调用方传入无 key 的
  // mock 条目时），按 value!==undefined 判断会把"最旧键是 undefined"
  // 误判为空表，导致淘汰永久卡死、集合无界增长
  if (recentSelfSaves.size > 1000) {
    const oldest = recentSelfSaves.keys().next();
    if (!oldest.done) recentSelfSaves.delete(oldest.value);
  }
}

export function isSelfSave(itemKey: string): boolean {
  const ts = recentSelfSaves.get(itemKey);
  if (ts === undefined) return false;
  if (Date.now() - ts > SELF_SAVE_WINDOW_MS) {
    recentSelfSaves.delete(itemKey);
    return false;
  }
  return true;
}
