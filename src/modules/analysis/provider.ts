/**
 * 直接调用用户已配置的模型（llm-for-zotero 的 provider 配置）。
 *
 * 单轮分析走这里：一次 HTTP 请求拿回 Markdown，超时、重试、取消、token
 * 计量都由本插件掌握。Agent 模式（需要读图、跑脚本）才交给 runTurn。
 *
 * 支持 llm-for-zotero 的四种主流协议：openai_chat_compat / anthropic_messages
 * / gemini_native / ollama_native（以及 responses_api 的基础形态）。
 */

export type ProviderProtocol =
  | "openai_chat_compat"
  | "responses_api"
  | "codex_responses"
  | "anthropic_messages"
  | "gemini_native"
  | "ollama_native"
  | "web_sync";

export interface ModelConfig {
  model: string;
  apiBase: string;
  apiKey: string;
  authMode?: string;
  providerProtocol?: ProviderProtocol | string;
  modelProviderLabel?: string;
  usedFallback?: boolean;
}

export interface ChatMessage {
  role: "system" | "user" | "assistant";
  content: string;
}

export interface CompletionUsage {
  promptTokens?: number;
  completionTokens?: number;
}

export interface CompletionResult {
  text: string;
  usage: CompletionUsage;
  ms: number;
  /** provider 实际返回的模型名（代理常改写，用于日志） */
  model?: string;
}

export class ModelCallError extends Error {
  status?: number;
  code: string;
  detail?: string;

  constructor(code: string, message: string, status?: number, detail?: string) {
    super(message);
    this.name = "ModelCallError";
    this.code = code;
    this.status = status;
    this.detail = detail;
  }
}

function trimSlash(value: string): string {
  return String(value || "")
    .trim()
    .replace(/\/+$/, "");
}

/** 按协议解析出真正的请求地址。 */
export function resolveEndpoint(config: ModelConfig): string {
  const base = trimSlash(config.apiBase);
  const protocol = String(config.providerProtocol || "openai_chat_compat");
  if (!base) return "";
  if (protocol === "anthropic_messages") {
    if (/\/messages$/i.test(base)) return base;
    if (/\/v1$/i.test(base)) return `${base}/messages`;
    return `${base}/v1/messages`;
  }
  if (protocol === "gemini_native") {
    if (/\/models\/[^/]+:generateContent$/i.test(base)) return base;
    const root = /\/v1(?:beta)?$/i.test(base) ? base : `${base}/v1beta`;
    return `${root}/models/${encodeURIComponent(config.model)}:generateContent`;
  }
  if (protocol === "ollama_native") {
    const root = base.replace(/\/v1$/i, "").replace(/\/api(?:\/chat)?$/i, "");
    return `${root}/api/chat`;
  }
  if (protocol === "responses_api" || protocol === "codex_responses") {
    if (/\/responses$/i.test(base)) return base;
    if (/\/v1$/i.test(base)) return `${base}/responses`;
    return `${base}/v1/responses`;
  }
  if (/\/chat\/completions$/i.test(base)) return base;
  if (/\/v1$/i.test(base)) return `${base}/chat/completions`;
  return `${base}/v1/chat/completions`;
}

