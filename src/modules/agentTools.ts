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
import { getAllMappings, parseMappingKey } from "./syncMapping";
import { pollOnce } from "./changePoller";
import { pullFromWps } from "./ui";
import { getPref } from "../utils/prefs";
import { missingToolNames } from "../utils/toolRegistry";
import { runAnalysis } from "./analysis/runner";
import { requireHostSkill, skillVersionBinding } from "./analysis/hostSkills";
import {
  approveAnalysisWrite,
  bodyKindLabel,
  renderCitations,
  snapshotAnalysisTarget,
  writeAnalysisNote,
} from "./analysis/notes";
import {
  assertCommit,
  consumePreview,
  PREVIEW_TTL_MS,
  releasePreview,
  savePreview,
} from "./analysis/previewStore";
import { loadAnalysisPrompts } from "./analysis/prompts";
import { syncItemWithLock } from "./syncEngine";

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
  createResultReviewAction?: (
    input: unknown,
    result: unknown,
    context?: unknown,
  ) => unknown;
  resolveResultReview?: (
    input: unknown,
    result: unknown,
    resolution: any,
    context?: unknown,
  ) => unknown;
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
    // 接受 `libraryID:itemKey`（群组库）或裸 itemKey（按用户库解析）
    const { libraryID, itemKey } = parseMappingKey(String(key || "").trim());
    const item = Zotero.Items.getByLibraryAndKey(libraryID, itemKey);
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
      "立即检查所有已同步的 WPS / Craft 笔记是否在远端被修改过（对比 update_time / lastModifiedAt 基准），返回改动清单。只读检测：不修改映射、不写入任何一端、不弹窗。",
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
    const changed = await pollOnce({ interactive: false });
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

const analyzeTool: ToolDef = {
  spec: {
    name: "wps_analyze_item",
    description:
      "Generate an analysis preview for one Zotero item without writing. A separate user review is required before commit.",
    inputSchema: {
      type: "object",
      additionalProperties: false,
      required: ["libraryID", "itemIds"],
      properties: {
        libraryID: { type: "number" },
        itemIds: {
          type: "array",
          items: { type: "number" },
          minItems: 1,
          maxItems: 1,
        },
        promptId: { type: "string" },
        skillId: { type: "string" },
        previewOnly: { type: "boolean" },
      },
    },
    executionClass: "read",
    workCategory: "generation",
  },
  validate: (args) => {
    const input = (args || {}) as Record<string, unknown>;
    const ids = input.itemIds;
    if (
      !Number.isSafeInteger(input.libraryID) ||
      !Array.isArray(ids) ||
      ids.length !== 1 ||
      !Number.isSafeInteger(ids[0]) ||
      (input.promptId != null && typeof input.promptId !== "string") ||
      (input.skillId != null && typeof input.skillId !== "string")
    ) {
      return fail("libraryID and one valid itemId are required");
    }
    return ok({
      libraryID: input.libraryID,
      itemIds: ids,
      promptId: String(input.promptId || ""),
      ...(typeof input.skillId === "string" && input.skillId.trim()
        ? { skillId: input.skillId.trim() }
        : {}),
    });
  },
  execute: async (input: {
    libraryID: number;
    itemIds: number[];
    promptId: string;
    skillId?: string;
  }) => {
    const item = Zotero.Items.get(input.itemIds[0]);
    if (
      !item ||
      item.deleted ||
      item.libraryID !== input.libraryID ||
      !item.isRegularItem()
    )
      throw new Error("E010 Zotero item not found or library mismatch");
    const prompts = loadAnalysisPrompts();
    const prompt = input.promptId
      ? prompts.find((entry) => entry.id === input.promptId)
      : input.skillId
        ? prompts.find((entry) => entry.mode === "agent" && entry.isDefault) ||
          prompts.find((entry) => entry.mode === "agent")
        : prompts.find((entry) => entry.isDefault) || prompts[0];
    if (!prompt) throw new Error("E011 No analysis prompt is configured");
    if (input.skillId && prompt.mode !== "agent")
      throw new Error("E013 技能需要 Agent 分析指令");
    const skill = input.skillId
      ? await requireHostSkill(input.skillId)
      : undefined;
    const binding = skill ? skillVersionBinding(skill) : undefined;
    const outcome = await runAnalysis(
      item,
      prompt,
      skill ? { skillId: skill.id } : {},
    );
    if (skill) await requireHostSkill(skill.id, binding);
    if (!outcome.ok) throw new Error(outcome.error || "E012 Analysis failed");
    const preview = await savePreview({
      libraryID: item.libraryID,
      itemIds: [item.id],
      markdown: outcome.markdown,
      quotes: outcome.quotes || [],
      usage: outcome.usage,
      sources: outcome.sources,
      ...(skill ? { skillId: skill.id, skillVersion: binding } : {}),
    });
    return {
      previewId: preview.id,
      itemId: item.id,
      title: String(item.getField("title") || ""),
      promptName: prompt.name,
      evidenceCount: outcome.quotes?.length || 0,
      characterCount: outcome.markdown.length,
      bodyKind: bodyKindLabel(outcome.body.kind),
      elapsedMs: outcome.elapsedMs,
    };
  },
  createResultReviewAction: (_input, result: any) =>
    result?.previewId
      ? {
          toolName: "wps_analyze_item",
          title: "分析笔记预览",
          mode: "review",
          confirmLabel: "批准预览",
          cancelLabel: "取消",
          description: `目标 ${String(result.title || "未命名文献")} · 证据 ${Number(result.evidenceCount) || 0} 条 · 预览 ${result.previewId}`,
          fields: [],
        }
      : null,
  resolveResultReview: (_input, result: any, resolution: any) => {
    if (resolution?.approved) {
      return {
        kind: "deliver",
        toolMessageContent: {
          previewId: result.previewId,
          approvedByUser: true,
        },
      };
    }
    consumePreview(String(result?.previewId || ""));
    return { kind: "stop", finalText: "用户取消了本次分析预览。" };
  },
};

