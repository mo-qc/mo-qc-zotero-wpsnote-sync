/**
 * llm-for-zotero Agent 工具注册 + 本插件 MCP Server 共享的工具定义。
 *
 * 两个入口复用同一份 TOOL_DEFS：
 * - llm-for-zotero 的 `Zotero.LLMForZotero.api.agent.registerTool`（对话式同步）
 * - 本插件暴露的 `/wpsnote/mcp` JSON-RPC 端点（外部 MCP 客户端）
 *
 * executionClass 全部为 "read"：llm4zotero 的 external_effect 要求
 * effectOperations 必须命中其宿主 OPERATION_CATALOG（仅 Zotero 内部操作），
 * WPS 外部写无法合法申报；写工具改用 shouldRequireConfirmation 请求 HITL
 * 确认卡作为补偿（read 工具官方允许弹确认）。
 */

import { syncItem, beginOperation, endOperation } from "./syncEngine";
import { getAllMappings } from "./syncMapping";
import { pollOnce } from "./changePoller";
import { pullFromWps } from "./ui";
import { getPref } from "../utils/prefs";
import { extractItemData } from "./zoteroItem";
import { missingToolNames } from "../utils/toolRegistry";

export interface ToolDef {
  spec: {
    name: string;
    description: string;
    inputSchema: object;
    executionClass: "read" | "control" | "external_effect";
    workCategory:
      | "retrieval"
      | "planning"
      | "generation"
      | "zotero_action"
      | "external_system";
    exposure?: "model" | "internal";
  };
  validate: (
    args: unknown,
  ) => { ok: true; value: unknown } | { ok: false; error: string };
  execute: (input: any) => Promise<unknown>;
  needsConfirmation?: boolean;
}

function ok<T>(value: T) {
  return { ok: true as const, value };
}
function fail(error: string) {
  return { ok: false as const, error };
}

function resolveItemsByKey(keys: string[]): {
  items: Zotero.Item[];
  missing: string[];
} {
  const items: Zotero.Item[] = [];
  const missing: string[] = [];
  for (const key of keys) {
    const item = Zotero.Items.getByLibraryAndKey(
      Zotero.Libraries.userLibraryID,
      String(key || "").trim(),
    );
    if (item) items.push(item);
    else missing.push(String(key));
  }
  return { items, missing };
}

const statusTool: ToolDef = {
  spec: {
    name: "wps_sync_status",
    description:
      "查询 Zotero → WPS/Craft 笔记同步状态：映射条数、轮询开关与间隔、MCP 接口类型。只读。",
    inputSchema: { type: "object", properties: {} },
    executionClass: "read",
    workCategory: "external_system",
  },
  validate: (args) => {
    if (args !== undefined && args !== null && typeof args !== "object")
      return fail("arguments must be an object");
    return ok({});
  },
  execute: async () => {
    const mappings = getAllMappings();
    const keys = Object.keys(mappings);
    return {
      mappedNotes: keys.length,
      changePollEnabled: Boolean(getPref("changePollEnabled")),
      changePollIntervalMinutes: Number(getPref("changePollInterval") || 30),
      mcpInterfaceType: String(getPref("mcpInterfaceType") || "cloud"),
      sample: keys.slice(0, 5),
    };
  },
};

const pollTool: ToolDef = {
  spec: {
    name: "wps_poll_changes",
    description:
      "立即检查所有已同步的 WPS 笔记是否在 WPS 端被修改过（对比 update_time 基准），返回改动清单。只读，不写入任何一端。",
    inputSchema: { type: "object", properties: {} },
    executionClass: "read",
    workCategory: "external_system",
  },
  validate: (args) => {
    if (args !== undefined && args !== null && typeof args !== "object")
      return fail("arguments must be an object");
    return ok({});
  },
  execute: async () => {
    const changed = await pollOnce();
    return { changedCount: changed.length, changed };
  },
};