/** 构造请求体与请求头（纯函数，便于单测）。 */
export function buildProviderRequest(
  config: ModelConfig,
  messages: ChatMessage[],
  opts: { maxTokens?: number; temperature?: number } = {},
): { url: string; init: RequestInit } {
  const protocol = String(config.providerProtocol || "openai_chat_compat");
  const url = resolveEndpoint(config);
  const maxTokens = opts.maxTokens ?? 2048;
  const temperature = opts.temperature ?? 0.2;
  const headers: Record<string, string> = {
    "Content-Type": "application/json",
  };
  let body: Record<string, unknown>;

  if (protocol === "anthropic_messages") {
    headers["x-api-key"] = config.apiKey;
    headers["anthropic-version"] = "2023-06-01";
    // 浏览器的 fetch 会带 Origin，Anthropic 需要显式允许
    headers["anthropic-dangerous-direct-browser-access"] = "true";
    const system = messages
      .filter((m) => m.role === "system")
      .map((m) => m.content)
      .join("\n\n");
    body = {
      model: config.model,
      max_tokens: maxTokens,
      temperature,
      ...(system ? { system } : {}),
      messages: messages
        .filter((m) => m.role !== "system")
        .map((m) => ({ role: m.role, content: m.content })),
    };
  } else if (protocol === "gemini_native") {
    headers["x-goog-api-key"] = config.apiKey;
    const system = messages
      .filter((m) => m.role === "system")
      .map((m) => m.content)
      .join("\n\n");
    body = {
      ...(system ? { systemInstruction: { parts: [{ text: system }] } } : {}),
      contents: messages
        .filter((m) => m.role !== "system")
        .map((m) => ({
          role: m.role === "assistant" ? "model" : "user",
          parts: [{ text: m.content }],
        })),
      generationConfig: { temperature, maxOutputTokens: maxTokens },
    };
  } else if (protocol === "ollama_native") {
    body = {
      model: config.model,
      messages,
      stream: false,
      options: { temperature, num_predict: maxTokens },
    };
  } else if (protocol === "responses_api" || protocol === "codex_responses") {
    headers.Authorization = `Bearer ${config.apiKey}`;
    body = {
      model: config.model,
      input: messages.map((m) => ({
        role: m.role,
        content: [{ type: "input_text", text: m.content }],
      })),
      max_output_tokens: maxTokens,
      temperature,
    };
  } else {
    // OpenAI 兼容协议：llm-for-zotero 的 authMode="api_key" 就是 Bearer，
    // 只有显式 none / 空 key 才不加头（Azure 这类特殊网关用自定义 base 处理）。
    if (config.apiKey && config.authMode !== "none") {
      headers.Authorization = `Bearer ${config.apiKey}`;
    }
    body = {
      model: config.model,
      messages,
      temperature,
      max_tokens: maxTokens,
      stream: false,
    };
  }

  return {
    url,
    init: {
      method: "POST",
      headers,
      body: JSON.stringify(body),
    },
  };
}

function contentToText(content: unknown): string {
  if (typeof content === "string") return content;
  if (Array.isArray(content)) {
    return content
      .map((part) => {
        if (typeof part === "string") return part;
        if (part && typeof part === "object") {
          const p = part as { text?: unknown; content?: unknown };
          if (typeof p.text === "string") return p.text;
          if (typeof p.content === "string") return p.content;
        }
        return "";
      })
      .join("");
  }
  return "";
}

/** 从各家响应体里取出文本与用量（纯函数，便于单测）。 */
export function parseProviderResponse(
  config: ModelConfig,
  payload: unknown,
): { text: string; usage: CompletionUsage; model?: string } {
  const protocol = String(config.providerProtocol || "openai_chat_compat");
  const data = (payload || {}) as Record<string, any>;
  if (protocol === "anthropic_messages") {
    const blocks = Array.isArray(data.content) ? data.content : [];
    const text = blocks
      .map((block: any) =>
        block?.type === "text" ? String(block.text || "") : "",
      )
      .join("");
    return {
      text,
      usage: {
        promptTokens: data.usage?.input_tokens,
        completionTokens: data.usage?.output_tokens,
      },
      model: data.model,
    };
  }
  if (protocol === "gemini_native") {
    const candidate = data.candidates?.[0];
    const parts = candidate?.content?.parts;
    const text = Array.isArray(parts)
      ? parts.map((part: any) => String(part?.text || "")).join("")
      : "";
    return {
      text,
      usage: {
        promptTokens: data.usageMetadata?.promptTokenCount,
        completionTokens: data.usageMetadata?.candidatesTokenCount,
      },
      model: data.modelVersion,
    };
  }
  if (protocol === "ollama_native") {
    return {
      text: String(data.message?.content || ""),
      usage: {
        promptTokens: data.prompt_eval_count,
        completionTokens: data.eval_count,
      },
      model: data.model,
    };
  }
  if (protocol === "responses_api" || protocol === "codex_responses") {
    const text =
      typeof data.output_text === "string"
        ? data.output_text
        : Array.isArray(data.output)
          ? data.output
              .flatMap((item: any) => item?.content || [])
              .map((part: any) => String(part?.text || ""))
              .join("")
          : "";
    return {
      text,
      usage: {
        promptTokens: data.usage?.input_tokens,
        completionTokens: data.usage?.output_tokens,
      },
      model: data.model,
    };
  }
  const choice = data.choices?.[0];
  const message = choice?.message || {};
  let text = contentToText(message.content);
  // 少数代理把内容放在 reasoning_content 以外的自定义字段
  if (!text && typeof message.reasoning_content === "string") {
    text = "";
  }
  return {
    text,
    usage: {
      promptTokens: data.usage?.prompt_tokens,
      completionTokens: data.usage?.completion_tokens,
    },
    model: data.model,
  };
}

