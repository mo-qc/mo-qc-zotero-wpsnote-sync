/**
 * 维护 Zotero itemKey ↔ WPS noteId / Craft docId 的映射表。
 *
 * 公开 API 全是同步函数（10 个模块直接调用），运行时读的是内存缓存；
 * 持久化由 `utils/mappingStore.ts` 负责：meta v=2 后 JSON 文件为权威，
 * 500ms 防抖原子落盘，不再每次同步重写约 9.5KB 的 pref 字符串；
 * pref 仅保留降级快照，并在文件写失败时兜底写入。
 */

import type { ReauthoringEnvelope } from "../types/layout";
import type { LibraryState } from "./craftLibrary";
import { getPref, setPref } from "../utils/prefs";
import {
  initMappingStore,
  flushMappingMirror,
  parseMappingPref,
  scheduleMappingMirror,
  serializeMappingMeta,
  MAPPING_META_VERSION,
  type MappingMeta,
  type MappingStorageMode,
} from "../utils/mappingStore";

const PREF_KEY = "syncMapping";
const META_PREF_KEY = "syncMappingMeta";

export type WpsPendingWrite = {
  documentId?: string;
  noteUrl?: string;
  replacesNoteId?: string;
  bodyHash: string;
  initialize?: boolean;
  paperMarkerId?: string;
  paperKey?: string;
  paperNoteImages?: boolean;
  paperRegion?: import("./paperRegion").PaperRegionProgress;
  region?: import("./wpsMcpClient").WpsRegionProgress;
};

export function setWpsPendingWrite(itemKey: string, pending?: WpsPendingWrite) {
  const key = normalizeMappingKey(itemKey);
  const mapping = loadMapping();
  const entry = { ...(mapping[key] ?? { lastSync: 0 }) };
  if (pending) entry.wpsPending = pending;
  else delete entry.wpsPending;
  mapping[key] = entry;
  saveMapping(mapping);
  checkpointMapping();
}

export type MappingTarget = "wps" | "craft";

export interface TargetAttempt {
  lastSync: number;
  success: boolean;
  outcome?: "success" | "failed" | "unknown" | "not-attempted";
  error?: string;
  errorType?: string;
  errorCode?: number | string;
  itemModified?: string;
}

export interface SyncMappingEntry {
  targets?: Partial<Record<MappingTarget, TargetAttempt>>;
  wpsPending?: WpsPendingWrite;
  paperSources?: Partial<Record<MappingTarget, string | null>>;
  paperMedia?: Partial<Record<MappingTarget, string[]>>;
  /** Craft 获批同步写后绑定的再加工信封（严格回读通过后更新） */
  craftEnvelope?: ReauthoringEnvelope;
  noteId?: string;
  noteUrl?: string;
  /** Craft 目标：documentId（与 WPS noteId 并存，双目标同时同步时互不覆盖） */
  craftDocId?: string;
  /** 用户显式设置过单篇目标；true + 无 craftDocId 表示有意解绑，阻止 Extra 回退 */
  craftTargetExplicit?: boolean;
  /** Craft 文档分享链接（与 WPS noteUrl 分离，双目标同时开时互不覆盖） */
  craftNoteUrl?: string;
  title?: string;
  lastSync: number;
  itemModified?: string;
  /** WPS 端修改时间基准（数字时间戳） */
  noteModified?: string;
  /** Craft 端修改时间基准（ISO 时间）：与 noteModified 分离，双目标同时开时互不覆盖 */
  craftNoteModified?: string;
  lastSuccess?: boolean;
  lastError?: string;
  lastErrorType?: string;
  lastErrorCode?: number | string;
  /** 上次回流拉取写入的 Zotero 子笔记 id（重复拉取时更新该子笔记而非新建） */
  pullNoteId?: string;
  wpsPullHash?: string;
  wpsPullSource?: string;
  craftPullSource?: string;
  craftPullNoteId?: string;
  craftPullHash?: string;
  /** Zotero 区渲染内容指纹（不含同步脚注）：相同则零请求跳过写入 */
  /** @deprecated 早期 WPS/Craft 共用一个字段，双目标会互相覆盖；勿再写入 */
  contentHash?: string;
  /** 上次推给 WPS 的渲染正文指纹（与 Craft 分离） */
  wpsContentHash?: string;
  /** 上次推给 Craft 的渲染正文指纹（与 WPS 分离） */
  craftContentHash?: string;
  /** Craft 分区标记块 id：标记之前为 Zotero 区（同步器独占），之后为用户笔记区（永不覆盖） */
  markerBlockId?: string;
  craftOwnership?: string;
  craftLibraries?: Record<string, LibraryState & { collectionId: string }>;
  /** WPS 分区标记块 id：与 Craft markerBlockId 并存，双目标同时开时互不覆盖 */
  wpsMarkerBlockId?: string;
}

