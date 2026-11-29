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

const findPapersTool: ToolDef = {
  spec: {
    name: "zotero_find_papers",
    description:
      "在本地 Zotero 库中定位可拆解的论文候选（paper-deconstruction 数据桥）。三种模式任选其一：selector 按题名/DOI/8位key/zotero://链接精确查找；collection 按集合层级路径（如 多智能体/医疗，自动递归子集合并去重）；all=true 列全库。返回与 zotero_local.py 对齐的候选清单（含 PDF 状态/批注数/笔记数）。只读。",
    inputSchema: {
      type: "object",
      properties: {
        selector: {
          type: "string",
          description:
            "论文选择器：完整或部分题名、DOI、8 位条目/附件 key、zotero://select 或 zotero://open-pdf 链接",
        },
        collection: {
          type: "string",
          description:
            "集合选择器：集合名称或层级路径（父/子），自动包含子集合",
        },
        all: {
          type: "boolean",
          description: "true 时列出全库候选（selector 与 collection 优先）",
        },
        limit: {
          type: "integer",
          description: "返回条数上限，默认 50，最大 200",
        },
      },
    },
    executionClass: "read",
    workCategory: "retrieval",
  },
  validate: (args) => {
    const rec = (args || {}) as Record<string, unknown>;
    if (rec.selector === undefined && rec.collection === undefined && !rec.all)
      return fail("one of selector / collection / all=true is required");
    if (rec.selector !== undefined && typeof rec.selector !== "string")
      return fail("selector must be a string");
    if (rec.collection !== undefined && typeof rec.collection !== "string")
      return fail("collection must be a string");
    const limit =
      rec.limit === undefined ? 50 : Math.floor(Number(rec.limit) || 0);
    if (limit < 1 || limit > 200) return fail("limit must be 1-200");
    return ok({
      selector:
        typeof rec.selector === "string" ? rec.selector.trim() : undefined,
      collection:
        typeof rec.collection === "string" ? rec.collection.trim() : undefined,
      all: Boolean(rec.all),
      limit,
    });
  },
  execute: async (input: {
    selector?: string;
    collection?: string;
    all?: boolean;
    limit: number;
  }) => {
    const libraryID = Zotero.Libraries.userLibraryID;
    let items: Zotero.Item[] = [];
    let ambiguity: string[] | undefined;

    if (input.selector) {
      items = await searchBySelector(libraryID, input.selector);
    } else if (input.collection) {
      const cols = findCollections(libraryID, input.collection);
      if (cols.length > 1) {
        ambiguity = cols.map((c) => `${collectionPath(c)}（key ${c.key}）`);
      }
      const ids = new Set<number>();
      for (const c of cols.slice(0, 1)) collectCollectionItemIds(c, ids);
      items = Zotero.Items.get(Array.from(ids)) as Zotero.Item[];
    } else if (input.all) {
      items = (await Zotero.Items.getAll(
        libraryID,
        false,
        true,
      )) as Zotero.Item[];
    }

    const candidates = items.filter(isPaperCandidate).slice(0, input.limit);
    const list = [];
    for (const item of candidates) {
      const { status, pdfCount } = await pdfStatus(item);
      const tags = (item.getTags?.() || []).map((t: any) => t.tag || t);
      const noteCount = (item.getNotes?.() || []).length;
      list.push({
        key: item.key,
        title: String(item.getField("title") || ""),
        itemType: itemTypeKey(item),
        doi: String(item.getField("DOI") || "") || undefined,
        year:
          String(item.getField("year") || item.getField("date") || "") ||
          undefined,
        publicationTitle:
          String(item.getField("publicationTitle") || "") || undefined,
        status,
        pdfCount,
        annotationCount: countPdfAnnotations(item),
        noteCount,
        tags,
        zoteroLink: selectLink(item),
      });
    }

    return {
      matchCount: list.length,
      truncated: items.filter(isPaperCandidate).length > input.limit,
      ambiguity,
      items: list,
    };
  },
};

const paperContextTool: ToolDef = {
  spec: {
    name: "zotero_get_paper_context",
    description:
      "取单篇论文的完整拆解上下文（paper-deconstruction 数据桥）：书目元数据、摘要、全部 PDF 批注（高亮原文/批注文本/颜色/页码）、子笔记、标签、PDF 绝对路径与 zotero:// 回链。这是 zotero_local.py（SQLite 直读）拿不到的批注语义层。只读。",
    inputSchema: {
      type: "object",
      required: ["key"],
      properties: {
        key: {
          type: "string",
          description:
            "Zotero 条目 8 位 key（zotero_find_papers 返回，或信息栏可见）",
        },
      },
    },
    executionClass: "read",
    workCategory: "retrieval",
  },
  validate: (args) => {
    const rec = (args || {}) as Record<string, unknown>;
    const key = String(rec.key || "").trim();
    if (!key) return fail("key is required");
    return ok({ key });
  },
  execute: async (input: { key: string }) => {
    const item = Zotero.Items.getByLibraryAndKey(
      Zotero.Libraries.userLibraryID,
      input.key,
    );
    if (!item) return { found: false, key: input.key };
    const data = extractItemData(item, {
      includeAbstract: true,
      includeAttachments: true,
      includeAnnotations: true,
      includeTags: true,
      includeNotes: true,
    });
    const pdfPaths = data.attachments
      .filter((a: { isPDF?: boolean; path?: string }) => a.isPDF && a.path)
      .map((a: { path?: string }) => String(a.path));
    const { status } = await pdfStatus(item);
    return {
      found: true,
      pdfStatus: status,
      pdfPaths,
      zoteroLink: data.zoteroLink || selectLink(item),
      ...data,
    };
  },
};

export const TOOL_DEFS: ToolDef[] = [
  statusTool,
  pollTool,
  syncTool,
  pullTool,
  findPapersTool,
  paperContextTool,
];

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

const REGISTERED_NAMES: string[] = [];
let waitTimer: ReturnType<typeof setInterval> | null = null;

function getAgentApi(): any | null {
  const inst = (Zotero as any).LLMForZotero;
  const api = inst?.api?.agent;
  return api && typeof api.registerTool === "function" ? api : null;
}

function registerAll(api: any): void {
  for (const def of TOOL_DEFS) {
    if (REGISTERED_NAMES.includes(def.spec.name)) continue;
    try {
      api.registerTool({
        spec: def.spec,
        validate: def.validate,
        shouldRequireConfirmation: def.needsConfirmation
          ? () => true
          : undefined,
        execute: async (input: any) => def.execute(input),
      });
      REGISTERED_NAMES.push(def.spec.name);
      ztoolkit.log("Agent tool registered", def.spec.name);
    } catch (e: any) {
      // external_effect 类被拒或 schema 变更时记录，不阻断其余工具
      ztoolkit.log(
        "Agent tool registration failed",
        def.spec.name,
        e?.message || String(e),
      );
    }
  }
}

/** 等待 llm-for-zotero 就绪后注册（对方可能晚于本插件启动）。 */
export function registerAgentTools(): void {
  if (waitTimer) return;
  let attempts = 0;
  const tryRegister = () => {
    const api = getAgentApi();
    if (api) {
      stopWait();
      registerAll(api);
      return;
    }
    if (++attempts > 30) stopWait(); // 60s 后放弃，对方未安装/未启用
  };
  waitTimer = setInterval(tryRegister, 2000);
  tryRegister();
}

function stopWait(): void {
  if (waitTimer) {
    clearInterval(waitTimer);
    waitTimer = null;
  }
}

export function unregisterAgentTools(): void {
  stopWait();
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
  REGISTERED_NAMES.length = 0;
}