function getAbortControllerCtor(): typeof AbortController | null {
  try {
    const win: any = (Zotero as any).getMainWindow?.();
    return (
      win?.AbortController ||
      (typeof AbortController !== "undefined" ? AbortController : null)
    );
  } catch {
    return null;
  }
}

function sleep(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(resolve, ms);
    signal?.addEventListener(
      "abort",
      () => {
        clearTimeout(timer);
        reject(new ModelCallError("aborted", "aborted"));
      },
      { once: true },
    );
  });
}

export interface CallOptions {
  maxTokens?: number;
  temperature?: number;
  timeoutMs?: number;
  signal?: AbortSignal;
  /** 失败重试次数（429 / 5xx / 网络） */
  retries?: number;
}

/** 发起一次非流式补全请求。 */
export async function callChatModel(
  config: ModelConfig,
  messages: ChatMessage[],
  opts: CallOptions = {},
): Promise<CompletionResult> {
  const { url, init } = buildProviderRequest(config, messages, opts);
  if (!url) {
    throw new ModelCallError("no_endpoint", "模型 API 地址为空");
  }
  const timeoutMs = opts.timeoutMs ?? 180_000;
  const retries = opts.retries ?? 2;
  const startedAt = Date.now();
  let lastError: unknown = null;

  for (let attempt = 0; attempt <= retries; attempt += 1) {
    if (opts.signal?.aborted) {
      throw new ModelCallError("aborted", "已取消");
    }
    const Ctor = getAbortControllerCtor();
    const controller = Ctor ? new Ctor() : null;
    const onAbort = () => controller?.abort();
    opts.signal?.addEventListener("abort", onAbort, { once: true });
    const timer = controller
      ? setTimeout(() => controller.abort(), timeoutMs)
      : null;
    try {
      const response = await fetch(url, {
        ...init,
        ...(controller ? { signal: controller.signal } : {}),
      });
      const raw = await response.text();
      if (!response.ok) {
        const retryable =
          response.status === 429 ||
          response.status === 408 ||
          response.status >= 500;
        const failure = new ModelCallError(
          response.status === 401 || response.status === 403 ? "auth" : "http",
          `HTTP ${response.status}`,
          response.status,
          raw.slice(0, 400),
        );
        if (retryable && attempt < retries) {
          lastError = failure;
          await sleep(1200 * (attempt + 1), opts.signal);
          continue;
        }
        throw failure;
      }
      let payload: unknown;
      try {
        payload = JSON.parse(raw);
      } catch {
        throw new ModelCallError(
          "bad_json",
          "响应不是合法 JSON",
          200,
          raw.slice(0, 300),
        );
      }
      const parsed = parseProviderResponse(config, payload);
      if (!parsed.text.trim()) {
        // thinking 模型在 max_tokens 过小时会只产出 reasoning，正文为空
        throw new ModelCallError(
          "empty_content",
          "模型返回了空内容",
          200,
          raw.slice(0, 300),
        );
      }
      return {
        ...parsed,
        text: parsed.text,
        ms: Date.now() - startedAt,
      };
    } catch (error) {
      const aborted =
        (error as any)?.name === "AbortError" ||
        (error as ModelCallError)?.code === "aborted";
      if (aborted) {
        if (opts.signal?.aborted) {
          throw new ModelCallError("aborted", "已取消");
        }
        lastError = new ModelCallError(
          "timeout",
          `请求超时（${Math.round(timeoutMs / 1000)} 秒）`,
        );
      } else if (error instanceof TypeError) {
        // 原生 fetch 的断网 / DNS / 连接重置都以 TypeError 抛出，
        // 不归一化成 network 就永远进不了下面的重试分支
        lastError = new ModelCallError(
          "network",
          `网络请求失败：${(error as Error)?.message || String(error)}`,
        );
      } else {
        lastError = error;
      }
      const code = (lastError as ModelCallError)?.code;
      const retryable =
        code === "timeout" || code === "empty_content" || code === "network";
      if (retryable && attempt < retries) {
        // 指数退避 + jitter，避免网络恢复瞬间多客户端同步重试
        const backoff = Math.min(1200 * 2 ** attempt, 8000);
        await sleep(backoff + Math.floor(Math.random() * 300), opts.signal);
        continue;
      }
      throw lastError;
    } finally {
      if (timer) clearTimeout(timer);
      opts.signal?.removeEventListener("abort", onAbort);
    }
  }
  throw lastError instanceof Error
    ? lastError
    : new ModelCallError("unknown", "模型调用失败");
}

