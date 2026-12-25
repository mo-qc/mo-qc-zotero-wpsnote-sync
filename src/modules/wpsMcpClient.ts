import { computeContentHash } from "../utils/contentHash";
/**
 * WPS 笔记 MCP HTTP 客户端。
 * 通过 JSON-RPC 2.0 与 https://ainote.kdocs.cn/mcp-svc/mcp 通信。
 */

export interface McpToolResult {
  // WPS 笔记 MCP 的工具直接返回业务 JSON，不统一包装 ok/code
  [key: string]: unknown;
}

export interface McpJsonRpcEvent {
  id?: number;
  result?: unknown;
  error?: { code: number | string; message: string };
}

export interface McpEnvelope<T = unknown> {
  ok?: boolean;
  code?: number | string;
  message?: string;
  data?: T;
}

/**
 * 结构化 MCP 错误，包含可机器识别的错误码与是否可重试标记。
 */
export class McpError extends Error {
  public code: number | string;
  public isRetryable: boolean;
  /** 服务端 Retry-After 换算出的等待毫秒数（优先于本地退避） */
  public retryAfterMs?: number;

  constructor(options: {
    code: number | string;
    message: string;
    isRetryable?: boolean;
    retryAfterMs?: number;
  }) {
    super(options.message);
    this.name = "McpError";
    this.code = options.code;
    this.isRetryable = options.isRetryable ?? false;
    this.retryAfterMs = options.retryAfterMs;
  }
}

/** Retry-After 支持秒数与 HTTP 日期；无法解析时返回 undefined 走本地退避 */
export function parseRetryAfterMs(
  header: string | null | undefined,
): number | undefined {
  const raw = String(header || "").trim();
  if (!raw) return undefined;
  if (/^\d+$/.test(raw)) return Math.min(Number(raw) * 1000, 60_000);
  const at = Date.parse(raw);
  if (Number.isFinite(at)) {
    return Math.max(0, Math.min(at - Date.now(), 60_000));
  }
  return undefined;
}

/** 工具信封里可重试的服务端/限流错误码（HTTP 层错误由 post 自行处理） */
const ENVELOPE_RETRYABLE_CODES = new Set([429, 500, 502, 503, 504]);

export interface NoteBlock {
  id: string;
  type?: string;
  content?: string;
  children?: NoteBlock[];
}

export interface NoteOutline {
  blocks?: NoteBlock[];
}

/** list_notes / get_note_info 返回的笔记摘要 */
export interface NoteSummary {
  note_id?: string;
  title?: string;
  /** WPS 端修改时间（数字时间戳） */
  update_time?: number;
  create_time?: number;
  delete_time?: number;
  trash_status?: number;
  linkUrl?: string;
  link_id?: string;
  tags?: string[];
  starred?: boolean;
}

export type McpInterfaceType = "cloud" | "local";

export interface McpClientOptions {
  interfaceType?: McpInterfaceType;
  endpoint: string;
  apiKey: string;
  timeout?: number;
  retries?: number;
}

function parseRpcEvent(text: string, id: number): McpJsonRpcEvent | undefined {
  try {
    const value = JSON.parse(text) as McpJsonRpcEvent | null;
    if (value?.id === id && ("result" in value || "error" in value))
      return value;
  } catch {
    // A heartbeat or unrelated SSE event is not the response for this request.
  }
}

async function readRpcResponse(response: Response, id: number) {
  if (!response.headers.get("Content-Type")?.includes("text/event-stream"))
    return parseRpcEvent(await response.text(), id);
  const reader = response.body?.getReader() as unknown as
    | ReadableStreamDefaultReader<Uint8Array>
    | undefined;
  if (!reader) return undefined;
  const decoder = new TextDecoder("utf-8");
  let buffer = "";
  const event = (frame: string) =>
    parseRpcEvent(
      frame
        .split(/\r?\n|\r/)
        .filter((line) => line.startsWith("data:"))
        .map((line) => line.slice(5).trimStart())
        .join("\n"),
      id,
    );
  try {
    for (;;) {
      const { done, value } = await reader.read();
      buffer += decoder.decode(value, { stream: !done });
      let separator: RegExpExecArray | null;
      while ((separator = /\r?\n\r?\n|\r\r/.exec(buffer))) {
        const reply = event(buffer.slice(0, separator.index));
        if (reply) return reply;
        buffer = buffer.slice(separator.index + separator[0].length);
      }
      if (done) return event(buffer);
    }
  } finally {
    void reader.cancel().catch(() => {});
  }
}

export interface WpsRegionProgress {
  markerId: string;
  before: string;
  inserted?: string;
  oldIds: string[];
  newIds?: string[];
  complete?: string;
}