async function confirmAnalysisCommit(
  item: Zotero.Item,
  rendered: string,
): Promise<"save" | "sync" | null> {
  const data = {};
  const dialog = new (ztoolkit as any).Dialog(1, 1)
    .addCell(0, 0, {
      tag: "div",
      namespace: "html",
      children: [
        {
          tag: "p",
          namespace: "html",
          properties: { textContent: String(item.getField("title") || "") },
        },
        {
          tag: "pre",
          namespace: "html",
          styles: {
            whiteSpace: "pre-wrap",
            overflowWrap: "anywhere",
            overflow: "auto",
            maxHeight: "min(380px, 65vh)",
            backgroundColor: "Canvas",
            color: "CanvasText",
            border: "1px solid GrayText",
            padding: "0.75em",
          },
          properties: { textContent: rendered, tabIndex: 0 },
        },
      ],
    })
    .addButton("仅保存子笔记", "save")
    .addButton("保存并同步", "sync")
    .addButton("取消", "cancel")
    .setDialogData(data);
  dialog.open("确认保存分析笔记", {
    width: 690,
    height: 530,
    centerscreen: true,
    resizable: true,
  });
  await dialog.dialogData.unloadLock.promise;
  const action = dialog.dialogData._lastButtonId;
  return action === "save" || action === "sync" ? action : null;
}