/**
 * Craft 端修改时间基准：优先 craftNoteModified；兼容旧数据——
 * 早期 Craft 同步复用 noteModified 存 ISO 时间，仅当其为 ISO 格式时回退采用。
 * （WPS 数字时间戳回退返回空串，表示无基准 → 走完整同步重建）
 */
export function getCraftBaseline(entry: SyncMappingEntry): string {
  if (entry.craftNoteModified) return entry.craftNoteModified;
  const legacy = String(entry.noteModified || "");
  return /^\d{4}-\d{2}-\d{2}T/.test(legacy) ? legacy : "";
}

/**
 * Craft 文档链接：优先专用字段；兼容早期「只开 Craft」的条目把链接写进
 * noteUrl 的旧数据（双目标条目不能回退，否则会误把 WPS 链接当 Craft 链接）。
 */
export function getCraftNoteUrl(entry: SyncMappingEntry): string {
  if (entry.craftNoteUrl) return entry.craftNoteUrl;
  if (entry.craftDocId && !entry.noteId) return entry.noteUrl || "";
  return "";
}

/** 各目标独立的内容基准；旧 contentHash 只作为 Craft 的兼容回退。 */
/** A shared legacy result is attributable only when exactly one target was mapped. */
export function getTargetAttempt(
  entry: SyncMappingEntry | undefined,
  target: MappingTarget,
): TargetAttempt | undefined {
  if (!entry) return undefined;
  if (entry.targets?.[target]) return entry.targets[target];
  const only =
    entry.noteId && !entry.craftDocId
      ? "wps"
      : entry.craftDocId && !entry.noteId
        ? "craft"
        : undefined;
  if (entry.targets || only !== target || entry.lastSuccess === undefined)
    return undefined;
  return {
    lastSync: entry.lastSync,
    success: entry.lastSuccess,
    error: entry.lastError,
    errorType: entry.lastErrorType,
    errorCode: entry.lastErrorCode,
    itemModified: entry.itemModified,
  };
}

export function getWpsContentHash(entry: SyncMappingEntry): string {
  return entry.wpsContentHash || "";
}

export function getCraftContentHash(entry: SyncMappingEntry): string {
  return entry.craftContentHash || entry.contentHash || "";
}

export interface SyncMapping {
  [mappingKey: string]: SyncMappingEntry;
}

/**
 * 映射主键 = `libraryID:itemKey`。
 * Zotero item key 只在 library 内唯一：个人库与群组库、不同群组库之间
 * 同 key 条目若共用裸 key 映射，会互相覆盖 noteId / 内容基准。
 * 旧数据里的裸 key 一律按用户库理解（历史版本只支持用户库解析）。
 */
export function mappingKeyFor(item: {
  key: string;
  libraryID?: number;
}): string {
  const libraryID =
    item.libraryID ?? (globalThis as any).Zotero?.Libraries?.userLibraryID ?? 1;
  return `${libraryID}:${item.key}`;
}

/** 解析映射主键；兼容旧裸 key（按用户库） */
export function parseMappingKey(mappingKey: string): {
  libraryID: number;
  itemKey: string;
} {
  const match = /^(\d+):(.+)$/.exec(String(mappingKey || ""));
  if (match) {
    return { libraryID: Number(match[1]), itemKey: match[2] };
  }
  const fallback = (globalThis as any).Zotero?.Libraries?.userLibraryID ?? 1;
  return { libraryID: fallback, itemKey: String(mappingKey || "") };
}

/**
 * 公开 API 入口统一规范化键：旧式裸 key 调用按用户库理解，
 * 避免某处漏传 libraryID 时同一条目出现「裸 key」与「带前缀」两份映射。
 */
