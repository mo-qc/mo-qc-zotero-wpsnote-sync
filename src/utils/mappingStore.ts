/**
 * 同步映射表的文件镜像（schemaVersion + 原子写 + 启动恢复）。
 *
 * 设计取舍：syncMapping 的公开 API 全是同步函数，被 9 个模块按同步方式调用；
 * 若把权威存储整体迁到异步文件 IO，需要改写全部调用点，风险远大于收益。
 * 因此保留 Zotero Prefs 作为同步权威源（Gecko 的 prefs.js 落盘本身是事务性的），
 * 额外维护一份带版本号的独立 JSON 文件镜像，用于：
 *   - prefs 被清空 / JSON 损坏时自动恢复映射（否则会重复建笔记）；
 *   - 格式升级时迁移 v0 纯 JSON；
 *   - 写入前后差异留备份，便于人工排查。
 *
 * 文件写入采用「临时文件 + rename」保证原子性；所有 IO 失败都降级为
 * 「仅 pref」，绝不阻断同步主链路。无 Zotero 宿主（单测）时全部 IO 自动跳过。
 */

import type { SyncMapping, SyncMappingEntry } from "../modules/syncMapping";

export const MAPPING_SCHEMA_VERSION = 1;
export const MAPPING_STATE_FILE = "zotero-wpsnote-sync-state.json";
export const MAPPING_BACKUP_FILE = "zotero-wpsnote-sync-state.backup.json";
export const MAPPING_CORRUPT_FILE = "zotero-wpsnote-sync-state.corrupt.txt";
const MIRROR_DEBOUNCE_MS = 500;

export interface MappingStateFile {
  schemaVersion: number;
  savedAt: number;
  mappings: SyncMapping;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === "object" && !Array.isArray(value);
}

/** 过滤掉非对象条目，避免一条坏数据让整张映射表不可用。 */
export function sanitizeMappings(value: unknown): SyncMapping {
  if (!isRecord(value)) return {};
  const out: SyncMapping = {};
  for (const [key, raw] of Object.entries(value)) {
    if (!key || !isRecord(raw)) continue;
    out[key] = raw as unknown as SyncMappingEntry;
  }
  return out;
}

/**
 * 解析文件镜像：兼容 v0（无包装的裸映射 JSON）、v1 与未来更高版本。
 * 未来版本返回 null 并保留文件，避免旧插件降级覆盖新格式。
 */
export function parseMappingState(
  raw: string | null | undefined,
): MappingStateFile | null {
  if (!raw || !raw.trim()) return null;
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return null;
  }
  if (!isRecord(parsed)) return null;
  if ("schemaVersion" in parsed) {
    const version = Number(parsed.schemaVersion);
    if (!Number.isInteger(version) || version < 1) return null;
    if (version > MAPPING_SCHEMA_VERSION) return null;
    return {
      schemaVersion: version,
      savedAt: Number(parsed.savedAt) || 0,
      mappings: sanitizeMappings(parsed.mappings),
    };
  }
  // v0：早期若曾直接把映射 JSON 写入文件，按裸映射迁移到 v1
  return {
    schemaVersion: MAPPING_SCHEMA_VERSION,
    savedAt: 0,
    mappings: sanitizeMappings(parsed),
  };
}

/**
 * 解析 pref 中的映射。空串视为「合法空表」（首次安装），
 * 解析失败才返回 null（表示数据损坏，需从文件镜像恢复）。
 */
export function parseMappingPref(
  raw: string | null | undefined,
): SyncMapping | null {
  if (!raw || !raw.trim()) return {};
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!isRecord(parsed)) return null;
    // 兼容误写入带包装结构的情况
    if ("schemaVersion" in parsed && "mappings" in parsed) {
      return sanitizeMappings(parsed.mappings);
    }
    return sanitizeMappings(parsed);
  } catch {
    return null;
  }
}

export function serializeMappingState(
  mappings: SyncMapping,
  now = Date.now(),
): string {
  return JSON.stringify(
    {
      schemaVersion: MAPPING_SCHEMA_VERSION,
      savedAt: now,
      mappings,
    },
    null,
    2,
  );
}

export type ReconcileAction = "restore" | "seed" | "keep" | "incompatible";

export interface ReconcilePlan {
  action: ReconcileAction;
  mappings: SyncMapping;
  /** 是否先把现有文件另存为备份（两侧条目数不一致时） */
  backupFile: boolean;
}

/** 纯函数：决定启动时要恢复、初始化还是保留现状。 */
export function reconcileMappingSources(
  pref: SyncMapping | null,
  file: MappingStateFile | null,
): ReconcilePlan {
  const prefMappings = pref ?? {};
  const prefCount = Object.keys(prefMappings).length;
  const fileMappings = file?.mappings ?? {};
  const fileCount = Object.keys(fileMappings).length;

  if (file && file.schemaVersion > MAPPING_SCHEMA_VERSION) {
    // 新版本格式：不覆盖文件，也不假装读懂
    return {
      action: "incompatible",
      mappings: prefMappings,
      backupFile: false,
    };
  }
  // pref 损坏或被清空，而文件镜像里还有映射 → 恢复（最关键的一条）
  if (file && fileCount > 0 && (pref === null || prefCount === 0)) {
    return { action: "restore", mappings: fileMappings, backupFile: false };
  }
  // 文件不存在 / 为空 → 用 pref 生成首份镜像
  if (!file || fileCount === 0) {
    return { action: "seed", mappings: prefMappings, backupFile: false };
  }
  // 两侧都有效：pref 为权威，条目数不同时先备份文件
  return {
    action: "keep",
    mappings: prefMappings,
    backupFile: fileCount !== prefCount,
  };
}