export class WpsMcpClient {
  private endpoint: string;
  private apiKey: string;
  private interfaceType: McpInterfaceType;
  private timeout: number;
  private requestId = 0;
  private initialized = false;
  private initializingPromise: Promise<void> | null = null;
  private tools: string[] = [];
  private retries: number;
  private sessionId?: string;
  private protocolVersion?: string;

  constructor(options: McpClientOptions) {
    this.endpoint = options.endpoint;
    this.apiKey = options.apiKey;
    this.interfaceType = options.interfaceType || "cloud";
    this.timeout = options.timeout || 60000;
    this.retries = options.retries ?? 2;
  }

  usesSameConnection(other: WpsMcpClient): boolean {
    return (
      this.endpoint === other.endpoint &&
      this.interfaceType === other.interfaceType &&
      this.apiKey === other.apiKey
    );
  }

  private buildHeaders(): Record<string, string> {
    const headers: Record<string, string> = {
      "Content-Type": "application/json",
      Accept: "application/json, text/event-stream",
    };
    if (this.interfaceType === "local") {
      headers.Authorization = "Bearer " + this.apiKey;
      headers.API_KEY = this.apiKey;
    } else {
      headers["X-API-Key"] = this.apiKey;
    }
    if (this.sessionId) headers["Mcp-Session-Id"] = this.sessionId;
    if (this.protocolVersion)
      headers["MCP-Protocol-Version"] = this.protocolVersion;
    return headers;
  }

  private safeMessage(message: unknown): string {
    let text = typeof message === "string" ? message : "";
    for (const secret of [this.apiKey, this.sessionId])
      if (secret) text = text.split(secret).join("[redacted]");
    return text.slice(0, 200);
  }

  private nextId(): number {
    return ++this.requestId;
  }

  private async doRequest(
    method: string,
    params?: Record<string, unknown>,
    id?: number | null,
  ): Promise<unknown> {
    const endpoint = new URL(this.endpoint);
    const local = ["localhost", "127.0.0.1", "[::1]"].includes(
      endpoint.hostname,
    );
    if (
      endpoint.protocol !== "https:" &&
      !(local && endpoint.protocol === "http:")
    )
      throw new McpError({
        code: "UNSAFE_ENDPOINT",
        message: "WPS MCP requires HTTPS or a local loopback address",
      });
    const Controller =
      globalThis.AbortController ??
      (
        Zotero.getMainWindow() as unknown as {
          AbortController: typeof AbortController;
        }
      ).AbortController;
    const controller = new Controller();
    const timer = setTimeout(() => controller.abort(), this.timeout);
    try {
      const response = await fetch(endpoint.href, {
        method: "POST",
        redirect: "error",
        headers: this.buildHeaders(),
        signal: controller.signal,
        body: JSON.stringify({
          jsonrpc: "2.0",
          method,
          params,
          ...(id != null ? { id } : {}),
        }),
      });
      if (!response.ok) {
        void response.body?.cancel().catch(() => {});
        const code =
          response.status === 404 && this.sessionId
            ? "SESSION_EXPIRED"
            : response.status;
        throw new McpError({
          code,
          message: "WPS MCP HTTP " + response.status,
          isRetryable: response.status >= 500 || response.status === 429,
          retryAfterMs: parseRetryAfterMs(response.headers.get("Retry-After")),
        });
      }
      this.sessionId = response.headers.get("Mcp-Session-Id") || this.sessionId;
      if (id == null) {
        void response.body?.cancel().catch(() => {});
        return;
      }
      const event = await readRpcResponse(response, id);
      if (!event)
        throw new McpError({
          code: "EMPTY_RESPONSE",
          message: "WPS MCP returned no response for this request",
          isRetryable: true,
        });
      if (event.error) {
        const code = event.error.code;
        throw new McpError({
          code,
          message:
            "WPS MCP " + code + ": " + this.safeMessage(event.error.message),
        });
      }
      return event.result;
    } catch (error) {
      if (error instanceof McpError) throw error;
      throw new McpError({
        code: controller.signal.aborted ? "TIMEOUT" : "NETWORK",
        message: controller.signal.aborted
          ? "WPS MCP request timed out"
          : "WPS MCP connection failed",
        isRetryable: true,
      });
    } finally {
      clearTimeout(timer);
    }
  }

