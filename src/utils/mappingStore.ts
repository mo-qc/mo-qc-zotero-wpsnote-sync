/**
 * 同步映射表的持久化：内存缓存 + 文件权威 + pref 降级快照。
 *
 * 背景：syncMapping 的公开 API 全是同步函数（10 个模块直接调用），
 * 早期因此让 Zotero Prefs 当权威源，每次同步都全量重写约 9.5KB 的 JSON 字符串，
 * 触发 Zotero 的大字符串性能警告。
 *
 * 现在（meta v=2）：
 *   - 读：启动时一次性载入内存缓存，公开同步 API 签名不变；
 *   - 写：500ms 防抖 + 串行链原子写 JSON 文件（临时文件 + rename），
 *     不再例行重写大 pref；
 *   - pref 保留迁移时刻的快照作为降级与旧版本回装兼容，只有当文件写失败时
 *     才兜底写入，并用 meta.prefSavedAt 标记它可能比文件新；
 *   - 启动按 meta / savedAt 协调：文件可读用文件，pref 兜底较新用较新者，
 *     文件丢失回退 pref，schema 更新则不覆盖文件。
 *
 * 所有 IO 失败都降级为「仅 pref」，绝不阻断同步主链路。
 * 无 Zotero 宿主（单测）时文件 IO 自动跳过并回调 pref 兜底。
 */

import type { SyncMapping, SyncMappingEntry } from "../modules/syncMapping";

export const MAPPING_SCHEMA_VERSION = 1;
/** meta.v >= 2 表示文件已是权威存储（不再例行重写大 pref） */
export const MAPPING_META_VERSION = 2;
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

export type ReconcileAction =
  | "restore"
  | "migrate"
  | "keep"
  | "incompatible"
  | "pref-fallback";

export type MappingStorageMode = "file" | "pref";

export interface MappingMeta {
  /** >= MAPPING_META_VERSION：文件为权威；缺省/其它值：旧版 pref 权威 */
  v: number;
  /** file 权威期间因写文件失败而兜底写 pref 的时间戳（0 = 无兜底写入） */
  prefSavedAt: number;
}

export function parseMappingMeta(
  raw: string | null | undefined,
): MappingMeta | null {
  if (!raw || !raw.trim()) return null;
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!isRecord(parsed)) return null;
    return {
      v: Number(parsed.v) || 0,
      prefSavedAt: Number(parsed.prefSavedAt) || 0,
    };
  } catch {
    return null;
  }
}

export function serializeMappingMeta(meta: MappingMeta): string {
  return JSON.stringify({ v: meta.v, prefSavedAt: meta.prefSavedAt });
}

export interface ReconcilePlan {
  action: ReconcileAction;
  mappings: SyncMapping;
  /** 覆盖文件前先把旧文件另存为备份（两侧内容分歧时） */
  backupFile: boolean;
  /** 本次启动采用的权威存储 */
  mode: MappingStorageMode;
  /** pref 兜底数据比文件新，需要把它写回文件追上 */
  refreshFile: boolean;
}