/**
 * 从模型输出里抠出 JSON。
 * 8B 级模型经常带 ```json 围栏、前后解释、尾随逗号，这里逐级降级修复，
 * 仍然失败才返回 null（由调用方按"本块分析失败"处理，不编造内容）。
 */
export function extractJson(text: string): unknown | null {
  const raw = String(text || "").trim();
  if (!raw) return null;
  const direct = tryParse(raw);
  if (direct !== undefined) return direct;

  const fenced = raw.match(/```(?:json)?\s*([\s\S]*?)```/i);
  if (fenced) {
    const parsed = tryParse(fenced[1].trim());
    if (parsed !== undefined) return parsed;
  }

  const start = raw.search(/[[{]/);
  if (start < 0) return null;
  const opener = raw[start];
  const closer = opener === "{" ? "}" : "]";
  let depth = 0;
  let inString = false;
  let escaped = false;
  for (let i = start; i < raw.length; i += 1) {
    const ch = raw[i];
    if (inString) {
      if (escaped) escaped = false;
      else if (ch === "\\") escaped = true;
      else if (ch === '"') inString = false;
      continue;
    }
    if (ch === '"') {
      inString = true;
      continue;
    }
    if (ch === opener) depth += 1;
    else if (ch === closer) {
      depth -= 1;
      if (depth === 0) {
        const candidate = raw.slice(start, i + 1);
        const parsed = tryParse(candidate) ?? tryParse(repairJson(candidate));
        if (parsed !== undefined) return parsed;
        break;
      }
    }
  }
  return null;
}

function tryParse(text: string): unknown | undefined {
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}

/** 常见修复：尾随逗号、中文引号、裸换行。 */
export function repairJson(text: string): string {
  return String(text || "")
    .replace(/[“”]/g, '"')
    .replace(/[‘’]/g, "'")
    .replace(/,\s*([}\]])/g, "$1")
    .replace(/}\s*{/g, "},{");
}

/**
 * 把 provider 返回的错误压成一句人能读的说明。
 * 上游代理常返回 {"error":{"message":"无效的令牌","type":"new_api_error"}}，
 * 直接把 JSON 甩给用户既占地方又看不出该改哪里。
 */
export function providerErrorMessage(error: unknown): string {
  const failure = error as ModelCallError;
  if (!failure) return "";
  if (failure.code === "auth") {
    return `模型密钥被拒绝（HTTP ${failure.status || "401"}）`;
  }
  const detail = String(failure.detail || "");
  if (detail) {
    try {
      const parsed = JSON.parse(detail);
      const message =
        parsed?.error?.message || parsed?.message || parsed?.error?.type;
      if (typeof message === "string" && message.trim()) {
        return `${message.trim()}（HTTP ${failure.status || "?"}）`;
      }
    } catch {
      /* 非 JSON 错误体，走下面的兜底 */
    }
  }
  return [failure.message, detail].filter(Boolean).join(" · ").slice(0, 200);
}