  private async post(
    method: string,
    params?: Record<string, unknown>,
    id?: number | null,
    idempotent = true,
  ): Promise<unknown> {
    const maxRetries = this.retries;
    let lastError: Error | undefined;

    for (let attempt = 0; attempt <= maxRetries; attempt++) {
      try {
        return await this.doRequest(method, params, id);
      } catch (err: any) {
        lastError = err;
        const isNetworkError =
          !err?.message?.includes("MCP error") &&
          !err?.message?.includes("MCP tool error");
        // 非幂等工具（create/edit 等写操作）只在 429 时重试——429 表示请求
        // 被限流拒绝、未执行；5xx/网络错误可能已执行，重试会重复写入
        const retryable =
          err instanceof McpError
            ? idempotent
              ? err.isRetryable
              : err.code === 429
            : idempotent && isNetworkError;
        if (!retryable || attempt === maxRetries) {
          throw err;
        }
        const delay =
          err instanceof McpError && err.retryAfterMs !== undefined
            ? err.retryAfterMs
            : Math.min(1000 * 2 ** attempt, 5000) +
              Math.floor(Math.random() * 500);
        ztoolkit.log(
          `MCP request failed, retrying in ${delay}ms`,
          method,
          err?.message || String(err),
        );
        await new Promise((resolve) => setTimeout(resolve, delay));
      }
    }

    throw lastError;
  }

  async initialize(): Promise<void> {
    if (this.initialized) return;
    if (this.initializingPromise) return this.initializingPromise;

    this.initializingPromise = (async () => {
      try {
        const info = (await this.post(
          "initialize",
          {
            protocolVersion: "2025-03-26",
            capabilities: {},
            clientInfo: {
              name: "zotero-wpsnote-sync",
              version: addon.data.config.version || "0.1.0",
            },
          },
          this.nextId(),
        )) as { protocolVersion?: string };
        if (!/^\d{4}-\d{2}-\d{2}$/.test(info?.protocolVersion || ""))
          throw new McpError({
            code: "BAD_PROTOCOL",
            message: "WPS MCP did not negotiate a protocol version",
          });
        this.protocolVersion = info.protocolVersion;
        await this.doRequest("notifications/initialized");
        const names = new Set<string>();
        const seen = new Set<string>();
        let cursor: string | undefined;
        do {
          const result = (await this.post(
            "tools/list",
            cursor ? { cursor } : undefined,
            this.nextId(),
          )) as {
            tools?: { name?: string }[];
            nextCursor?: string;
          };
          if (!Array.isArray(result?.tools))
            throw new McpError({
              code: "BAD_TOOL_LIST",
              message: "WPS MCP did not return a valid tool list",
            });
          for (const { name } of result.tools)
            if (typeof name === "string") names.add(name);
          cursor = result.nextCursor;
          if (cursor && (seen.has(cursor) || seen.size >= 50))
            throw new McpError({
              code: "BAD_TOOL_LIST",
              message: "WPS MCP tool list did not advance",
            });
          if (cursor) seen.add(cursor);
        } while (cursor);
        this.tools = [...names];
        this.initialized = true;
      } catch (error) {
        this.sessionId = undefined;
        this.protocolVersion = undefined;
        throw error;
      } finally {
        this.initializingPromise = null;
      }
    })();

    return this.initializingPromise;
  }

  hasTool(name: string): boolean {
    return this.tools.includes(name);
  }

  /**
   * 重置初始化状态，用于 session 过期或接口配置变更后重新握手。
   */
  reset(): void {
    this.initialized = false;
    this.initializingPromise = null;
    this.sessionId = undefined;
    this.protocolVersion = undefined;
    this.tools = [];
  }

  private isSessionOrInitError(err: unknown): boolean {
    return (
      err instanceof McpError &&
      [
        "SESSION_EXPIRED",
        "INVALID_SESSION",
        "NOT_INITIALIZED",
        "SESSION_NOT_FOUND",
      ].includes(String(err.code))
    );
  }

  private parseToolResult(result: unknown): McpToolResult {
    const envelope =
      result && typeof result === "object"
        ? (result as {
            isError?: boolean;
            structuredContent?: unknown;
            content?: { type?: string; text?: string }[];
          })
        : undefined;
    const content = Array.isArray(envelope?.content)
      ? envelope.content
      : undefined;
    const text = content?.find((part) => part.type === "text")?.text;
    let parsed = envelope?.structuredContent ?? result;
    if (envelope?.structuredContent === undefined && typeof text === "string") {
      try {
        parsed = JSON.parse(text);
      } catch {
        parsed = { text };
      }
    }
    const business =
      parsed && typeof parsed === "object"
        ? (parsed as McpEnvelope)
        : undefined;
    if (envelope?.isError || business?.ok === false) {
      const code = business?.code ?? "TOOL_ERROR";
      throw new McpError({
        code,
        message:
          "WPS MCP " +
          code +
          ": " +
          this.safeMessage(business?.message || text),
        isRetryable: ENVELOPE_RETRYABLE_CODES.has(Number(code)),
      });
    }
    if (business?.ok === true && business.data !== undefined)
      parsed = business.data;
    return {
      ...(parsed && typeof parsed === "object" ? parsed : {}),
      ...(content ? { __mcpContent: content } : {}),
    };
  }