/** 纯函数：决定启动时以谁为准、是否需要迁移/刷新文件。 */
export function reconcileMappingSources(
  pref: SyncMapping | null,
  file: MappingStateFile | null,
  meta?: MappingMeta | null,
): ReconcilePlan {
  const prefMappings = pref ?? {};
  const prefCount = Object.keys(prefMappings).length;
  const fileMappings = file?.mappings ?? {};
  const fileCount = Object.keys(fileMappings).length;
  const base = { backupFile: false, refreshFile: false };

  if (file && file.schemaVersion > MAPPING_SCHEMA_VERSION) {
    // 新版本格式：不覆盖文件，也不假装读懂
    return {
      ...base,
      action: "incompatible",
      mappings: prefMappings,
      mode: "pref",
    };
  }

  if ((meta?.v ?? 0) >= MAPPING_META_VERSION) {
    if (!file) {
      // 文件丢失/损坏：用 pref 降级快照继续，本次运行回到 pref 权威
      return {
        ...base,
        action: "pref-fallback",
        mappings: prefMappings,
        mode: "pref",
      };
    }
    const prefIsNewer =
      pref !== null &&
      prefCount > 0 &&
      (meta?.prefSavedAt ?? 0) > (file.savedAt || 0);
    return {
      action: "keep",
      mappings: prefIsNewer ? prefMappings : fileMappings,
      backupFile: prefIsNewer && fileCount > 0 && fileCount !== prefCount,
      mode: "file",
      refreshFile: prefIsNewer,
    };
  }

  // 旧版（pref 权威）→ 迁移到文件权威；pref 原样保留作降级快照
  if (file && fileCount > 0 && (pref === null || prefCount === 0)) {
    return { ...base, action: "restore", mappings: fileMappings, mode: "file" };
  }
  return {
    ...base,
    action: "migrate",
    mappings: prefMappings,
    backupFile: fileCount > 0 && fileCount !== prefCount,
    mode: "file",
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
  readMeta?(): string;
  writeMeta?(meta: MappingMeta): void;
  /** 协调完成后替换 syncMapping 的内存缓存 */
  setMappings(mappings: SyncMapping): void;
}

export interface MappingStoreInitResult {
  action: ReconcileAction;
  count: number;
  /** 本次启动实际采用的权威存储（文件写失败时会退回 pref） */
  mode: MappingStorageMode;
}

/** 启动时执行一次：协调 pref / 文件 / meta，必要时迁移到文件权威。 */
export async function initMappingStore(
  opts: MappingStoreInitOptions,
): Promise<MappingStoreInitResult> {
  const rawPref = opts.readPref();
  const pref = parseMappingPref(rawPref);
  const file = await readMappingFile();
  const meta = parseMappingMeta(opts.readMeta?.());
  const plan = reconcileMappingSources(pref, file, meta);
  const count = Object.keys(plan.mappings).length;

  if (pref === null) {
    // 保住损坏现场，避免后续写入把它永久覆盖掉
    await writeRawBackup(MAPPING_CORRUPT_FILE, rawPref);
  }

  if (plan.mode === "file") {
    const shouldWriteFile =
      plan.action === "migrate" ||
      plan.action === "restore" ||
      plan.refreshFile;
    if (shouldWriteFile) {
      if (plan.backupFile) {
        await writeMappingFileAtomically(
          file?.mappings ?? {},
          MAPPING_BACKUP_FILE,
        );
      }
      const ok = await writeMappingFileAtomically(plan.mappings);
      if (!ok) {
        // 写不进去就不能声称文件是权威：本轮回到 pref，下次启动重试
        opts.setMappings({ ...plan.mappings });
        log("mapping file write failed during init; staying on prefs");
        return { action: plan.action, count, mode: "pref" };
      }
    }
    opts.writeMeta?.({ v: MAPPING_META_VERSION, prefSavedAt: 0 });
    opts.setMappings({ ...plan.mappings });
    log("sync mapping store ready (file authoritative)", plan.action, count);
    return { action: plan.action, count, mode: "file" };
  }

  // pref 权威（降级 / schema 不兼容）
  opts.setMappings({ ...plan.mappings });
  if (pref === null && plan.action !== "incompatible") {
    // pref 损坏且文件也不可用：至少把内存里的映射写回一份可读快照
    opts.writePref(JSON.stringify(plan.mappings));
  }
  if (plan.action === "pref-fallback") {
    log("mapping file unavailable; running on pref snapshot");
  }
  if (plan.action === "incompatible") {
    log("sync mapping file schema is newer; left untouched");
  }
  return { action: plan.action, count, mode: "pref" };
}

// ── 写镜像的 debounce + 串行队列 ────────────────────────────────────────────

let mirrorTimer: ReturnType<typeof setTimeout> | null = null;
let mirrorChain: Promise<unknown> = Promise.resolve();
let pendingSnapshot: SyncMapping | null = null;
let pendingFailure: ((mappings: SyncMapping) => void) | undefined;

function snapshot(mappings: SyncMapping): SyncMapping {
  const out: SyncMapping = {};
  for (const [key, entry] of Object.entries(mappings)) out[key] = { ...entry };
  return out;
}

function takePending(): {
  batch: SyncMapping | null;
  onFailure?: (mappings: SyncMapping) => void;
} {
  const batch = pendingSnapshot;
  const onFailure = pendingFailure;
  pendingSnapshot = null;
  pendingFailure = undefined;
  return { batch, onFailure };
}

function enqueueWrite(
  batch: SyncMapping,
  onFailure?: (mappings: SyncMapping) => void,
): void {
  mirrorChain = mirrorChain
    .catch(() => undefined)
    .then(async () => {
      const ok = await writeMappingFileAtomically(batch);
      // 文件写失败必须让调用方兜底写 pref，否则这次同步的映射只存在于内存
      if (!ok) onFailure?.(batch);
    });
}

/**
 * 每次 saveMapping 后调用：合并短时间内的多次写入，串行落盘避免乱序。
 * onFailure 在「无文件 IO」或「原子写失败」时触发，用于 pref 兜底。
 */
export function scheduleMappingMirror(
  mappings: SyncMapping,
  onFailure?: (mappings: SyncMapping) => void,
): void {
  pendingSnapshot = snapshot(mappings);
  if (onFailure) pendingFailure = onFailure;
  if (!hasFileIO()) {
    const { batch, onFailure: cb } = takePending();
    if (batch) cb?.(batch);
    return;
  }
  if (mirrorTimer) clearTimeout(mirrorTimer);
  mirrorTimer = setTimeout(() => {
    mirrorTimer = null;
    const { batch, onFailure: cb } = takePending();
    if (batch) enqueueWrite(batch, cb);
  }, MIRROR_DEBOUNCE_MS);
}

/** 关闭插件时把未落盘的镜像立即写出，并等待串行链结束。 */
export async function flushMappingMirror(): Promise<void> {
  if (mirrorTimer) {
    clearTimeout(mirrorTimer);
    mirrorTimer = null;
  }
  const { batch, onFailure } = takePending();
  if (batch) enqueueWrite(batch, onFailure);
  await mirrorChain.catch(() => undefined);
}
