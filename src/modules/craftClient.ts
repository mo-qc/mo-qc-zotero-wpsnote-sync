/**
 * Craft Space API REST 官方客户端（Bearer 认证，直连 connect.craft.do）。
 * 限流：空间级 100 请求 / 60s；429 指数退避重试（≤3 次），
 * 并在 X-RateLimit-Remaining 低于 20 时主动 pacing。
 */

export class CraftError extends Error {
  constructor(
    message: string,
    readonly status?: number,
    readonly code?: string,
  ) {
    super(message);
    this.name = "CraftError";
  }
}

function isEdgeDenied(text: string): boolean {
  return /\bcloudflare\b/i.test(text) && /\b1010\b/.test(text);
}

export interface CraftClientOptions {
  /** API link 基址，如 https://connect.craft.do/links/{linkId}/api/v1 */
  link: string;
  /** Bearer token */
  token: string;
  timeoutMs?: number;
  /** 外部取消信号（用户取消 / 插件关闭）。传入时 fetch 与退避 sleep 都可被中断 */
  signal?: AbortSignal;
}

export interface CraftBlock {
  id: string;
  type?: string;
  textStyle?: string;
  tableFormatting?: { headerRow?: boolean };
  markdown?: string;
  content?: CraftBlock[];
  contentPreviewMd?: string;
  /** fetchMetadata=true 时根块携带的文档元数据（真实 API 放在 metadata 子对象） */
  metadata?: {
    lastModifiedAt?: string;
    createdAt?: string;
    clickableLink?: string;
  };
  /** 兼容早期认知的顶层字段（真实 API 不返回，保留以防旧缓存） */
  lastModifiedAt?: string;
}

/** 提取根块 lastModifiedAt：真实 API 在 metadata 子对象，顶层字段作兼容回退 */
export function extractLastModified(block: CraftBlock): string | undefined {
  return block.metadata?.lastModifiedAt ?? block.lastModifiedAt;
}

/**
 * 解析数值型响应头。头缺失时 `headers.get()` 返回 null，而 `Number(null) === 0`，
 * 直接 Number() 会把「没有这个头」误判成「预算已耗尽」，导致每个响应白等数秒。
 * 缺失 / 空串 / 非有限数值一律返回 null，由调用方跳过对应 pacing。
 */
export function parseNumericHeader(
  value: string | null | undefined,
): number | null {
  if (value === null || value === undefined) return null;
  const text = String(value).trim();
  if (!text) return null;
  const num = Number(text);
  return Number.isFinite(num) ? num : null;
}

/** POST /blocks 单请求体上限保护：超过会 413 PAYLOAD_TOO_LARGE（真机实测 95KB 级笔记触发） */
export const INSERT_CHUNK_BYTES = 48 * 1024;

/**
 * 把长 Markdown 按安全边界切成 ≤limit 字节的多段：
 * 只在围栏（```）外的空行处切，避免切断代码块/表格内部；
 * 无安全切点的超长段整段保留（宁可单块偏大也不破坏内容）。
 */