  async callTool(
    name: string,
    args: Record<string, any>,
  ): Promise<McpToolResult> {
    await this.initialize();
    // 读类工具幂等可安全重试；其余（create/edit/delete 等写操作）按非幂等处理
    const idempotent = /^(get_|list_|search_|read_|query_)/.test(name);

    // 工具信封里的 429/5xx 发生在 HTTP 成功之后，post 的重试覆盖不到，
    // 只能在这一层补；写工具不参与，避免重复创建 / 重复插入
    const maxEnvelopeRetries = idempotent ? 2 : 0;
    for (let envelopeAttempt = 0; ; envelopeAttempt++) {
      try {
        const result = await this.post(
          "tools/call",
          { name, arguments: args },
          this.nextId(),
          idempotent,
        );
        return this.parseToolResult(result);
      } catch (err: any) {
        if (this.isSessionOrInitError(err)) {
          ztoolkit.log(
            "MCP session/init error, resetting and retrying once",
            err?.message || String(err),
          );
          this.reset();
          await this.initialize();
          const result = await this.post(
            "tools/call",
            { name, arguments: args },
            this.nextId(),
            idempotent,
          );
          return this.parseToolResult(result);
        }
        if (
          err instanceof McpError &&
          ENVELOPE_RETRYABLE_CODES.has(Number(err.code)) &&
          envelopeAttempt < maxEnvelopeRetries
        ) {
          const delay =
            Math.min(1000 * 2 ** envelopeAttempt, 5000) +
            Math.floor(Math.random() * 500);
          ztoolkit.log(
            `MCP tool error ${err.code}, retrying in ${delay}ms`,
            name,
          );
          await new Promise((resolve) => setTimeout(resolve, delay));
          continue;
        }
        throw err;
      }
    }
  }

  async createNote(
    title: string,
  ): Promise<{ noteId: string; noteUrl: string }> {
    const res = await this.callTool("create_note", { title });
    const noteId = res.note_id;
    if (!noteId) {
      throw new McpError({
        code: "CREATE_UNCONFIRMED",
        message: "WPS did not return an ID for the new note",
      });
    }
    return {
      noteId: String(noteId),
      noteUrl: String(
        res.link_url || `https://ainote.kdocs.cn/wps-notes-hub/note/${noteId}`,
      ),
    };
  }

  async getNoteOutline(noteId: string): Promise<NoteOutline> {
    const blocks: NoteBlock[] = [];
    const seen = new Set<string>();
    let offset = 0;
    for (let page = 0; page < 500; page++) {
      const result = (await this.callTool("get_note_outline", {
        note_id: noteId,
        offset,
        block_limit: 100,
      })) as NoteOutline & {
        truncated?: boolean;
        pagination?: { has_more?: boolean; next_offset?: number };
      };
      if (!Array.isArray(result.blocks)) break;
      for (const block of result.blocks) {
        if (!block.id || seen.has(block.id))
          throw new Error(
            "WPS outline contains a repeated or missing block ID",
          );
        seen.add(block.id);
        blocks.push(block);
      }
      if (!result.pagination?.has_more && !result.truncated) return { blocks };
      const next = result.pagination?.next_offset;
      if (
        !result.pagination?.has_more ||
        !Number.isSafeInteger(next) ||
        next! <= offset
      )
        break;
      offset = next!;
    }
    throw new Error("WPS outline is incomplete");
  }

  async editBlock(
    noteId: string,
    op: "replace" | "insert" | "delete" | "update_attrs" | "move",
    params: Record<string, any>,
  ): Promise<McpToolResult> {
    return this.callTool("edit_block", {
      note_id: noteId,
      op,
      ...params,
    });
  }

  async batchEdit(noteId: string, operations: any[]): Promise<McpToolResult> {
    return this.callTool("batch_edit", {
      note_id: noteId,
      operations,
    });
  }