export function normalizeMappingKey(itemKey: string): string {
  const key = String(itemKey || "");
  return /^\d+:/.test(key) ? key : `${parseMappingKey(key).libraryID}:${key}`;
}

/** 旧裸 key → 带库作用域；冲突时保留 lastSync 较新的一条 */
function migrateLegacyKeys(mapping: SyncMapping): {
  mappings: SyncMapping;
  changed: boolean;
} {
  let changed = false;
  const out: SyncMapping = {};
  for (const [key, entry] of Object.entries(mapping)) {
    if (/^\d+:/.test(key)) {
      out[key] = entry;
      continue;
    }
    changed = true;
    const scoped = `${parseMappingKey(key).libraryID}:${key}`;
    const existing = out[scoped];
    out[scoped] =
      existing && (existing.lastSync || 0) > (entry.lastSync || 0)
        ? existing
        : entry;
  }
  return { mappings: out, changed };
}

// 内存缓存，避免每次读写都序列化/反序列化 JSON
let mappingCache: SyncMapping | null = null;
/** initMappingPersistence 之后确定；初始按旧版 pref 权威，保证未初始化时也安全 */
let storageMode: MappingStorageMode = "pref";
let mappingMeta: MappingMeta = { v: 0, prefSavedAt: 0 };

function loadMapping(): SyncMapping {
  if (mappingCache) return mappingCache;
  const raw = String(getPref(PREF_KEY) || "{}");
  const parsed = parseMappingPref(raw);
  if (parsed === null) {
    // 坏 JSON 不就地清空：启动时 initMappingPersistence 会优先用文件镜像恢复，
    // 并把损坏原文另存备份；这里先以空表运行，避免解析异常卡死整个模块。
    ztoolkit.log(
      "Failed to parse sync mapping pref; awaiting file-mirror recovery",
    );
    mappingCache = {};
  } else {
    mappingCache = parsed;
  }
  // 旧版本裸 itemKey → libraryID:itemKey（在内存中完成并立即持久化）
  const migrated = migrateLegacyKeys(mappingCache);
  if (migrated.changed) {
    mappingCache = migrated.mappings;
    saveMapping(mappingCache);
  }
  return mappingCache;
}

/** 写大 pref：仅旧版 pref 权威模式，或文件写失败时的兜底 */
function persistToPref(mapping: SyncMapping): void {
  try {
    setPref(PREF_KEY, JSON.stringify(mapping) as any);
    if (storageMode === "file") {
      // 兜底写入必须留时间戳：启动时据此判断 pref 是否比文件新
      mappingMeta = {
        v: MAPPING_META_VERSION,
        prefSavedAt: Math.max(Date.now(), mappingMeta.prefSavedAt + 1),
      };
      setPref(META_PREF_KEY, serializeMappingMeta(mappingMeta) as any);
    }
  } catch (e) {
    ztoolkit.log("Failed to save sync mapping pref", e);
  }
}

export function checkpointMapping(): void {
  if (setPref(PREF_KEY, JSON.stringify(loadMapping())) === false) {
    throw new Error("Craft 同步映射保存失败。");
  }
  if (storageMode === "file") {
    mappingMeta = {
      v: MAPPING_META_VERSION,
      prefSavedAt: Math.max(Date.now() + 1, mappingMeta.prefSavedAt + 1),
    };
    if (setPref(META_PREF_KEY, serializeMappingMeta(mappingMeta)) === false) {
      throw new Error("Craft 同步映射保存失败。");
    }
  }
  if (typeof Services !== "undefined") Services.prefs.savePrefFile(null);
}

function saveMapping(mapping: SyncMapping): void {
  mappingCache = mapping;
  try {
    if (storageMode === "file") {
      // 文件权威：防抖原子写文件，失败时回调里兜底写 pref
      scheduleMappingMirror(mapping, persistToPref);
    } else {
      persistToPref(mapping);
      scheduleMappingMirror(mapping);
    }
  } catch (e) {
    ztoolkit.log("Failed to save sync mapping", e);
  }
}

/**
 * 启动时调用一次：校验 pref 与文件镜像、按需恢复、写出首份镜像。
 * 由 hooks.onStartup await；store 内部已对 IO 失败降级，不影响插件启动。
 */