const commitAnalysisTool: ToolDef = {
  spec: {
    name: "wps_commit_analysis",
    description:
      "Commit a previously reviewed analysis preview. Requires the preview token and explicit local confirmation; tokens are one-use and expire.",
    inputSchema: {
      type: "object",
      additionalProperties: false,
      required: ["previewId", "approvedByUser"],
      properties: {
        previewId: { type: "string" },
        approvedByUser: { type: "boolean" },
      },
    },
    executionClass: "read",
    workCategory: "zotero_action",
  },
  validate: (args) => {
    const input = (args || {}) as Record<string, unknown>;
    if (typeof input.previewId !== "string" || input.approvedByUser !== true)
      return fail("E020 A reviewed preview and explicit approval are required");
    return ok({ previewId: input.previewId, approvedByUser: true });
  },
  execute: async (input: { previewId: string }) => {
    const preview = await assertCommit(input.previewId);
    try {
      if (preview.itemIds.length !== 1)
        throw new Error("E021 Only a single-item preview can be committed");
      const item = Zotero.Items.get(preview.itemIds[0]);
      if (!item || item.deleted || item.libraryID !== preview.libraryID)
        throw new Error("E022 Preview target no longer exists");
      if (preview.skillId)
        await requireHostSkill(preview.skillId, preview.skillVersion);
      const snapshot = await snapshotAnalysisTarget(item);
      const rendered = await renderCitations(
        item,
        preview.markdown,
        preview.quotes,
        true,
        preview.usage,
        preview.sources,
      );
      const action = await confirmAnalysisCommit(item, rendered);
      if (!action) {
        consumePreview(input.previewId);
        return { committed: false, cancelled: true };
      }
      const approval = approveAnalysisWrite(
        item,
        preview.markdown,
        snapshot,
        rendered,
        true,
      );
      const written = await writeAnalysisNote(item, preview.markdown, {
        approval,
        validateBeforeWrite: async () => {
          if (preview.skillId)
            await requireHostSkill(preview.skillId, preview.skillVersion);
          if (Date.now() - preview.createdAt >= PREVIEW_TTL_MS)
            throw new Error("E001 预览凭证无效或已过期");
        },
        quotes: preview.quotes,
        usage: preview.usage,
        sources: preview.sources,
        promptName: preview.skillId || "Agent 预览",
        bodyKind: "Agent 生成",
      });
      consumePreview(input.previewId);
      if (action === "save")
        return { committed: true, noteKey: written.noteKey, synced: false };
      try {
        const sync = await syncItemWithLock(item);
        return {
          committed: true,
          noteKey: written.noteKey,
          synced: Boolean(sync.success),
          syncError: sync.success ? undefined : sync.error || "Sync failed",
        };
      } catch {
        return {
          committed: true,
          noteKey: written.noteKey,
          synced: false,
          syncError: "子笔记已保存，同步失败",
        };
      }
    } catch (error) {
      releasePreview(input.previewId);
      throw error;
    }
  },
};

export const TOOL_DEFS: ToolDef[] = [
  statusTool,
  pollTool,
  syncTool,
  pullTool,
  analyzeTool,
  commitAnalysisTool,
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

/**
 * 注册成功与否以对方 `listTools()` 是否真的包含工具名为准。
 *
 * 3.9.22 实测：`Zotero.LLMForZotero` 对象在启动早期就存在，但 agent 子系统
 * 尚未初始化时 `registerTool` 会抛 "Agent subsystem is not initialized"。
 * 旧实现只要对象存在就停止重试，且重试上限 60s，导致本插件四个工具
 * 在真机上完全缺席。另外对方插件重载会清空注册表，必须周期性对账补注册。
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
// 注册代际：unregister/register 都会递增。tick / 对账在 await 之后必须核对，
// 否则关闭插件期间挂起的 listTools() 一返回，就会把工具重新注册回去。
let generation = 0;
let reconcileInFlight = false;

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
        ...(def.createResultReviewAction && def.resolveResultReview
          ? {
              createResultReviewAction: def.createResultReviewAction,
              resolveResultReview: def.resolveResultReview,
            }
          : {}),
        execute: async (input: any) => {
          if (def.needsConfirmation)
            return fail("Use the plugin UI to approve and perform this write.");
          return def.execute(input);
        },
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
  const gen = generation;
  const alive = () => !disposed && gen === generation;
  const api = getAgentApi();
  const names = expectedToolNames();
  if (api && names.length) {
    const missing = await listMissing(api, names);
    if (!alive()) return;
    if (!missing.length) {
      startReconcile();
      return;
    }
    registerDefs(api, missing);
    const after = await listMissing(api, names);
    if (!alive()) return;
    if (!after.length) {
      startReconcile();
      return;
    }
  }
  if (!alive()) return;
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
      // 一轮对账超过间隔时不重入，避免并发的 listTools/registerTool 交错
      if (reconcileInFlight) return;
      reconcileInFlight = true;
      const gen = generation;
      const alive = () => !disposed && gen === generation;
      try {
        const api = getAgentApi();
        if (!api) return;
        const names = expectedToolNames();
        if (!names.length) return;
        const missing = await listMissing(api, names);
        if (!alive()) return;
        if (missing.length) {
          registerDefs(api, missing);
          const after = await listMissing(api, names);
          if (!alive()) return;
          // 对方重载后注册表被清空：补注册仍失败则回到重试节奏
          if (after.length) {
            stopReconcile();
            retryAttempts = RETRY_FAST_TRIES;
            scheduleRetry(RETRY_SLOW_MS);
          }
        }
      } finally {
        reconcileInFlight = false;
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
  generation++;
  if (retryTimer || reconcileTimer) return;
  void tick();
}

export function unregisterAgentTools(): void {
  disposed = true;
  generation++;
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