const syncTool: ToolDef = {
  spec: {
    name: "wps_sync_item",
    description:
      "把指定 Zotero 条目同步到 WPS 笔记（按条目 key 定位）。会创建或更新 WPS 笔记，属于外部写操作，执行前应请求用户确认。",
    inputSchema: {
      type: "object",
      required: ["itemKeys"],
      properties: {
        itemKeys: {
          type: "array",
          items: { type: "string" },
          description: "Zotero 条目 key 列表（条目信息栏可见的 8 位 key）",
        },
      },
    },
    executionClass: "read",
    workCategory: "external_system",
  },
  needsConfirmation: true,
  validate: (args) => {
    const rec = (args || {}) as Record<string, unknown>;
    const raw = rec.itemKeys;
    if (!Array.isArray(raw) || raw.length === 0)
      return fail("itemKeys must be a non-empty array of item keys");
    const keys = raw.map((k) => String(k || "").trim()).filter(Boolean);
    if (!keys.length) return fail("itemKeys contains no valid keys");
    if (keys.length > 50) return fail("itemKeys limited to 50 per call");
    return ok({ itemKeys: keys });
  },
  execute: async (input: { itemKeys: string[] }) => {
    const { items, missing } = resolveItemsByKey(input.itemKeys);
    if (!items.length) return { synced: 0, missing, errors: [] };
    if (!beginOperation("sync"))
      throw new Error("Another sync/pull operation is in progress");
    const results = [];
    try {
      for (const item of items) {
        results.push(await syncItem(item, { updateExisting: true }));
      }
    } finally {
      endOperation();
    }
    return {
      synced: results.filter((r) => r.success).length,
      failed: results
        .filter((r) => !r.success)
        .map((r) => ({ itemKey: r.itemKey, error: r.error })),
      missing,
      noteUrls: results
        .filter((r) => r.success && r.noteUrl)
        .map((r) => r.noteUrl),
    };
  },
};

const pullTool: ToolDef = {
  spec: {
    name: "wps_pull_note",
    description:
      "把指定条目在 WPS 端的笔记改动拉取回 Zotero 子笔记（回流）。会写入 Zotero 笔记，属于本地写操作，执行前应请求用户确认。",
    inputSchema: {
      type: "object",
      required: ["itemKeys"],
      properties: {
        itemKeys: {
          type: "array",
          items: { type: "string" },
          description: "Zotero 条目 key 列表",
        },
      },
    },
    executionClass: "read",
    workCategory: "external_system",
  },
  needsConfirmation: true,
  validate: (args) => {
    const rec = (args || {}) as Record<string, unknown>;
    const raw = rec.itemKeys;
    if (!Array.isArray(raw) || raw.length === 0)
      return fail("itemKeys must be a non-empty array of item keys");
    const keys = raw.map((k) => String(k || "").trim()).filter(Boolean);
    if (!keys.length) return fail("itemKeys contains no valid keys");
    if (keys.length > 50) return fail("itemKeys limited to 50 per call");
    return ok({ itemKeys: keys });
  },
  execute: async (input: { itemKeys: string[] }) => {
    const { items, missing } = resolveItemsByKey(input.itemKeys);
    if (!items.length) return { pulled: 0, missing };
    // 透传真实统计：锁被占用/条目失败时不能虚报 pulled=items.length
    const stat = await pullFromWps(items);
    if (stat && stat.started === false) {
      throw new Error("Another sync/pull operation is in progress");
    }
    return {
      pulled: stat?.ok ?? 0,
      skipped: stat?.skipped ?? 0,
      failed: stat?.failed ?? 0,
      missing,
    };
  },
};

// ===== paper-deconstruction 数据桥（vendor/paper-deconstruction-skills 的 Zotero 通道）=====
// 对齐 zotero_local.py 的选择器语义（题名/DOI/8位key/zotero://链接/集合递归/全库），
// 但在 Zotero 进程内执行：无 SQLite 锁风险，且能读到 zotero_local.py 拿不到的批注/子笔记。

const PAPER_ITEM_TYPES = new Set([
  "journalArticle",
  "conferencePaper",
  "preprint",
  "bookSection",
  "book",
  "report",
  "thesis",
  "manuscript",
  "document",
]);