export async function initMappingPersistence(): Promise<void> {
  try {
    const result = await initMappingStore({
      readPref: () => String(getPref(PREF_KEY) || "{}"),
      writePref: (text) => setPref(PREF_KEY, text as any),
      readMeta: () => String(getPref(META_PREF_KEY) || ""),
      writeMeta: (meta) => {
        mappingMeta = meta;
        setPref(META_PREF_KEY, serializeMappingMeta(meta) as any);
      },
      setMappings: (mappings) => {
        const migrated = migrateLegacyKeys(mappings);
        mappingCache = migrated.mappings;
        if (migrated.changed) saveMapping(mappingCache);
      },
    });
    storageMode = result.mode;
    ztoolkit.log(
      "sync mapping store ready",
      result.action,
      result.mode,
      result.count,
    );
  } catch (e) {
    ztoolkit.log("sync mapping store init failed (prefs-only mode)", e);
  }
}

export function getMappedEntry(itemKey: string): SyncMappingEntry | undefined {
  itemKey = normalizeMappingKey(itemKey);
  const mapping = loadMapping();
  const entry = mapping[itemKey];
  if (entry?.noteId) {
    return entry;
  }
  return undefined;
}

/**
 * Craft 目标专用读取：守卫 craftDocId 而非 noteId。
 * 不放宽 getMappedEntry 本体——WPS 主流程依赖 noteId 守卫，
 * craft-only 条目若被它放行会导致 WPS 可见性校验误判、误删映射。
 */
/** 设置或解除单篇 Craft 目标；只改目标字段并保留 WPS 与历史同步状态。 */
export function setCraftTarget(itemKey: string, craftDocId?: string): void {
  itemKey = normalizeMappingKey(itemKey);
  const mapping = loadMapping();
  const entry: SyncMappingEntry = {
    ...(mapping[itemKey] || { lastSync: 0 }),
    craftTargetExplicit: true,
  };
  const target = String(craftDocId || "").trim();
  if (target) entry.craftDocId = target;
  else {
    delete entry.craftDocId;
    delete entry.craftNoteUrl;
    delete entry.craftNoteModified;
    delete entry.craftContentHash;
    delete entry.markerBlockId;
    delete entry.craftOwnership;
    delete entry.craftEnvelope;
  }
  mapping[itemKey] = entry;
  saveMapping(mapping);
}

export function getCraftMappedEntry(
  itemKey: string,
): SyncMappingEntry | undefined {
  itemKey = normalizeMappingKey(itemKey);
  const mapping = loadMapping();
  const entry = mapping[itemKey];
  if (entry?.craftDocId || entry?.craftTargetExplicit) return entry;
  return undefined;
}

export function getCraftLibraryState(
  itemKey: string,
  scope: string,
): LibraryState | undefined {
  return loadMapping()[normalizeMappingKey(itemKey)]?.craftLibraries?.[scope];
}

export async function setCraftLibraryState(
  itemKey: string,
  scope: string,
  collectionId: string,
  state: LibraryState,
): Promise<void> {
  itemKey = normalizeMappingKey(itemKey);
  const mapping = loadMapping();
  const previous = mapping[itemKey] || { lastSync: 0 };
  mapping[itemKey] = {
    ...previous,
    craftLibraries: {
      ...previous.craftLibraries,
      [scope]: { ...state, collectionId, lastIndexSync: Date.now() },
    },
  };
  saveMapping(mapping);
  await flushMappingMirror();
  checkpointMapping();
}

export function getMappedNote(
  itemKey: string,
): { noteId: string; noteUrl: string } | undefined {
  const entry = getMappedEntry(itemKey);
  if (entry?.noteId) {
    return { noteId: entry.noteId, noteUrl: entry.noteUrl || "" };
  }
  return undefined;
}