function log(...args: unknown[]): void {
  try {
    (globalThis as any).ztoolkit?.log?.(...args);
  } catch {
    /* 日志不可用时静默 */
  }
}

function hasFileIO(): boolean {
  if (typeof IOUtils === "undefined" || typeof PathUtils === "undefined") {
    return false;
  }
  const dir = (globalThis as any).Zotero?.DataDirectory?.dir;
  return typeof dir === "string" && dir.length > 0;
}

function dataDir(): string {
  return String((globalThis as any).Zotero?.DataDirectory?.dir || "");
}

function filePath(name: string): string {
  return PathUtils.join(dataDir(), name);
}

async function writeText(path: string, text: string): Promise<void> {
  const bytes = new TextEncoder().encode(text);
  await (IOUtils as any).write(path, bytes);
}

/** 原子写：先写 .tmp，再 rename 覆盖；rename 不可用时退化为直写。 */
export async function writeMappingFileAtomically(
  mappings: SyncMapping,
  name = MAPPING_STATE_FILE,
): Promise<boolean> {
  if (!hasFileIO()) return false;
  const path = filePath(name);
  const tmp = `${path}.tmp`;
  const text = serializeMappingState(mappings);
  try {
    await writeText(tmp, text);
    try {
      await (IOUtils as any).move(tmp, path, { noOverwrite: false });
    } catch {
      await writeText(path, text);
    }
    return true;
  } catch (e) {
    log("mapping state file write failed (falling back to prefs only)", e);
    return false;
  }
}

export async function readMappingFile(): Promise<MappingStateFile | null> {
  if (!hasFileIO()) return null;
  try {
    const path = filePath(MAPPING_STATE_FILE);
    if (!(await IOUtils.exists(path))) return null;
    const text = new TextDecoder().decode(await IOUtils.read(path));
    return parseMappingState(text);
  } catch (e) {
    log("mapping state file unreadable", e);
    return null;
  }
}

async function writeRawBackup(name: string, raw: string): Promise<void> {
  try {
    await writeText(filePath(name), raw);
  } catch (e) {
    log("mapping backup write failed", e);
  }
}

export interface MappingStoreInitOptions {
  readPref(): string;
  writePref(text: string): void;
  /** 恢复后替换 syncMapping 的内存缓存 */
  setMappings(mappings: SyncMapping): void;
}

export interface MappingStoreInitResult {
  action: ReconcileAction;
  count: number;
}

/** 启动时执行一次：校验 pref / 文件镜像、按需恢复、写入首份镜像。 */
export async function initMappingStore(
  opts: MappingStoreInitOptions,
): Promise<MappingStoreInitResult> {
  const rawPref = opts.readPref();
  const pref = parseMappingPref(rawPref);
  const file = await readMappingFile();
  const plan = reconcileMappingSources(pref, file);

  if (pref === null) {
    // 保住损坏现场，避免后续写入把它永久覆盖掉
    await writeRawBackup(MAPPING_CORRUPT_FILE, rawPref);
  }

  switch (plan.action) {
    case "restore":
      opts.writePref(JSON.stringify(plan.mappings));
      opts.setMappings({ ...plan.mappings });
      log(
        "sync mapping restored from file mirror",
        Object.keys(plan.mappings).length,
      );
      break;
    case "seed":
      await writeMappingFileAtomically(plan.mappings);
      break;
    case "keep":
      if (plan.backupFile) {
        await writeMappingFileAtomically(
          file?.mappings ?? {},
          MAPPING_BACKUP_FILE,
        );
      }
      await writeMappingFileAtomically(plan.mappings);
      break;
    case "incompatible":
      // 不覆盖新版本文件，交给用户升级插件
      log("sync mapping file schema is newer; left untouched");
      break;
  }
  return { action: plan.action, count: Object.keys(plan.mappings).length };
}

// ── 写镜像的 debounce + 串行队列 ────────────────────────────────────────────

let mirrorTimer: ReturnType<typeof setTimeout> | null = null;
let mirrorChain: Promise<unknown> = Promise.resolve();
let pendingSnapshot: SyncMapping | null = null;

function snapshot(mappings: SyncMapping): SyncMapping {
  const out: SyncMapping = {};
  for (const [key, entry] of Object.entries(mappings)) out[key] = { ...entry };
  return out;
}

/** 每次 saveMapping 后调用：合并短时间内的多次写入，串行落盘避免乱序。 */
export function scheduleMappingMirror(mappings: SyncMapping): void {
  if (!hasFileIO()) return;
  pendingSnapshot = snapshot(mappings);
  if (mirrorTimer) clearTimeout(mirrorTimer);
  mirrorTimer = setTimeout(() => {
    mirrorTimer = null;
    const batch = pendingSnapshot;
    pendingSnapshot = null;
    if (!batch) return;
    mirrorChain = mirrorChain
      .catch(() => undefined)
      .then(() => writeMappingFileAtomically(batch));
  }, MIRROR_DEBOUNCE_MS);
}

/** 关闭插件时把未落盘的镜像立即写出。 */
export async function flushMappingMirror(): Promise<void> {
  if (mirrorTimer) {
    clearTimeout(mirrorTimer);
    mirrorTimer = null;
  }
  const batch = pendingSnapshot;
  pendingSnapshot = null;
  if (batch) {
    mirrorChain = mirrorChain
      .catch(() => undefined)
      .then(() => writeMappingFileAtomically(batch));
  }
  await mirrorChain.catch(() => undefined);
}
