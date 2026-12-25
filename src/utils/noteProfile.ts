/**
 * Note profile：以 itemKey 为主键的统一状态读视图。
 *
 * 背景：一篇文献的同步状态散落在 prefs 映射、sync-state.json 镜像、
 * 双目标内容 hash、extra 冗余等多处，各调用方直接翻字段容易漏读/串读。
 * 这里把读路径聚合成单一形状（NoteProfile），档案窗口等展示层统一消费。
 *
 * 边界：只做读聚合。写路径仍走 syncMapping / recordSyncResult（业务主链
 * 锁 / hash / 分区不动），避免影响同步正确性。
 */
import {
  getAllMappings,
  normalizeMappingKey,
  getCraftNoteUrl,
  getWpsContentHash,
  getCraftContentHash,
  getTargetAttempt,
  type TargetAttempt,
  type SyncMappingEntry,
} from "../modules/syncMapping";

import type { LibraryState } from "../modules/craftLibrary";

/** 对齐状态：成功 / 失败 / 未生成（尚无成功记录） */
export type NoteAlignStatus = "success" | "failed" | "pending";

export interface NoteTargetProfile {
  attempt?: TargetAttempt;
  /** WPS noteId 或 Craft documentId */
  id?: string;
  /** 目标笔记链接（Craft 侧独立字段，避免双目标互相覆盖） */
  url?: string;
  /** 该目标上次成功推送的渲染正文 hash */
  contentHash: string;
}

export interface NoteProfile {
  itemKey: string;
  title: string;
  status: NoteAlignStatus;
  lastSync: number;
  lastError?: string;
  lastErrorType?: string;
  lastErrorCode?: number | string;
  /** Zotero 条目最近修改时间（冲突判定基准） */
  itemModified?: string;
  /** 回流子笔记的 Zotero item id */
  pullNoteId?: string;
  wps: NoteTargetProfile;
  craft: NoteTargetProfile;
  craftLibrary?: LibraryState & { collectionId: string };
}

function toProfile(itemKey: string, entry: SyncMappingEntry): NoteProfile {
  const wpsAttempt = getTargetAttempt(entry, "wps");
  const craftAttempt = getTargetAttempt(entry, "craft");
  const attempts = [wpsAttempt, craftAttempt].filter(
    (attempt) => attempt !== undefined,
  );
  const failure = attempts
    .filter((attempt) => !attempt.success)
    .sort((a, b) => b.lastSync - a.lastSync)[0];
  const hasTargetState = Boolean(
    entry.targets || (entry.noteId && entry.craftDocId),
  );
  return {
    itemKey,
    title: entry.title || "-",
    status: hasTargetState
      ? failure
        ? "failed"
        : attempts.length
          ? "success"
          : "pending"
      : entry.lastSuccess === true
        ? "success"
        : entry.lastSuccess === false
          ? "failed"
          : "pending",
    lastSync: entry.lastSync || 0,
    lastError: hasTargetState ? failure?.error : entry.lastError,
    lastErrorType: hasTargetState ? failure?.errorType : entry.lastErrorType,
    lastErrorCode: hasTargetState ? failure?.errorCode : entry.lastErrorCode,
    craftLibrary: Object.values(entry.craftLibraries ?? {}).sort(
      (a, b) => (b.lastIndexSync ?? 0) - (a.lastIndexSync ?? 0),
    )[0],
    itemModified: entry.itemModified,
    pullNoteId: entry.pullNoteId,
    wps: {
      attempt: wpsAttempt,
      id: entry.noteId,
      url: entry.noteUrl,
      contentHash: getWpsContentHash(entry),
    },
    craft: {
      attempt: craftAttempt,
      id: entry.craftDocId,
      url: getCraftNoteUrl(entry),
      contentHash: getCraftContentHash(entry),
    },
  };
}

/**
 * 读单篇 profile；无映射返回 null。
 *
 * 注意与 getMappedEntry 的差别：后者要求 noteId 存在（WPS 主流程守卫），
 * 这里聚合全部条目——Craft-only、失败未建笔记的条目也应可见。
 */
export function getNoteProfile(itemKey: string): NoteProfile | null {
  // 存储键带 libraryID 作用域；裸 itemKey 调用按用户库规范化后再查
  const key = normalizeMappingKey(itemKey);
  const entry = getAllMappings()[key];
  return entry ? toProfile(key, entry) : null;
}

/** 全部 profile，按最近同步时间倒序 */
export function listNoteProfiles(): NoteProfile[] {
  return Object.entries(getAllMappings())
    .map(([key, entry]) => toProfile(key, entry))
    .sort((a, b) => (b.lastSync || 0) - (a.lastSync || 0));
}

/** 任一目标已生成笔记 */
export function isNoteGenerated(profile: NoteProfile): boolean {
  return Boolean(profile.wps.id || profile.craft.id);
}