export function splitMarkdownForInsert(md: string, limit: number): string[] {
  const encoder = new TextEncoder();
  if (encoder.encode(md).length <= limit) return [md];
  // 一次遍历记录「围栏外空行」安全切点及其累计 UTF-8 字节数，
  // 之后按字节预算取切点即可。旧实现每个候选切点都 slice 出整段前缀
  // 再 new Blob 测字节，长文档上是 O(n²) 的分配与编码。
  const cutPoints: { end: number; bytes: number }[] = [];
  let inFence = false;
  let idx = 0;
  let bytes = 0;
  for (const line of md.split("\n")) {
    const end = idx + line.length + 1;
    bytes += encoder.encode(line).length + 1; // + 换行符
    if (/^\s*```/.test(line)) inFence = !inFence;
    else if (!inFence && line.trim() === "") cutPoints.push({ end, bytes });
    idx = end;
  }
  const chunks: string[] = [];
  let start = 0;
  let startBytes = 0;
  let ci = 0;
  while (start < md.length) {
    while (ci < cutPoints.length && cutPoints[ci].end <= start) ci++;
    let cut = -1;
    let cutBytes = 0;
    for (let j = ci; j < cutPoints.length; j++) {
      const cp = cutPoints[j];
      if (cp.bytes - startBytes <= limit) {
        cut = cp.end;
        cutBytes = cp.bytes;
        ci = j + 1;
      } else break;
    }
    if (cut < 0) {
      // 没有安全切点的超长段整段保留（宁可单块偏大也不破坏内容）
      cut = md.length;
      cutBytes = bytes;
    }
    chunks.push(md.slice(start, cut));
    start = cut;
    startBytes = cutBytes;
  }
  return chunks.filter((c) => c.trim().length > 0);
}

export interface CraftDocument {
  id: string;
  title?: string;
  rootBlockId?: string;
  clickableLink?: string;
  lastModifiedAt?: string;
}

export interface CraftSpaceInfo {
  id: string;
  name?: string;
}

export interface CraftFolder {
  id: string;
  name?: string;
  documentCount?: number;
  folders?: CraftFolder[];
}

/**
 * Zotero 沙箱里全局 AbortController 不一定存在，回退主窗口构造器；
 * 都拿不到时退化为只超时、不中断底层连接（行为同旧实现）。
 */
function getAbortControllerCtor(): typeof AbortController | null {
  const g = globalThis as any;
  if (typeof g.AbortController !== "undefined") return g.AbortController;
  const win = g.Zotero?.getMainWindow?.();
  return win?.AbortController || null;
}

export class CraftClient {
  /**
   * Only opt into abort listeners when the supplied signal really implements
   * EventTarget.  Older callers (and third-party integrations) may provide an
   * `{ aborted }` duck type; calling addEventListener on it used to throw and
   * kill the whole Craft sync with "externalSignal.addEventListener is not a
   * function".  The `aborted` flag is still honoured at every check point.
   */
  private canListen(signal: AbortSignal | undefined): boolean {
    return (
      typeof (signal as unknown as { addEventListener?: unknown })
        ?.addEventListener === "function" &&
      typeof (signal as unknown as { removeEventListener?: unknown })
        ?.removeEventListener === "function"
    );
  }

  /** 退避 / pacing 的等待同样响应取消，避免取消后还在睡到超时 */
  private sleep(ms: number): Promise<void> {
    const signal = this.opts.signal;
    if (!signal) return new Promise((r) => setTimeout(r, ms));
    if (signal.aborted) {
      return Promise.reject(new CraftError("Craft 请求已取消", 0, "ABORTED"));
    }
    if (!this.canListen(signal)) {
      return new Promise((resolve) => setTimeout(resolve, ms));
    }
    return new Promise<void>((resolve, reject) => {
      const onAbort = () => {
        cleanup();
        reject(new CraftError("Craft 请求已取消", 0, "ABORTED"));
      };
      const cleanup = () => {
        clearTimeout(timer);
        signal.removeEventListener("abort", onAbort);
      };
      const timer = setTimeout(() => {
        cleanup();
        resolve();
      }, ms);
      signal.addEventListener("abort", onAbort, { once: true });
    });
  }

  private readonly base: string;
  private spaceId: string | undefined;
  private inflight: Map<string, Promise<unknown>> = new Map();

  constructor(private readonly opts: CraftClientOptions) {
    this.base = String(opts.link || "")
      .trim()
      .replace(/\/+$/, "");
  }

  private headers(): Record<string, string> {
    return {
      Authorization: `Bearer ${this.opts.token}`,
      Accept: "application/json",
      "Content-Type": "application/json",
    };
  }

  private async request<T>(
    method: string,
    path: string,
    query?: Record<string, string | number | boolean | undefined>,
    body?: unknown,
    attempt = 0,
    probe = false,
    binary: string | false = false,
  ): Promise<T> {
    if (!this.base) {
      throw new CraftError("Craft API link 未配置", 0, "NO_LINK");
    }
    if (!this.opts.token) {
      throw new CraftError("Craft token 未配置", 0, "NO_TOKEN");
    }
    let url = `${this.base}${path}`;
    if (query) {
      const qs = Object.entries(query)
        .filter(([, v]) => v !== undefined && v !== "")
        .map(
          ([k, v]) =>
            `${encodeURIComponent(k)}=${encodeURIComponent(String(v))}`,
        )
        .join("&");
      if (qs) url += `?${qs}`;
    }
    const timeoutMs = this.opts.timeoutMs ?? 20000;
    const externalSignal = this.opts.signal;
    if (externalSignal?.aborted) {
      throw new CraftError("Craft 请求已取消", 0, "ABORTED");
    }
    const Controller = getAbortControllerCtor();
    const controller = Controller ? new Controller() : undefined;
    let timedOut = false;
    let abortedByCaller = false;
    const onExternalAbort = () => {
      abortedByCaller = true;
      controller?.abort();
    };
    const listenExternal = externalSignal && this.canListen(externalSignal);
    if (listenExternal) {
      externalSignal.addEventListener("abort", onExternalAbort, { once: true });
    }
    let timer: ReturnType<typeof setTimeout> | undefined;
    const timeout = new Promise<never>((_, reject) => {
      timer = setTimeout(() => {
        timedOut = true;
        // 真正中断底层请求：旧实现只让 Promise.race 提前 reject，
        // 原 fetch 仍在后台读写，可能出现「界面报失败、远端其实已写入」
        controller?.abort();
        reject(new CraftError(`Craft 请求超时 (${timeoutMs}ms)`, 0, "TIMEOUT"));
      }, timeoutMs);
    });
    let res: Response;
    try {
      res = await Promise.race([
        fetch(url, {
          method,
          ...(probe || binary ? { redirect: "error" as const } : {}),
          headers: binary
            ? { ...this.headers(), "Content-Type": binary }
            : this.headers(),
          body: binary
            ? (body as ArrayBuffer)
            : body === undefined
              ? undefined
              : JSON.stringify(body),
          signal: controller?.signal,
        }),
        timeout,
      ]);
    } catch (e) {
      if (abortedByCaller || externalSignal?.aborted) {
        throw new CraftError("Craft 请求已取消", 0, "ABORTED");
      }
      const isTimeout =
        timedOut || (e instanceof CraftError && e.code === "TIMEOUT");
      const transient = isTimeout || !(e instanceof CraftError);
      if (transient && method === "POST") {
        // 写请求发出后超时/断网：服务端可能已执行。绝不能直接重放
        // （create 会重复建文档、insert 会重复插块），标记结果未知，
        // 由下一次同步先读取远端状态核对。
        throw new CraftError(
          `Craft 写入结果未知（${isTimeout ? "超时" : "网络中断"}），未自动重试；请重新同步以核对远端状态`,
          0,
          "OUTCOME_UNKNOWN",
        );
      }
      // 幂等方法（GET/PUT/DELETE）重试一次
      if (probe) throw new CraftError("Craft probe unreachable", 0, "NETWORK");
      if (transient && attempt < 1) {
        ztoolkit.log(
          `Craft network error, retrying ${method} ${path} (attempt ${attempt + 1})`,
          e,
        );
        await this.sleep(800);
        return this.request<T>(
          method,
          path,
          query,
          body,
          attempt + 1,
          probe,
          binary,
        );
      }
      // 主动 abort 会让 race 先拿到 fetch 的 AbortError；超时就统一报超时，
      // 不要把底层取消异常误归类成普通网络错误
      if (isTimeout) {
        throw new CraftError(`Craft 请求超时 (${timeoutMs}ms)`, 0, "TIMEOUT");
      }
      if (e instanceof CraftError) throw e;
      throw new CraftError(
        `Craft 网络请求失败: ${e instanceof Error ? e.message : String(e)}`,
        0,
        "NETWORK",
      );
    } finally {
      clearTimeout(timer);
      if (listenExternal) {
        externalSignal?.removeEventListener("abort", onExternalAbort);
      }
    }

    if (probe) {
      let payload: unknown;
      const text = res.ok || res.status === 403 ? await res.text() : "";
      try {
        payload = JSON.parse(text);
      } catch {
        /* no usable JSON */
      }
      return {
        status: res.status,
        edgeDenied: res.status === 403 && isEdgeDenied(text),
        retryAfter: res.headers.get("Retry-After"),
        body: res.ok ? payload : undefined,
        policyDenied:
          res.status === 403 &&
          !!payload &&
          typeof payload === "object" &&
          (Reflect.get(payload, "code") === "policy_default_denied" ||
            Reflect.get(payload, "error") === "policy_default_denied"),
      } as T;
    }
    // 429：尊重 Retry-After，否则指数退避 + 抖动（Craft 文档建议），最多重试 3 次
    if (res.status === 429 && attempt < 3) {
      const retryAfterSec = Number(res.headers.get("Retry-After") || "");
      const backoffMs =
        Number.isFinite(retryAfterSec) && retryAfterSec > 0
          ? Math.min(retryAfterSec, 30) * 1000
          : Math.min(1000 * 2 ** attempt, 10000) +
            Math.floor(Math.random() * 500);
      ztoolkit.log(
        `Craft rate limited, backing off ${backoffMs}ms (attempt ${attempt + 1}/3)`,
        method,
        path,
      );
      await this.sleep(backoffMs);
      return this.request<T>(
        method,
        path,
        query,
        body,
        attempt + 1,
        probe,
        binary,
      );
    }
    // 主动 pacing：空间级预算（100 req/60s，所有客户端共享）接近打满时暂缓，
    // 读 X-RateLimit-Remaining/Reset，避免撞墙后才被动退避。
    // 实测 X-RateLimit-Reset 是「距重置的秒数」（如 60），不是 epoch 时间戳；
    // 两者都兼容（>1e9 视为 epoch）。
    const remaining = parseNumericHeader(
      res.headers.get("X-RateLimit-Remaining"),
    );
    if (remaining !== null && remaining >= 0 && remaining < 20) {
      const reset = parseNumericHeader(res.headers.get("X-RateLimit-Reset"));
      let waitMs = 5000;
      if (reset !== null && reset > 0) {
        waitMs = reset > 1e9 ? reset - Date.now() + 200 : reset * 1000 + 50;
      }
      waitMs = Math.max(0, Math.min(waitMs, 60000));
      if (waitMs > 0) {
        ztoolkit.log(
          `Craft rate limit low (${remaining} left), pacing ${waitMs}ms`,
        );
        await this.sleep(waitMs);
      }
    }

    // 块预算 pacing：空间级 20000 blocks/60s（含读写），大文档批量同步时
    // 接近上限先暂缓，避免被 429 打断整批。头缺失（新窗口首次读）时跳过。
    const blockRemaining = parseNumericHeader(
      res.headers.get("X-BlockBudget-Remaining"),
    );
    if (
      blockRemaining !== null &&
      blockRemaining >= 0 &&
      blockRemaining < 500
    ) {
      const blockReset = parseNumericHeader(
        res.headers.get("X-BlockBudget-Reset"),
      );
      const waitMs =
        blockReset !== null && blockReset > 0
          ? Math.max(0, Math.min(blockReset * 1000 + 50, 60000))
          : 3000;
      ztoolkit.log(
        `Craft block budget low (${blockRemaining} left), pacing ${waitMs}ms`,
      );
      await this.sleep(waitMs);
    }
    if (!res.ok) {
      if (res.status === 401 || res.status === 403) {
        const edgeDenied =
          res.status === 403 && isEdgeDenied(await res.text().catch(() => ""));
        throw new CraftError(
          edgeDenied
            ? "Craft 接入层拒绝了请求（Cloudflare 1010）。"
            : `Craft 拒绝访问（HTTP ${res.status}），请检查连接及授权范围。`,
          res.status,
          edgeDenied ? "CRAFT_EDGE_DENIED" : "CRAFT_ACCESS_DENIED",
        );
      }
      let detail = "";
      let code: string | undefined;
      try {
        const text = await res.text();
        try {
          const j = JSON.parse(text) as { error?: string; code?: string };
          detail = j.code || j.error || text.slice(0, 200);
          if (
            typeof detail === "string" &&
            /^[A-Z][A-Z0-9_]{1,63}$/.test(detail)
          )
            code = detail;
        } catch {
          detail = text.slice(0, 200);
        }
      } catch {
        /* ignore */
      }
      throw new CraftError(
        `Craft API ${method} ${path} 失败 (${res.status}): ${detail}`,
        res.status,
        code,
      );
    }
    if (res.status === 204) return undefined as T;
    return (await res.json()) as T;
  }

  /** 同 URL 并发去重（批量同步时避免重复请求） */
  private dedupe<T>(key: string, fn: () => Promise<T>): Promise<T> {
    const existing = this.inflight.get(key);
    if (existing) return existing as Promise<T>;
    const p = fn().finally(() => this.inflight.delete(key));
    this.inflight.set(key, p);
    return p;
  }

  async probeGet(
    path: "/connection" | "/blocks" | "/internal-links" | "/documents",
    documentId?: string,
  ) {
    const query =
      path === "/blocks"
        ? { id: documentId, maxDepth: 0 }
        : path === "/internal-links"
          ? { level: "block" }
          : path === "/documents"
            ? { location: "trash" }
            : undefined;
    if (
      !["/connection", "/blocks", "/internal-links", "/documents"].includes(
        path,
      ) ||
      (path === "/blocks" && !documentId)
    )
      throw new CraftError("Invalid probe route");
    return this.request<{
      status: number;
      retryAfter: string | null;
      body: unknown;
      policyDenied: boolean;
      edgeDenied?: boolean;
    }>("GET", path, query, undefined, 0, true);
  }

  waitForProbeRetry(ms: number) {
    return this.sleep(ms);
  }

  async connection(): Promise<{ space: CraftSpaceInfo }> {
    const data = await this.dedupe("GET /connection", () =>
      this.request<{ space: CraftSpaceInfo }>("GET", "/connection"),
    );
    if (data?.space?.id) this.spaceId = data.space.id;
    return data;
  }

  async getSpaceId(): Promise<string> {
    if (this.spaceId) return this.spaceId;
    const data = await this.connection();
    return data.space.id;
  }

  async listDocuments(opts?: {
    location?: string;
    folderId?: string;
    fetchMetadata?: boolean;
    createdDateGte?: string;
    createdDateLte?: string;
    lastModifiedDateGte?: string;
    lastModifiedDateLte?: string;
    dailyNoteDateGte?: string;
    dailyNoteDateLte?: string;
  }): Promise<{ items: CraftDocument[] }> {
    return this.request("GET", "/documents", {
      location: opts?.location,
      folderId: opts?.folderId,
      fetchMetadata: opts?.fetchMetadata ? "true" : undefined,
      createdDateGte: opts?.createdDateGte,
      createdDateLte: opts?.createdDateLte,
      lastModifiedDateGte: opts?.lastModifiedDateGte,
      lastModifiedDateLte: opts?.lastModifiedDateLte,
      dailyNoteDateGte: opts?.dailyNoteDateGte,
      dailyNoteDateLte: opts?.dailyNoteDateLte,
    });
  }

  /**
   * 移动文档到文件夹/未整理（也可用于从回收站还原）。
   * 文档要求 destination 为对象：`{folderId}` 或 `{destination: "unsorted"|"templates"}`，
   * 直接传 folderId 字符串会 400。
   */
  async moveDocuments(
    documentIds: string[],
    destination: { folderId?: string; destination?: string },
  ): Promise<{ items: { id: string }[] }> {
    if (!documentIds.length) return { items: [] };
    return this.request("PUT", "/documents/move", undefined, {
      documentIds,
      destination,
    });
  }

  async createDocuments(
    titles: string[],
    folderId?: string,
  ): Promise<{ items: CraftDocument[] }> {
    const body: Record<string, unknown> = {
      documents: titles.map((t) => ({ title: t })),
    };
    if (folderId) body.destination = { folderId };
    return this.request("POST", "/documents", undefined, body);
  }

  async listCollections(): Promise<unknown> {
    return this.request("GET", "/collections");
  }

  async getCollectionSchema(id: string): Promise<unknown> {
    return this.request(
      "GET",
      `/collections/${encodeURIComponent(id)}/schema`,
      { format: "schema" },
    );
  }

  async listCollectionItems(id: string): Promise<unknown> {
    return this.request("GET", `/collections/${encodeURIComponent(id)}/items`, {
      maxDepth: 0,
    });
  }

  async addCollectionItems(
    id: string,
    items: Array<{ title: string; properties: Record<string, unknown> }>,
    titleKey = "title",
    allowNewSelectOptions = false,
  ): Promise<unknown> {
    return this.request(
      "POST",
      `/collections/${encodeURIComponent(id)}/items`,
      undefined,
      {
        ...(allowNewSelectOptions ? { allowNewSelectOptions } : {}),
        items: items.map(({ title, properties }) => ({
          [titleKey]: title,
          properties,
        })),
      },
    );
  }

  async updateCollectionItems(
    id: string,
    items: Array<{
      id: string;
      title?: string;
      properties: Record<string, unknown>;
    }>,
    titleKey = "title",
    allowNewSelectOptions = false,
  ): Promise<unknown> {
    const itemsToUpdate = items.map(({ id, title, properties }) => ({
      id,
      ...(title === undefined ? {} : { [titleKey]: title }),
      properties,
    }));
    return this.request(
      "PUT",
      `/collections/${encodeURIComponent(id)}/items`,
      undefined,
      {
        itemsToUpdate,
        ...(allowNewSelectOptions ? { allowNewSelectOptions } : {}),
      },
    );
  }

  async createCollection(schema: unknown, pageId: string): Promise<unknown> {
    return this.request("POST", "/collections", undefined, {
      schema,
      position: { position: "end", pageId },
    });
  }

  /** 全空间文件夹树（含内嵌子文件夹） */
  async listFolders(): Promise<{ items: CraftFolder[] }> {
    return this.request("GET", "/folders");
  }

  /** 批量创建文件夹（根级或嵌套于 parentFolderId） */
  async createFolders(
    specs: { name: string; parentFolderId?: string }[],
  ): Promise<{ items: { id: string; name?: string }[] }> {
    return this.request("POST", "/folders", undefined, { folders: specs });
  }

  async fetchBlocks(
    docId: string,
    opts?: { maxDepth?: number; fetchMetadata?: boolean },
  ): Promise<CraftBlock> {
    return this.request("GET", "/blocks", {
      id: docId,
      maxDepth: opts?.maxDepth,
      fetchMetadata: opts?.fetchMetadata ? "true" : undefined,
    });
  }

  async fetchCompleteBlocks(
    docId: string,
    fetchMetadata = false,
  ): Promise<CraftBlock> {
    const incomplete = (reason: string, blockId = docId) =>
      new CraftError(
        `Craft 正文未完整读回，已停止同步。（${reason}；块：${blockId}；元数据：${fetchMetadata ? "是" : "否"}）`,
        0,
        "CRAFT_INCOMPLETE_READ",
      );
    const root = await this.fetchBlocks(docId, { maxDepth: -1, fetchMetadata });
    if (root?.id !== docId) throw incomplete("根块 ID 不匹配");
    const visited = new Set<string>();
    const expand = async (
      block: CraftBlock,
      isRoot = false,
    ): Promise<CraftBlock> => {
      if (!block?.id) throw incomplete("子块缺少 ID");
      if (visited.has(block.id)) throw incomplete("块 ID 重复", block.id);
      visited.add(block.id);
      if (
        typeof block.contentPreviewMd === "string" &&
        !Array.isArray(block.content)
      ) {
        const full = await this.fetchBlocks(block.id, { maxDepth: -1 });
        if (full?.id !== block.id)
          throw incomplete("预览展开后的块 ID 不匹配", block.id);
        if (!Array.isArray(full.content))
          throw incomplete("预览展开后缺少子块数组", block.id);
        block = { ...block, ...full };
      }
      if (isRoot && !Array.isArray(block.content)) {
        // Craft 空索引行只返回标题，不返回 content；预览截断仍按不完整处理。
        const title = Reflect.get(block, "title");
        if (
          block.type === "collectionItem" &&
          block.content === undefined &&
          block.contentPreviewMd === undefined &&
          typeof title === "string" &&
          block.markdown === title
        )
          return { ...block, content: [] };
        throw incomplete("根块缺少子块数组");
      }
      if (!Array.isArray(block.content)) return block;
      const content: CraftBlock[] = [];
      for (const child of block.content) content.push(await expand(child));
      return { ...block, content };
    };
    return expand(root, true);
  }

  async insertBlocks(
    pageId: string,
    markdown: string,
    position?: {
      position: "start" | "end" | "before" | "after";
      pageId?: string;
      siblingId?: string;
    },
  ): Promise<{ items: CraftBlock[] }> {
    // 大文档单请求会 413：按安全边界分块、顺序 append（单块时行为与原先一致）。
    // before/after 模式多块插同一 sibling：每块都落在目标块紧邻侧，顺序保持
    const chunks = splitMarkdownForInsert(markdown, INSERT_CHUNK_BYTES);
    const pos = position || { position: "end" as const, pageId };
    const items: CraftBlock[] = [];
    for (const chunk of chunks) {
      const r: { items: CraftBlock[] } = await this.request(
        "POST",
        "/blocks",
        undefined,
        {
          blocks: [{ type: "text", markdown: chunk }],
          position: pos,
        },
      );
      if (r.items) items.push(...r.items);
    }
    return { items };
  }

  async deleteBlocks(ids: string[]): Promise<{ items: string[] }> {
    if (!ids.length) return { items: [] };
    // Craft API 字段名为 blockIds（传 ids 会 400 VALIDATION_ERROR）
    return this.request("DELETE", "/blocks", undefined, { blockIds: ids });
  }

  async updateBlocks(
    blocks: Array<{ id: string; markdown: string }>,
  ): Promise<{ items: CraftBlock[] }> {
    return this.request("PUT", "/blocks", undefined, {
      blocks: blocks.map(({ id, markdown }) => ({ id, markdown })),
    });
  }

  /** Separate from content updates; deliberately do not echo the read block. */
  async updateTableFormatting(
    id: string,
    headerRow: boolean,
  ): Promise<{ items: CraftBlock[] }> {
    if (!id.trim())
      throw new CraftError("Craft 表格 ID 为空", 0, "INVALID_BLOCK_ID");
    return this.request("PUT", "/blocks", undefined, {
      blocks: [{ id, tableFormatting: { headerRow } }],
    });
  }

  async createBlockComment(
    blockId: string,
    content: string,
  ): Promise<{ items: { commentId: string }[] }> {
    if (!blockId.trim() || !content.trim())
      throw new CraftError("Craft 评论参数为空", 0, "INVALID_COMMENT");
    return this.request("POST", "/comments", undefined, {
      comments: [{ blockId, content }],
    });
  }

  /** Upload and insert an image at a verified page or sibling position. */
  async uploadImage(
    fileName: string,
    pageId: string,
    bytes: ArrayBuffer,
    beforeBlockId?: string,
  ): Promise<{ blockId: string; assetUrl: string }> {
    if (
      !/^[a-z0-9][a-z0-9_.-]*\.(png|jpe?g|webp)$/i.test(fileName) ||
      !pageId.trim() ||
      !bytes.byteLength
    )
      throw new CraftError("Craft 图片参数无效", 0, "INVALID_IMAGE");
    const mime = /\.png$/i.test(fileName)
      ? "image/png"
      : /\.webp$/i.test(fileName)
        ? "image/webp"
        : "image/jpeg";
    return this.request(
      "POST",
      "/upload",
      beforeBlockId
        ? { fileName, position: "before", siblingId: beforeBlockId }
        : { fileName, position: "end", pageId },
      bytes,
      0,
      false,
      mime,
    );
  }

  async searchDocuments(
    include: string,
    opts?: {
      fetchBlocks?: boolean;
      documentIds?: string[];
      lastModifiedDateGte?: string;
    },
  ): Promise<{ items: CraftDocument[] }> {
    return this.request("GET", "/documents/search", {
      include,
      fetchBlocks: opts?.fetchBlocks ? "true" : undefined,
      documentIds: opts?.documentIds?.length
        ? opts.documentIds.join(",")
        : undefined,
      lastModifiedDateGte: opts?.lastModifiedDateGte,
    });
  }

  /** 文档内搜索（RE2 正则），返回匹配块及前后上下文 */
  async searchInDocument(
    blockId: string,
    pattern: string,
    opts?: {
      caseSensitive?: boolean;
      beforeBlockCount?: number;
      afterBlockCount?: number;
      fetchBlocks?: boolean;
    },
  ): Promise<{
    items: {
      blockId: string;
      markdown?: string;
      beforeBlocks?: { blockId: string; markdown?: string }[];
      afterBlocks?: { blockId: string; markdown?: string }[];
    }[];
  }> {
    return this.request("GET", "/blocks/search", {
      blockId,
      pattern,
      caseSensitive: opts?.caseSensitive ? "true" : undefined,
      beforeBlockCount: opts?.beforeBlockCount,
      afterBlockCount: opts?.afterBlockCount,
      fetchBlocks: opts?.fetchBlocks ? "true" : undefined,
    });
  }
}

let sharedClient: CraftClient | null = null;
let sharedKey = "";

/** 按当前 prefs 构造共享客户端（配置变化时自动重建） */
export function getCraftClient(
  link: string,
  token: string,
  signal?: AbortSignal,
): CraftClient {
  // 带取消信号的调用使用独立实例：共享客户端的一个请求被取消时，
  // 不能连带影响其它正在使用同一配置的请求
  if (signal) return new CraftClient({ link, token, signal });
  const key = `${link}\n${token}`;
  if (!sharedClient || sharedKey !== key) {
    sharedClient = new CraftClient({ link, token });
    sharedKey = key;
  }
  return sharedClient;
}
