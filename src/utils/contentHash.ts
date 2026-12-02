/**
 * 渲染正文指纹（FNV-1a 双 32 位 = 64 位 hex）。
 *
 * WPS 与 Craft 共用同一实现，但各自把基准存到独立的映射字段
 * （wpsContentHash / craftContentHash），避免双目标同步时互相覆盖。
 * 指纹只算正文，不含带同步时间的脚注——否则每次渲染都变，幂等跳过永不命中。
 */
export function computeContentHash(text: string): string {
  const fnv = (seed: number): string => {
    let h = seed >>> 0;
    for (let i = 0; i < text.length; i++) {
      h ^= text.charCodeAt(i);
      // h *= 16777619（FNV 素数），拆乘防 32 位溢出精度丢失
      h = (h + ((h << 1) + (h << 4) + (h << 7) + (h << 8) + (h << 24))) >>> 0;
    }
    return h.toString(16).padStart(8, "0");
  };
  return fnv(0x811c9dc5) + fnv(0x1b873593);
}

export type SyncChangeKind = "none" | "local" | "remote" | "both";

export interface SyncChangeState {
  /** 上次成功推送时的渲染正文 hash；空串表示老映射无内容基准 */
  baseHash: string;
  /** 本次渲染正文 hash */
  localHash: string;
  /** 远端在上次同步之后是否被改动（由端侧时间戳判定） */
  remoteChanged: boolean;
}

export interface SyncChangeVerdict {
  hasBaseline: boolean;
  localChanged: boolean;
  remoteChanged: boolean;
  kind: SyncChangeKind;
}

/**
 * 三方基准判定（纯函数）：上次推送内容 / 本地当前内容 / 远端变化信号。
 * - none：两端都没变 → 可零写入跳过；
 * - local：仅 Zotero 侧变 → 安全覆盖；
 * - remote：仅远端手改 → 应跳过或回流；
 * - both：双端同时改 → 必须让人决策，禁止静默覆盖。
 *
 * 没有 baseHash（老映射）时视为 localChanged，强制走一次完整同步补齐基准。
 */
export function classifySyncChange(state: SyncChangeState): SyncChangeVerdict {
  const hasBaseline = Boolean(state.baseHash);
  const localChanged = !hasBaseline || state.baseHash !== state.localHash;
  const remoteChanged = Boolean(state.remoteChanged);
  let kind: SyncChangeKind = "none";
  if (localChanged && remoteChanged) kind = "both";
  else if (localChanged) kind = "local";
  else if (remoteChanged) kind = "remote";
  return { hasBaseline, localChanged, remoteChanged, kind };
}