/** 从 zotero://select/… 与 zotero://open-pdf/… 链接提取 8 位条目 key */
function keyFromZoteroLink(link: string): string | null {
  const m = link.match(
    /^zotero:\/\/(?:select|open-pdf)\/[^/\s]+\/(?:items\/)?([A-Za-z0-9]{8})(?:[/?#]|$)/,
  );
  return m ? m[1].toUpperCase() : null;
}

function countPdfAnnotations(item: Zotero.Item): number {
  let n = 0;
  const attIds = item.getAttachments ? item.getAttachments() : [];
  for (const attId of attIds) {
    const att = Zotero.Items.get(attId);
    if (!att || !att.isPDFAttachment || !att.isPDFAttachment()) continue;
    try {
      n += (att.getAnnotations?.() || []).length;
    } catch (e) {
      /* 批注读取失败不阻塞清单 */
    }
  }
  return n;
}

function itemTypeKey(item: Zotero.Item): string {
  const t = item.itemType as unknown;
  if (typeof t === "string") return t;
  return String((t as { key?: string })?.key || "");
}

async function pdfStatus(item: Zotero.Item): Promise<{
  status: "ok" | "missing_file" | "no_pdf";
  pdfCount: number;
}> {
  const attIds = item.getAttachments ? item.getAttachments() : [];
  let pdfCount = 0;
  let anyExists = false;
  for (const attId of attIds) {
    const att = Zotero.Items.get(attId);
    if (!att || !att.isPDFAttachment || !att.isPDFAttachment()) continue;
    pdfCount++;
    try {
      const p = String(att.getFilePath?.() || "");
      if (p && typeof IOUtils !== "undefined" && (await IOUtils.exists(p)))
        anyExists = true;
      else if (p) anyExists = anyExists || false;
      else anyExists = true; // 路径不可判定时按存在处理，交给后续核验
    } catch (e) {
      anyExists = true;
    }
  }
  if (!pdfCount) return { status: "no_pdf", pdfCount };
  return { status: anyExists ? "ok" : "missing_file", pdfCount };
}

function selectLink(item: Zotero.Item): string {
  const attIds = item.getAttachments ? item.getAttachments() : [];
  for (const attId of attIds) {
    const att = Zotero.Items.get(attId);
    if (att && att.isPDFAttachment && att.isPDFAttachment())
      return `zotero://open-pdf/library/items/${att.key}`;
  }
  return `zotero://select/library/items/${item.key}`;
}

/** 集合完整路径（父链拼接，如 "多智能体/医疗"） */
function collectionPath(col: Zotero.Collection): string {
  const parts: string[] = [String(col.name)];
  let pid = col.parentID;
  let guard = 0;
  while (pid && guard++ < 20) {
    const parent = Zotero.Collections.get(pid);
    if (!parent) break;
    parts.unshift(String(parent.name));
    pid = parent.parentID;
  }
  return parts.join("/");
}

/** 按层级路径或名称找集合；路径精确匹配优先，其次尾段同名（全部返回，由调用方处理歧义） */
function findCollections(
  libraryID: number,
  selector: string,
): Zotero.Collection[] {
  const all = Zotero.Collections.getByLibrary(libraryID) as any[];
  const norm = selector.replace(/^\/+|\/+$/g, "").trim();
  const exact = all.filter(
    (c) => collectionPath(c as Zotero.Collection) === norm,
  );
  if (exact.length) return exact;
  return all.filter((c) => String(c.name) === norm);
}

/** 递归收集集合（含子集合）的条目 id，跨集合去重 */
function collectCollectionItemIds(
  col: Zotero.Collection,
  seen: Set<number>,
): void {
  for (const it of (col.getChildItems() || []) as unknown as Zotero.Item[]) {
    const id = (it as { id?: number }).id;
    if (typeof id === "number" && !seen.has(id)) seen.add(id);
  }
  for (const child of col.getChildCollections() || []) {
    collectCollectionItemIds(child as Zotero.Collection, seen);
  }
}

async function searchBySelector(
  libraryID: number,
  selector: string,
): Promise<Zotero.Item[]> {
  const trimmed = selector.trim();
  // 1) zotero:// 链接
  const linkKey = keyFromZoteroLink(trimmed);
  if (linkKey) {
    const it = Zotero.Items.getByLibraryAndKey(libraryID, linkKey);
    return it ? [it] : [];
  }
  // 2) 8 位条目 key
  if (/^[A-Za-z0-9]{8}$/.test(trimmed)) {
    const it = Zotero.Items.getByLibraryAndKey(
      libraryID,
      trimmed.toUpperCase(),
    );
    if (it) return [it];
  }
  // 3) DOI（归一化前缀后精确匹配）
  const doi = trimmed
    .replace(/^https?:\/\/(dx\.)?doi\.org\//i, "")
    .replace(/^doi:\s*/i, "");
  if (/^10\.\d{4,}\//.test(doi)) {
    const s = new Zotero.Search();
    (s as { libraryID: number }).libraryID = libraryID;
    s.addCondition("DOI", "is", doi);
    const ids = await s.search();
    const items = Zotero.Items.get(ids) as Zotero.Item[];
    if (items.length) return items;
  }
  // 4) 题名包含
  const s = new Zotero.Search();
  (s as { libraryID: number }).libraryID = libraryID;
  s.addCondition("title", "contains", trimmed);
  const ids = await s.search();
  return Zotero.Items.get(ids) as Zotero.Item[];
}

function isPaperCandidate(item: Zotero.Item): boolean {
  if (!item || !item.isRegularItem || !item.isRegularItem()) return false;
  if (PAPER_ITEM_TYPES.has(itemTypeKey(item))) return true;
  const attIds = item.getAttachments ? item.getAttachments() : [];
  return attIds.some((attId) => {
    const att = Zotero.Items.get(attId);
    return Boolean(att && att.isPDFAttachment && att.isPDFAttachment());
  });
}

export const TOOL_DEFS: ToolDef[] = [statusTool, pollTool, syncTool, pullTool];

/** 统一执行入口：MCP tools/call 与 agent 工具共用。 */
export async function executeTool(
  name: string,
  args: Record<string, unknown>,
): Promise<{ content: [{ type: "text"; text: string }]; isError?: boolean }> {
  const def = TOOL_DEFS.find((t) => t.spec.name === name);
  if (!def) throw new Error(`Unknown tool: ${name}`);
  const validated = def.validate(args);
  if (!validated.ok) {
    return {
      content: [
        { type: "text", text: `Invalid arguments: ${validated.error}` },
      ],
      isError: true,
    };
  }
  try {
    const result = await def.execute(validated.value);
    return {
      content: [{ type: "text", text: JSON.stringify(result ?? null) }],
    };
  } catch (e: any) {
    return {
      content: [
        {
          type: "text",
          text: `Tool failed: ${e?.message || String(e)}`,
        },
      ],
      isError: true,
    };
  }
}

// ── llm-for-zotero 注册 ────────────────────────────────────────────────────────

/**
 * 注册成功与否以对方 `listTools()` 是否真的包含工具名为准。
 *
 * 3.9.22 实测：`Zotero.LLMForZotero` 对象在启动早期就存在，但 agent 子系统
 * 尚未初始化时 `registerTool` 会抛 "Agent subsystem is not initialized"。
 * 旧实现只要对象存在就停止重试，且重试上限 60s，导致本插件六个工具
 * 在真机上完全缺席（AI 深化的数据桥因此失效）。另外对方插件重载会清空
 * 注册表，必须周期性对账补注册。
 */
const REGISTERED_NAMES = new Set<string>();
/** 连续注册失败次数；达到上限后不再重试该工具（避免死循环打日志）。 */
const REGISTER_FAILURES = new Map<string, number>();
const MAX_REGISTER_FAILURES = 6;

/** 启动阶段的重试节奏：前 60s 每 2s，之后每 15s，10 分钟后每 5min 看一眼。 */
const RETRY_FAST_MS = 2000;
const RETRY_FAST_TRIES = 30;
const RETRY_SLOW_MS = 15000;
const RETRY_SLOW_TRIES = 40;
const RETRY_IDLE_MS = 300000;
/** 全部注册完成后，定期确认对方注册表仍包含本插件工具（对方可能重载）。 */
const RECONCILE_MS = 60000;

let retryTimer: ReturnType<typeof setTimeout> | null = null;
let reconcileTimer: ReturnType<typeof setInterval> | null = null;
let retryAttempts = 0;
let disposed = false;

function getAgentApi(): any | null {
  const inst = (Zotero as any).LLMForZotero;
  const api = inst?.api?.agent;
  return api && typeof api.registerTool === "function" ? api : null;
}

function expectedToolNames(): string[] {
  return TOOL_DEFS.map((def) => def.spec.name).filter(
    (name) => (REGISTER_FAILURES.get(name) || 0) < MAX_REGISTER_FAILURES,
  );
}

function registerDefs(api: any, names: readonly string[]): number {
  let registered = 0;
  for (const def of TOOL_DEFS) {
    const name = def.spec.name;
    if (!names.includes(name)) continue;
    try {
      api.registerTool({
        spec: def.spec,
        validate: def.validate,
        shouldRequireConfirmation: def.needsConfirmation
          ? () => true
          : undefined,
        execute: async (input: any) => def.execute(input),
      });
      REGISTERED_NAMES.add(name);
      REGISTER_FAILURES.delete(name);
      registered++;
    } catch (e: any) {
      const failures = (REGISTER_FAILURES.get(name) || 0) + 1;
      REGISTER_FAILURES.set(name, failures);
      ztoolkit.log(
        "Agent tool registration failed",
        name,
        `${failures}/${MAX_REGISTER_FAILURES}`,
        e?.message || String(e),
      );
    }
  }
  if (registered) ztoolkit.log("Agent tools registered", registered);
  return registered;
}

/** 读对方工具表；读不到时返回 null，调用方按"全部缺失"处理并尝试注册。 */
async function listMissing(
  api: any,
  names: readonly string[],
): Promise<string[]> {
  try {
    const listed = await api.listTools();
    return missingToolNames(listed, names);
  } catch (e) {
    ztoolkit.log("Agent tool listTools failed, will try registering", e);
    return [...names];
  }
}

function clearRetry(): void {
  if (retryTimer) {
    clearTimeout(retryTimer);
    retryTimer = null;
  }
}

function scheduleRetry(delay: number): void {
  if (disposed) return;
  clearRetry();
  retryTimer = setTimeout(() => {
    retryTimer = null;
    void tick();
  }, delay);
}

async function tick(): Promise<void> {
  if (disposed) return;
  const api = getAgentApi();
  const names = expectedToolNames();
  if (api && names.length) {
    const missing = await listMissing(api, names);
    if (!missing.length) {
      startReconcile();
      return;
    }
    registerDefs(api, missing);
    const after = await listMissing(api, names);
    if (!after.length) {
      startReconcile();
      return;
    }
  }
  retryAttempts++;
  scheduleRetry(
    retryAttempts <= RETRY_FAST_TRIES
      ? RETRY_FAST_MS
      : retryAttempts <= RETRY_FAST_TRIES + RETRY_SLOW_TRIES
        ? RETRY_SLOW_MS
        : RETRY_IDLE_MS,
  );
}

function startReconcile(): void {
  clearRetry();
  if (disposed || reconcileTimer) return;
  reconcileTimer = setInterval(() => {
    void (async () => {
      const api = getAgentApi();
      if (!api) return;
      const names = expectedToolNames();
      if (!names.length) return;
      const missing = await listMissing(api, names);
      if (missing.length) {
        registerDefs(api, missing);
        const after = await listMissing(api, names);
        // 对方重载后注册表被清空：补注册仍失败则回到重试节奏
        if (after.length) {
          stopReconcile();
          retryAttempts = RETRY_FAST_TRIES;
          scheduleRetry(RETRY_SLOW_MS);
        }
      }
    })();
  }, RECONCILE_MS);
}

function stopReconcile(): void {
  if (reconcileTimer) {
    clearInterval(reconcileTimer);
    reconcileTimer = null;
  }
}

/** 等待 llm-for-zotero 就绪后注册（对方可能晚于本插件启动）。 */
export function registerAgentTools(): void {
  if (disposed) disposed = false;
  if (retryTimer || reconcileTimer) return;
  void tick();
}

export function unregisterAgentTools(): void {
  disposed = true;
  clearRetry();
  stopReconcile();
  const api = getAgentApi();
  if (api && typeof api.unregisterTool === "function") {
    for (const name of REGISTERED_NAMES) {
      try {
        api.unregisterTool(name);
      } catch (e) {
        ztoolkit.log("Agent tool unregister failed", name, e);
      }
    }
  }
  REGISTERED_NAMES.clear();
  REGISTER_FAILURES.clear();
  retryAttempts = 0;
}