export function recordSyncResult(
  itemKey: string,
  result: {
    success: boolean;
    target?: MappingTarget;
    outcome?: TargetAttempt["outcome"];
    title?: string;
    noteId?: string;
    noteUrl?: string;
    craftDocId?: string;
    craftNoteUrl?: string;
    itemModified?: string;
    noteModified?: string;
    craftNoteModified?: string;
    error?: string;
    errorType?: string;
    errorCode?: number | string;
    contentHash?: string;
    wpsContentHash?: string;
    craftContentHash?: string;
    markerBlockId?: string;
    craftOwnership?: string;
    wpsMarkerBlockId?: string;
    craftEnvelope?: ReauthoringEnvelope;
    paperSource?: string | null;
    paperMedia?: string[];
  },
): void {
  itemKey = normalizeMappingKey(itemKey);
  const mapping = loadMapping();
  const entry: SyncMappingEntry = {
    ...mapping[itemKey],
    lastSync: Date.now(),
    lastSuccess: result.success,
    lastError: result.error,
    lastErrorType: result.errorType,
    lastErrorCode: result.errorCode,
  };
  const previous = mapping[itemKey];
  if (result.target) {
    const other = result.target === "wps" ? "craft" : "wps";
    const otherAttempt = getTargetAttempt(previous, other);
    entry.targets = {
      ...previous?.targets,
      ...(otherAttempt ? { [other]: otherAttempt } : {}),
      [result.target]: {
        lastSync: entry.lastSync,
        success: result.success,
        outcome: result.outcome ?? (result.success ? "success" : "failed"),
        error: result.error,
        errorType: result.errorType,
        errorCode: result.errorCode,
        itemModified:
          result.success && result.itemModified !== undefined
            ? result.itemModified
            : getTargetAttempt(previous, result.target)?.itemModified,
      },
    };
  }
  if (result.title) {
    entry.title = result.title;
  }
  if (result.noteId) {
    if (previous?.noteId && previous.noteId !== result.noteId) {
      delete entry.noteModified;
      delete entry.wpsContentHash;
      delete entry.wpsMarkerBlockId;
      delete entry.wpsPullHash;
      delete entry.wpsPullSource;
      delete entry.noteUrl;
    }
    entry.noteId = result.noteId;
  }
  if (result.noteUrl) {
    entry.noteUrl = result.noteUrl;
  }
  if (result.craftDocId) {
    if (previous?.craftDocId && previous.craftDocId !== result.craftDocId) {
      for (const field of CRAFT_MAPPING_FIELDS) delete entry[field];
      delete entry.craftPullNoteId;
      delete entry.craftPullSource;
      delete entry.craftPullHash;
      if (!entry.noteId) {
        delete entry.noteUrl;
        delete entry.noteModified;
        delete entry.contentHash;
      }
    }
    entry.craftDocId = result.craftDocId;
  }
  if (result.craftNoteUrl) {
    entry.craftNoteUrl = result.craftNoteUrl;
  }
  if (result.itemModified !== undefined) {
    entry.itemModified = result.itemModified;
  }
  if (result.noteModified !== undefined) {
    entry.noteModified = result.noteModified;
  }
  if (result.craftNoteModified !== undefined) {
    entry.craftNoteModified = result.craftNoteModified;
  }
  if (result.contentHash !== undefined) {
    entry.contentHash = result.contentHash;
  }
  if (result.wpsContentHash !== undefined) {
    entry.wpsContentHash = result.wpsContentHash;
  }
  if (result.craftContentHash !== undefined) {
    entry.craftContentHash = result.craftContentHash;
  }
  if (result.markerBlockId !== undefined) {
    entry.markerBlockId = result.markerBlockId;
  }
  if (result.wpsMarkerBlockId !== undefined) {
    entry.wpsMarkerBlockId = result.wpsMarkerBlockId;
  }
  if (result.craftOwnership !== undefined)
    entry.craftOwnership = result.craftOwnership;
  if (result.craftEnvelope !== undefined)
    entry.craftEnvelope = result.craftEnvelope;
  if (result.success && result.target && result.paperSource !== undefined) {
    entry.paperSources = {
      ...entry.paperSources,
      [result.target]: result.paperSource,
    };
    const media = { ...entry.paperMedia };
    if (result.paperMedia) media[result.target] = [...result.paperMedia];
    else delete media[result.target];
    entry.paperMedia = media;
  }
  mapping[itemKey] = entry;
  saveMapping(mapping);
}

export function removeMappedNote(itemKey: string): void {
  itemKey = normalizeMappingKey(itemKey);
  const mapping = loadMapping();
  delete mapping[itemKey];
  saveMapping(mapping);
}