  /**
   * 清空笔记中旧内容，替换为新的 XML。
   * 策略：保留第一个 block 并替换其内容，删除其余所有 block。
   * batch_edit 内部执行顺序固定为 delete → replace，因此先删后换安全。
   * 注意：batch_edit 的 delete 操作需要 block_ids（数组），不是 block_id。
   */
  async replaceNoteContent(
    noteId: string,
    content: string,
    outline?: NoteOutline,
  ): Promise<McpToolResult> {
    const resolvedOutline = outline || (await this.getNoteOutline(noteId));
    const blocks = Array.isArray(resolvedOutline?.blocks)
      ? resolvedOutline.blocks
      : [];
    if (!blocks.length) {
      throw new Error("无法获取笔记 block 列表");
    }

    if (blocks.length === 1) {
      return this.editBlock(noteId, "replace", {
        block_id: blocks[0].id,
        content,
      });
    }

    const operations: any[] = [];
    const blockIdsToDelete = blocks
      .slice(1)
      .map((b: any) => b.id)
      .filter(Boolean);
    const DELETE_BATCH_SIZE = 50;
    for (let i = 0; i < blockIdsToDelete.length; i += DELETE_BATCH_SIZE) {
      operations.push({
        op: "delete",
        block_ids: blockIdsToDelete.slice(i, i + DELETE_BATCH_SIZE),
      });
    }
    operations.push({ op: "replace", block_id: blocks[0].id, content });

    return this.batchEdit(noteId, operations);
  }

  /** 分页读全整篇笔记 XML（长笔记跨多页；偏移以服务端 next_offset 为准，避免重复拼接） */
  async readNoteFull(noteId: string): Promise<string> {
    return (await this.readNoteSnapshot(noteId)).content;
  }

  async readNoteSnapshot(
    noteId: string,
  ): Promise<{ title: string; content: string }> {
    const pages: string[] = [];
    let title = "";
    let offset = 0;
    for (let page = 0; page < 500; page++) {
      const result = await this.readNote(noteId, offset, 100);
      if (!page) title = result.title;
      pages.push(result.content);
      if (!result.hasMore && !result.truncated)
        return { title, content: pages.join("") };
      if (!result.hasMore || result.nextOffset <= offset) break;
      offset = result.nextOffset;
    }
    throw new Error("WPS note readback is incomplete");
  }

  /**
   * 分区替换：只重写 marker 之前的 Zotero 区，marker 及其后的用户笔记区零触碰。
   * - readNote 拿带块 id 的整篇 XML → 定位 marker 顶层块
   * - 块级操作：delete marker 前所有顶层块 → insert(anchor=marker, before, 新内容)
   * - marker 不存在（旧映射从未分区/用户删了 marker）→ 回退全量替换并重建分区，
   *   与 Craft no-marker 行为对等；回退会覆盖远端手写，仅发生在未分区的旧笔记上
   * 返回 marker 块 id 与图片同步锚点（图片属 Zotero 区，锚在 marker 前）。
   */
  async replaceZoteroRegion(
    noteId: string,
    newContentXml: string,
    markerPhrase: string,
    _markerXml: string,
    outline?: NoteOutline,
    _requireMarker = false,
    beforeFirstWrite?: () => Promise<void>,
    recovery?: {
      previous?: WpsRegionProgress;
      contentChanged?: boolean;
      expectedMarkerId?: string;
      save: (progress: WpsRegionProgress) => void;
    },
  ): Promise<{
    markerBlockId: string;
    imageAnchorId: string;
    imageAnchorPosition: "before" | "after";
  }> {
    const resolvedOutline = outline || (await this.getNoteOutline(noteId));
    const blocks = Array.isArray(resolvedOutline?.blocks)
      ? resolvedOutline.blocks
      : [];
    if (!blocks.length) {
      throw new Error("无法获取笔记 block 列表");
    }

    const xml = await this.readNoteFull(noteId);
    const markerId = findMarkerBlockId(
      xml,
      markerPhrase,
      new Set(blocks.map((b) => b.id)),
    );

    if (
      !markerId ||
      (recovery?.expectedMarkerId && recovery.expectedMarkerId !== markerId) ||
      xml.indexOf(markerPhrase) !== xml.lastIndexOf(markerPhrase) ||
      new Set(blocks.map((block) => block.id)).size !== blocks.length
    ) {
      throw new Error("WPS reading note partition could not be verified");
    }

    if (markerId) {
      const idx = blocks.findIndex((b) => b.id === markerId);
      // marker 之前的 Zotero 区整段删除（50/批攒进一次 batchEdit）；marker 及用户区不动
      const snapshot = computeContentHash(xml);
      let previous = recovery?.previous;
      if (previous && recovery?.contentChanged) {
        const managedIds = blocks.slice(0, idx).map((block) => block.id);
        if (
          previous.markerId !== markerId ||
          previous.inserted ||
          previous.complete ||
          previous.before !== snapshot ||
          previous.oldIds.length !== managedIds.length ||
          previous.oldIds.some((id, index) => id !== managedIds[index])
        ) {
          throw new Error(
            "WPS_PENDING_WRITE: verify the previous write before changing the content",
          );
        }
        previous = undefined;
      }
      if (previous && previous.markerId !== markerId)
        throw new Error("WPS_PENDING_WRITE: destination marker changed");
      if (previous?.complete === snapshot)
        return {
          markerBlockId: markerId,
          imageAnchorId: markerId,
          imageAnchorPosition: "before",
        };
      const insertedProgress =
        previous?.inserted === snapshot ? previous : undefined;
      if (previous && !insertedProgress && previous.before !== snapshot)
        throw new Error(
          "WPS_PENDING_WRITE: remote update requires readback review",
        );
      const toDelete =
        insertedProgress?.oldIds ??
        blocks.slice(0, idx).map((block) => block.id);
      const progress = previous ?? {
        markerId,
        before: snapshot,
        oldIds: toDelete,
      };
      if (toDelete.length || newContentXml.trim()) await beforeFirstWrite?.();
      if (!insertedProgress && newContentXml.trim()) {
        recovery?.save(progress);
        await this.editBlock(noteId, "insert", {
          anchor_id: markerId,
          position: "before",
          content: newContentXml,
        });
        const afterInsert = (await this.getNoteOutline(noteId))?.blocks || [];
        const markerIndex = afterInsert.findIndex(
          (block) => block.id === markerId,
        );
        const retainedIds = new Set(blocks.map((block) => block.id));
        const unchanged = afterInsert.filter((block) =>
          retainedIds.has(block.id),
        );
        if (
          markerIndex <= idx ||
          unchanged.length !== blocks.length ||
          unchanged.some((block, index) => block.id !== blocks[index].id) ||
          new Set(afterInsert.map((block) => block.id)).size !==
            afterInsert.length ||
          afterInsert
            .slice(0, idx)
            .some((block, index) => block.id !== blocks[index].id) ||
          afterInsert.length - markerIndex !== blocks.length - idx
        )
          throw new Error("WPS inserted region could not be verified");
        if (recovery) {
          recovery.save({
            ...progress,
            inserted: computeContentHash(await this.readNoteFull(noteId)),
            newIds: afterInsert
              .slice(idx, markerIndex)
              .map((block) => block.id),
          });
        }
      }
      if (toDelete.length) {
        const operations: Array<{ op: string; block_ids: string[] }> = [];
        for (let i = 0; i < toDelete.length; i += 50) {
          operations.push({
            op: "delete",
            block_ids: toDelete.slice(i, i + 50),
          });
        }
        await this.batchEdit(noteId, operations);
        const remaining = (await this.getNoteOutline(noteId))?.blocks || [];
        const deletedIds = new Set(toDelete);
        if (
          !remaining.some((block) => block.id === markerId) ||
          remaining.some((block) => deletedIds.has(block.id))
        )
          throw new Error("WPS old region cleanup could not be verified");
      }
      if (recovery)
        recovery.save({
          ...progress,
          complete: computeContentHash(await this.readNoteFull(noteId)),
        });
      return {
        markerBlockId: markerId,
        imageAnchorId: markerId,
        imageAnchorPosition: "before",
      };
    }

    throw new Error(
      "WPS note has no verified marker; its content was preserved",
    );
  }

