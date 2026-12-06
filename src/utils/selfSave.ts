/**
 * 插件自身保存（写 extra 冗余 / AI 分析子笔记）的事件级标记。
 *
 * 旧实现按 itemKey 记录 10 秒时间窗：窗口内该条目的所有 modify 都被吞掉，
 * 用户紧跟在插件写入之后的真实编辑也被跳过，且不会再自动同步。
 *
 * 现在改为一次性 token 精确关联：
 *   const marker = markSelfSave(item.key);
 *   await item.saveTx({ notifierData: marker });
 * Zotero 会把 notifierData 透传成 Notifier 事件的 extraData，
 * hooks.onNotify 用 consumeSelfSaveEvent 判定「这次事件确实是我写的」并立即消费。
 * 真实用户编辑不带 token，因此永远不会被过滤；保存失败可 discardSelfSave 撤销。
 *
 * 独立于 syncEngine / craftSync，避免两个同步实现互相依赖。
 */

export interface SelfSaveMarker {
  zwsSelfSave: string;
}

const SELF_SAVE_TOKEN_TTL_MS = 10_000;
const MAX_PENDING_ITEMS = 1000;
/** itemKey → 尚未派发的 token（双目标同步会连续自保存两次，必须能同时成立） */
const pending = new Map<string, Map<string, number>>();
let counter = 0;

export function markSelfSave(itemKey: string): SelfSaveMarker {
  const token = `zws-${Date.now().toString(36)}-${++counter}`;
  let tokens = pending.get(itemKey);
  if (!tokens) {
    tokens = new Map<string, number>();
    pending.set(itemKey, tokens);
  }
  tokens.set(token, Date.now());
  // 防无界增长：键可能是 undefined（无 key 的 mock 条目），用迭代器 done 判空
  if (pending.size > MAX_PENDING_ITEMS) {
    const oldest = pending.keys().next();
    if (!oldest.done) pending.delete(oldest.value);
  }
  return { zwsSelfSave: token };
}

/** 保存失败 / 未派发事件时撤销标记，避免留下永不被消费的 token */
export function discardSelfSave(itemKey: string, marker: SelfSaveMarker): void {
  const tokens = pending.get(itemKey);
  if (!tokens) return;
  tokens.delete(marker.zwsSelfSave);
  if (!tokens.size) pending.delete(itemKey);
}

/** 清理超过 TTL 仍未派发的 token（如宿主异常中断），只清泄漏、不影响匹配 */
function pruneExpired(now: number): void {
  for (const [key, tokens] of pending) {
    for (const [token, ts] of tokens) {
      if (now - ts > SELF_SAVE_TOKEN_TTL_MS) tokens.delete(token);
    }
    if (!tokens.size) pending.delete(key);
  }
}

/**
 * Notifier 事件判定：extraData 中带有本条目尚未消费的 token 才算自我写入。
 * 命中即消费（同一事件不会重复放行）；无 token / 不匹配一律返回 false。
 */
export function consumeSelfSaveEvent(
  itemKey: string,
  extraData: unknown,
): boolean {
  const token = (extraData as SelfSaveMarker | undefined)?.zwsSelfSave;
  if (!token) return false;
  // 先清掉过期未派发的 token 再匹配：迟到的旧事件不能因为记录还在就被放行
  pruneExpired(Date.now());
  const tokens = pending.get(itemKey);
  if (!tokens || !tokens.has(token)) return false;
  tokens.delete(token);
  if (!tokens.size) pending.delete(itemKey);
  return true;
}

/** 测试与诊断用：当前待匹配的 token 数 */
export function pendingSelfSaveCount(itemKey: string): number {
  return pending.get(itemKey)?.size ?? 0;
}