const WPS_MAPPING_FIELDS = [
  "noteId",
  "noteUrl",
  "noteModified",
  "wpsContentHash",
  "wpsMarkerBlockId",
] as const;
const CRAFT_MAPPING_FIELDS = [
  "craftDocId",
  "craftNoteUrl",
  "craftNoteModified",
  "craftContentHash",
  "markerBlockId",
  "craftOwnership",
  "craftEnvelope",
] as const;

/**
 * 只清理某一个目标的映射字段：WPS 笔记被删不该连带丢掉 Craft 的
 * docId / 内容基准，反之亦然。两个目标都被清空的条目才整条移除。
 * （Zotero 条目本身被删除时，仍应使用 removeMappedNote 清整条。）
 */
export function clearTargetMapping(
  itemKey: string,
  target: "wps" | "craft",
): void {
  itemKey = normalizeMappingKey(itemKey);
  const mapping = loadMapping();
  const entry = mapping[itemKey];
  if (!entry) return;
  const fields = target === "wps" ? WPS_MAPPING_FIELDS : CRAFT_MAPPING_FIELDS;
  for (const field of fields) {
    delete entry[field];
  }
  // 兼容字段：早期 Craft 把链接放在 noteUrl、基准放在 noteModified/contentHash
  if (target === "craft" && !entry.noteId) {
    delete entry.noteUrl;
    delete entry.noteModified;
    delete entry.contentHash;
  }
  if (entry.targets) delete entry.targets[target];
  if (target === "wps") {
    delete entry.pullNoteId;
    delete entry.wpsPullHash;
    delete entry.wpsPullSource;
  } else {
    delete entry.craftPullNoteId;
    delete entry.craftPullHash;
    delete entry.craftPullSource;
  }
  if (
    !entry.noteId &&
    !entry.craftDocId &&
    !entry.craftLibraries &&
    !entry.craftTargetExplicit &&
    !entry.targets?.wps &&
    !entry.targets?.craft &&
    !entry.wpsPending
  ) {
    delete mapping[itemKey];
  } else {
    mapping[itemKey] = entry;
  }
  saveMapping(mapping);
}

/** 只更新端修改时间基准，不动同步状态（回流拉取后调用；按目标写各自字段，双目标互不覆盖） */
export function updateNoteModified(
  itemKey: string,
  noteModified: string,
  target: "wps" | "craft" = "wps",
) {
  itemKey = normalizeMappingKey(itemKey);
  const mapping = loadMapping();
  const entry = mapping[itemKey];
  if (!entry?.noteId && !entry?.craftDocId) return;
  if (target === "craft") {
    entry.craftNoteModified = noteModified;
  } else {
    entry.noteModified = noteModified;
  }
  mapping[itemKey] = entry;
  saveMapping(mapping);
}

/** 记录回流写入的子笔记 id，重复拉取时复用（防止子笔记无限堆积） */
export function recordPullNoteId(
  itemKey: string,
  pullNoteId: string,
  craftHash?: string,
  wpsHash?: string,
  sourceId?: string,
): void {
  itemKey = normalizeMappingKey(itemKey);
  const mapping = loadMapping();
  const entry = mapping[itemKey];
  if (!entry?.noteId && !entry?.craftDocId) return;
  if (craftHash !== undefined) {
    entry.craftPullNoteId = pullNoteId;
    entry.craftPullHash = craftHash;
    entry.craftPullSource = sourceId ?? entry.craftDocId;
  } else {
    entry.pullNoteId = pullNoteId;
    entry.wpsPullHash = wpsHash;
    entry.wpsPullSource = sourceId ?? entry.noteId;
  }
  mapping[itemKey] = entry;
  saveMapping(mapping);
}

/**
 * 回流子笔记的 HTML 标记（写在笔记开头的注释里）。
 * 渲染同步时据此排除——比 pullNoteId 映射字段更可靠（映射字段存在
 * 竞态覆盖/守卫漏读的历史问题，会导致回流快照被拼回正文造成套娃放大）。
 */
export const PULL_NOTE_MARK = "<!--zotero-wps-sync-pull-note-->";

/** 返回防御性副本：外部遍历/改写不得污染内部缓存。 */
export function getAllMappings(): SyncMapping {
  const source = loadMapping();
  const out: SyncMapping = {};
  for (const [key, entry] of Object.entries(source)) {
    out[key] = { ...entry };
  }
  return out;
}