  /**
   * 末尾独立 insert marker 块并提取其顶层块 id。
   * insert 返回值不含新块 id，用 readNote+outline 定位；失败返回 undefined。
   */
  async appendMarkerBlock(
    noteId: string,
    markerXml: string,
    markerPhrase: string,
  ): Promise<string | undefined> {
    const outline = await this.getNoteOutline(noteId);
    const blocks = Array.isArray(outline?.blocks) ? outline.blocks : [];
    const lastId = blocks.length ? blocks[blocks.length - 1].id : undefined;
    if (!lastId) return undefined;
    await this.editBlock(noteId, "insert", {
      anchor_id: lastId,
      position: "after",
      content: markerXml,
    });
    return await this.extractMarkerBlockId(noteId, markerPhrase);
  }

  /**
   * 创建/重建后提取 marker 顶层块 id（readNote 全文 + outline 顶层集合验证）。
   * 提取失败返回 undefined——调用方降级为不记录，下次同步走回退重建。
   */
  async extractMarkerBlockId(
    noteId: string,
    markerPhrase: string,
  ): Promise<string | undefined> {
    const [xml, outline] = await Promise.all([
      this.readNoteFull(noteId),
      this.getNoteOutline(noteId),
    ]);
    const ids = new Set((outline.blocks || []).map((b) => b.id));
    return findMarkerBlockId(xml, markerPhrase, ids);
  }

  async addNoteTags(
    noteId: string,
    tagNames: string[],
  ): Promise<McpToolResult> {
    await this.initialize();
    if (this.hasTool("manage_note_tags")) {
      return this.callTool("manage_note_tags", {
        note_id: noteId,
        ...(this.interfaceType === "cloud"
          ? { add_tag_names: tagNames }
          : { add: tagNames }),
      });
    }
    if (this.hasTool("add_note_tags")) {
      return this.callTool("add_note_tags", {
        note_id: noteId,
        tag_names: tagNames,
      });
    }
    throw new Error(
      "MCP server 未提供标签管理工具（manage_note_tags/add_note_tags）",
    );
  }

  /** 读取笔记元信息（标题、WPS 端 update_time），用于改动检测 */
  async getNoteInfo(
    noteId: string,
  ): Promise<{ title: string; updateTime: number }> {
    const res = await this.callTool("get_note_info", { note_id: noteId });
    const notes = (res as { notes?: Array<Record<string, unknown>> }).notes;
    const candidates = Array.isArray(notes) ? notes : [res.note ?? res];
    const note = candidates.find(
      (candidate): candidate is Record<string, unknown> =>
        !!candidate &&
        typeof candidate === "object" &&
        String(Reflect.get(candidate, "note_id") ?? "") === noteId,
    );
    if (!note) {
      throw new Error("WPS did not return the requested note metadata");
    }
    return {
      title: String(note.title || ""),
      updateTime: Number(note.update_time || 0),
    };
  }

  /**
   * 读回笔记内容（语义 XML），支持分页；用于 WPS → Zotero 回流。
   *
   * 分页语义以服务端 pagination 为准：`offset` 是 block 下标（0-based），
   * 单页上限由 `block_limit` 决定，服务端会返回实际 limit 与 returned_blocks。
   * 续读必须用 `next_offset`（缺失时回退 offset + returned_blocks），
   * 不能按请求的 block_limit 自增——服务端可能放大单页（实测 50 → 119），
   * 自增会重复读取已返回的块，回流内容成倍膨胀。
   */
  async readNote(
    noteId: string,
    offset = 0,
    blockLimit = 50,
  ): Promise<{
    title: string;
    content: string;
    truncated: boolean;
    hasMore: boolean;
    nextOffset: number;
  }> {
    const res = await this.callTool("read_note", {
      note_id: noteId,
      offset,
      block_limit: blockLimit,
    });
    const data = res as {
      title?: string;
      content?: string;
      truncated?: boolean;
      pagination?: {
        offset?: number;
        limit?: number;
        returned_blocks?: number;
        has_more?: boolean;
        next_offset?: number;
      };
    };
    if (typeof data.content !== "string" || !data.content) {
      throw new Error(
        `read_note 未返回内容：${JSON.stringify(res).slice(0, 200)}`,
      );
    }
    const page = data.pagination || {};
    const start = Number.isFinite(page.offset) ? Number(page.offset) : offset;
    const returned = Number.isFinite(page.returned_blocks)
      ? Number(page.returned_blocks)
      : 0;
    const hasMore = Boolean(page.has_more);
    const nextOffset = Number.isFinite(page.next_offset)
      ? Number(page.next_offset)
      : start + Math.max(returned, 1);
    return {
      title: String(data.title || ""),
      content: data.content,
      truncated: Boolean(data.truncated),
      hasMore,
      nextOffset,
    };
  }

  async listNotesPage(opts: {
    page?: number;
    pageSize?: number;
    limit?: number;
    cursor?: string;
  }): Promise<{ notes: NoteSummary[]; hasMore: boolean; nextToken?: string }> {
    const args =
      this.interfaceType === "cloud"
        ? { limit: opts.limit ?? opts.pageSize, cursor: opts.cursor }
        : { page: opts.page, page_size: opts.pageSize, limit: opts.limit };
    const res = (await this.callTool("list_notes", args)) as {
      notes?: NoteSummary[];
      items?: NoteSummary[];
      has_more?: boolean;
      next_cursor?: string;
      meta?: { has_more?: boolean; next_token?: string };
    };
    const notes = res.notes ?? res.items;
    if (!Array.isArray(notes))
      throw new Error("WPS did not return a note list");
    return {
      notes,
      hasMore: Boolean(res.has_more ?? res.meta?.has_more),
      nextToken: res.next_cursor ?? res.meta?.next_token,
    };
  }

  async listNotes(limit = 1000): Promise<NoteSummary[]> {
    const pageSize = Math.min(Math.max(limit, 20), 100);
    const notes = new Map<string, NoteSummary>();
    const seenCursors = new Set<string>();
    let cursor: string | undefined;
    for (let page = 1; page <= 200; page++) {
      const result = await this.listNotesPage({ page, pageSize, cursor });
      const before = notes.size;
      for (const note of result.notes) {
        const id = String(note.note_id || "");
        if (id) notes.set(id, note);
      }
      if (!result.hasMore || notes.size >= limit)
        return [...notes.values()].slice(0, limit);
      if (this.interfaceType === "cloud") {
        const next = result.nextToken;
        if (!next || seenCursors.has(next)) break;
        cursor = next;
        seenCursors.add(next);
      } else if (notes.size === before) {
        break;
      }
    }
    throw new Error("WPS note listing did not finish");
  }

  /**
   * 全量笔记 update_time 索引（noteId → update_time），一次列表请求取得。
   * 轮询检测用：避免逐篇 get_note_info 的 N 次请求。
   */
  async getNoteUpdateTimes(): Promise<Map<string, number>> {
    const notes = await this.listNotes(1000);
    const map = new Map<string, number>();
    for (const n of notes) {
      const id = String(n.note_id || "");
      const t = Number(n.update_time);
      if (id && Number.isFinite(t)) map.set(id, t);
    }
    return map;
  }

  async searchNotes(keyword: string, limit = 10): Promise<unknown[]> {
    const isLocal = this.interfaceType === "local";
    const args = isLocal ? { keywords: [keyword], limit } : { keyword, limit };
    const res = await this.callTool("search_notes", args);
    const resObj = res as {
      notes?: unknown[];
      items?: unknown[];
      data?: {
        notes?: unknown[];
        items?: unknown[];
      };
    };
    const candidates = isLocal
      ? resObj.notes ||
        resObj.items ||
        resObj.data?.notes ||
        resObj.data?.items ||
        resObj.data ||
        []
      : resObj.notes ||
        resObj.items ||
        resObj.data?.notes ||
        resObj.data?.items ||
        resObj.data ||
        [];
    return Array.isArray(candidates) ? candidates : [];
  }

  /**
   * 读取图片块的实际图片内容（base64 data URI）。
   * 回流时用于把 WPS 笔记本体图片搬回 Zotero（<img> 是只读标签，
   * read_note 只给 fileID，拿不到可直接写入的 src）。
   */
  async readImage(
    noteId: string,
    blockId: string,
  ): Promise<{ dataUrl?: string; mimeType?: string }> {
    const res = (await this.callTool("read_image", {
      note_id: noteId,
      block_id: blockId,
    })) as {
      data?: string;
      base64?: string;
      mime_type?: string;
      mimeType?: string;
      __mcpContent?: { type?: string; mimeType?: string; data?: string }[];
    };

    // 优先取 MCP 原生 image content 项（实测该工具的 base64 在这里）
    const imageItem = Array.isArray(res.__mcpContent)
      ? res.__mcpContent.find(
          (c) => c?.type === "image" && typeof c.data === "string" && c.data,
        )
      : undefined;
    const mime =
      imageItem?.mimeType || res.mime_type || res.mimeType || "image/png";
    const raw = imageItem?.data || res.data || res.base64;
    if (!raw) return {};
    return {
      dataUrl: raw.startsWith("data:") ? raw : `data:${mime};base64,${raw}`,
      mimeType: mime,
    };
  }

  /** 触发笔记与云端同步（写入后确保本地编辑已落盘到远端） */
  async syncNote(noteId: string): Promise<void> {
    await this.callTool("sync_note", { note_id: noteId });
  }

  async insertImage(
    noteId: string,
    anchorId: string,
    src: string,
    alt?: string,
    position: "before" | "after" = "after",
  ): Promise<{ block_id?: string; width?: number; height?: number }> {
    const res = await this.callTool("insert_image", {
      note_id: noteId,
      anchor_id: anchorId,
      position,
      src,
      alt,
    });
    const resObj = res as {
      dimensions?: { width?: number; height?: number };
      block_id?: string;
      last_block_id?: string;
    };
    const dims = (resObj.dimensions || resObj) as {
      width?: number;
      height?: number;
    };
    return {
      block_id: resObj.block_id || resObj.last_block_id,
      width: dims.width,
      height: dims.height,
    };
  }
}

/**
 * 从 readNote 返回的带 id XML 中定位 marker 所在的顶层块 id。
 * 短语往前收集所有开标签 id，倒序取第一个出现在顶层块集合中的
 * （短语若被内联标签包裹，内联 id 不在顶层集合会被跳过）。
 * 找不到返回 undefined。
 */
export function findMarkerBlockId(
  xml: string,
  phrase: string,
  topLevelIds: Set<string>,
): string | undefined {
  const idx = xml.indexOf(phrase);
  if (idx < 0) return undefined;
  const before = xml.slice(0, idx);
  const ids = Array.from(
    before.matchAll(/<([a-zA-Z][\w]*)\b[^>]*\bid="([^"]+)"/g),
    (m) => m[2],
  );
  for (let i = ids.length - 1; i >= 0; i--) {
    if (topLevelIds.has(ids[i])) return ids[i];
  }
  return undefined;
}
