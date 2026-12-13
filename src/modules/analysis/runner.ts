import { readAttachmentFingerprint } from "./evidenceFingerprint";
import type { WebSourceAnchor } from "../../types/pko";
/**
 * 单篇论文分析执行。
 *
 * 流程：取正文（MinerU Markdown 优先）→ 套用用户配置的分析指令 → 交给
 * 模型（单轮直调或 Agent runTurn）→ 拿回 Markdown。
 *
 * 不负责写笔记：写笔记是 notes.ts 的事，这样分析结果可以先预览再落盘。
 */

import {
  findPdfAttachment,
  mineruMarkdownPath,
  readPaperBody,
  type PaperBody,
} from "./paperBody";
import { fillAnalysisPrompt, type AnalysisPrompt } from "./prompts";
import { getLlmfzModelConfig, type ModelConfig } from "./modelConfig";
import { callChatModel, providerErrorMessage } from "./provider";

/** 单轮补全的输出上限；分析笔记通常 2–6k token，留足余量 */
const SINGLE_MAX_TOKENS = 8000;
const SINGLE_TIMEOUT_MS = 300_000;
/** Agent 模式上限：让 Agent 有读图、跑脚本的时间，但不让一次点击变成无限期授权 */
const AGENT_TIMEOUT_MS = 15 * 60 * 1000;
class EmptyAgentResult extends Error {}
const nextConversationKeys = new Map<string, number>();
const CLOSED_CONVERSATION =
  "Agent transcript checkpoint was skipped because the conversation is no longer writable.";

export interface AnalysisRunOptions {
  signal?: AbortSignal;
  skillId?: string;
  onProgress?: (message: string) => void;
}

export interface AnalysisUsage {
  inputTokens?: number;
  outputTokens?: number;
  contextTokens?: number;
  contextWindow?: number;
  percentage?: number;
  contextWindowIsAuthoritative?: boolean;
}

export interface AnalysisSources {
  webPages?: number;
  figures?: number;
  artifacts?: number;
}

export interface AnalysisOutcome {
  ok: boolean;
  markdown: string;
  body: PaperBody;
  elapsedMs: number;
  error?: string;
  /** 模型回退到非 lastUsed 条目时的模型名 */
  modelFallback?: string;
  quotes?: unknown[];
  webSourceAnchors?: WebSourceAnchor[];
  usage?: AnalysisUsage;
  sources?: AnalysisSources;
}

function buildUserText(
  prompt: AnalysisPrompt,
  body: PaperBody,
  item: Zotero.Item,
  includeBody = true,
): string {
  const authors = (item.getCreators?.() || [])
    .map((creator: any) => creator.lastName || creator.name || "")
    .filter(Boolean)
    .join("、");
  const filled = fillAnalysisPrompt(prompt.content, {
    title: String(item.getField("title") || ""),
    authors,
    year: String(item.getField("year") || ""),
    venue: String(
      item.getField("publicationTitle") ||
        item.getField("proceedingsTitle") ||
        "",
    ),
  });
  if (!includeBody) return filled.replace(/\{\{\s*body\s*\}\}/g, "");
  return filled.includes("{{body}}")
    ? filled.replace(/\{\{\s*body\s*\}\}/g, body.text)
    : `${filled}\n\n论文正文：\n${body.text}`;
}

/** 单轮：一次 HTTP 请求拿回 Markdown。 */
async function runSingle(
  config: ModelConfig,
  userText: string,
  options: AnalysisRunOptions,
): Promise<string> {
  const result = await callChatModel(
    config,
    [
      {
        role: "user",
        content: userText,
      },
    ],
    {
      maxTokens: SINGLE_MAX_TOKENS,
      timeoutMs: SINGLE_TIMEOUT_MS,
      ...(options.signal ? { signal: options.signal } : {}),
    },
  );
  const text = String(result.text || "").trim();
  if (!text) throw new Error("模型没有返回内容");
  // 偶尔会有代码块包裹，去掉外层围栏方便直接当笔记正文用
  return text
    .replace(/^```(?:markdown|md)?\s*\n/i, "")
    .replace(/\n```\s*$/, "")
    .trim();
}

/** Agent：走 llm-for-zotero 的 runTurn，让它按指令逐步处理。 */
async function compatibleAgentOverride(
  api: any,
): Promise<Record<string, string>> {
  if (typeof api.getCapabilities !== "function") return {};
  const config = getLlmfzModelConfig();
  if (!config || config.usedFallback || !config.model || !config.apiBase)
    return {};
  const probe = {
    conversationKey: 2166136261,
    mode: "agent",
    userText: "",
  };
  try {
    const inherited = await api.getCapabilities(probe);
    if (inherited?.toolCalls !== false) return {};
    const configured = await api.getCapabilities({
      ...probe,
      model: config.model,
      apiBase: config.apiBase,
    });
    if (configured?.toolCalls !== true) return {};
    return {
      model: config.model,
      apiBase: config.apiBase,
      apiKey: config.apiKey,
      authMode: config.authMode,
      providerProtocol: config.providerProtocol,
    };
  } catch {
    return {};
  }
}

async function runAgent(
  userText: string,
  item: Zotero.Item,
  options: AnalysisRunOptions,
): Promise<{
  markdown: string;
  quotes: unknown[];
  webSourceAnchors?: WebSourceAnchor[];
  usage?: AnalysisUsage;
  sources: AnalysisSources;
}> {
  const api = (Zotero as any).LLMForZotero?.api?.agent;
  if (!api || typeof api.runTurn !== "function") {
    throw new Error(
      "未检测到 llm-for-zotero 的 Agent 接口，无法执行 skill 类指令",
    );
  }
  const pdf = findPdfAttachment(item);
  const attachmentFingerprint = pdf && (await readAttachmentFingerprint(pdf));
  const session = `zws-analysis:${item.libraryID}:${item.id}`;
  let key = 2166136261;
  for (const char of session) {
    key = Math.imul(key ^ char.charCodeAt(0), 16777619);
  }
  const compatibilityOverride = await compatibleAgentOverride(api);
  const request = {
    conversationKey: nextConversationKeys.get(session) ?? key >>> 0,
    mode: "agent",
    userText: pdf
      ? `${userText}\n\n请先调用 paper_read，使用 mode: targeted，query 用本次分析指令中需要核实的具体论断，检索当前论文。仅在对应论断后逐字保留工具实际返回的引文标记。工具未返回引文时，省略引文标记并说明证据缺口。只返回 Markdown 草稿，不加外层代码围栏，不调用写入工具。`
      : userText,
    ...compatibilityOverride,
    ...(options.skillId ? { forcedSkillIds: [options.skillId] } : {}),
    ...(pdf
      ? {
          activePaperContext: {
            libraryID: item.libraryID,
            itemId: item.id,
            contextItemId: pdf.id,
            title: String(item.getField("title") || ""),
            mineruCacheDir: PathUtils.parent(mineruMarkdownPath(pdf.id)),
          },
        }
      : {}),
  };

  const Ctor =
    (Zotero.getMainWindow() as any)?.AbortController ||
    (globalThis as any).AbortController;
  const controller = Ctor ? new Ctor() : null;
  let timedOut = false;
  const timer = controller
    ? setTimeout(() => {
        timedOut = true;
        controller.abort();
      }, AGENT_TIMEOUT_MS)
    : null;
  const abort = () => controller?.abort();
  if (options.signal?.aborted) abort();
  if (controller && typeof options.signal?.addEventListener === "function") {
    options.signal.addEventListener("abort", abort, {
      once: true,
    });
  }

  let collected = "";
  let finalized = false;
  let quotes: unknown[] = [];
  let webSourceAnchors: WebSourceAnchor[] | undefined;
  let usage: AnalysisUsage | undefined;
  const sources: AnalysisSources = {};
  const artifacts = new Map<string, boolean>();
  let toolCalls = 0;
  try {
    const outcome = await api.runTurn(
      request,
      (event: any) => {
        try {
          if (event?.type === "confirmation_required") {
            api.resolveConfirmation?.(event.requestId, false);
            return;
          }
          if (event?.type === "tool_call") {
            toolCalls += 1;
            options.onProgress?.(`工具调用 ${toolCalls} 次…`);
            return;
          }
          if (event?.type === "message_delta" && !finalized)
            collected += String(event.text ?? "");
          if (event?.type === "message_rollback" && !finalized) {
            const length = Math.max(0, Math.trunc(Number(event.length) || 0));
            collected =
              collected.slice(0, Math.max(0, collected.length - length)) +
              String(event.text ?? "");
          }
          if (event?.type === "usage") {
            if (
              Number.isFinite(event.percentage) &&
              event.percentage >= 0 &&
              event.percentage <= 100
            )
              (usage ??= {}).percentage = event.percentage;
            for (const field of [
              "inputTokens",
              "outputTokens",
              "contextTokens",
              "contextWindow",
            ] as const) {
              const value = event[field];
              if (Number.isSafeInteger(value) && value >= 0)
                (usage ??= {})[field] = value;
            }
            if (typeof event.contextWindowIsAuthoritative === "boolean") {
              (usage ??= {}).contextWindowIsAuthoritative =
                event.contextWindowIsAuthoritative;
            }
          }
          if (event?.type === "tool_result" && Array.isArray(event.artifacts)) {
            for (const artifact of event.artifacts) {
              const key = artifact?.contentHash || artifact?.storedPath;
              if (typeof key !== "string" || !key) continue;
              artifacts.set(
                key,
                (artifact.kind === "image" && !!artifact.figureId) ||
                  artifacts.get(key) === true,
              );
            }
            sources.figures = [...artifacts.values()].filter(Boolean).length;
            sources.artifacts = artifacts.size;
          }
          if (event?.type === "final") {
            webSourceAnchors = Array.isArray(event.webSourceAnchors)
              ? event.webSourceAnchors.map((anchor: unknown) => {
                  if (
                    !anchor ||
                    typeof anchor !== "object" ||
                    Array.isArray(anchor)
                  )
                    return {
                      offset: undefined,
                      sources: [],
                    } as WebSourceAnchor;
                  const value = anchor as Record<string, unknown>;
                  return {
                    ...(Object.hasOwn(value, "offset")
                      ? { offset: value.offset }
                      : {}),
                    sources: Array.isArray(value.sources) ? value.sources : [],
                    ...(value.placement === "end" ||
                    value.placement === "inline"
                      ? { placement: value.placement }
                      : {}),
                    ...(Array.isArray(value.phrases)
                      ? {
                          phrases: value.phrases.filter(
                            (phrase): phrase is string =>
                              typeof phrase === "string",
                          ),
                        }
                      : {}),
                    ...(typeof value.id === "string" ? { id: value.id } : {}),
                  };
                })
              : undefined;
            if (Array.isArray(event.webSourceAnchors)) {
              const urls = new Set<string>();
              for (const anchor of event.webSourceAnchors) {
                if (!Array.isArray(anchor?.sources)) continue;
                for (const source of anchor.sources) {
                  if (
                    typeof source?.url === "string" &&
                    /^https?:\/\//i.test(source.url)
                  )
                    urls.add(source.url);
                }
              }
              sources.webPages = urls.size;
            }
            if (typeof event.text === "string" && event.text.trim())
              collected = event.text;
            quotes = Array.isArray(event.quoteCitations)
              ? event.quoteCitations
              : [];
            finalized = true;
          }
        } catch (error) {
          ztoolkit.log("analysis agent: event handler failed", error);
        }
      },
      controller ? { signal: controller.signal } : {},
    );
    if (options.signal?.aborted) throw new Error("Analysis cancelled");
    if (!collected.trim() && typeof outcome?.text === "string") {
      collected = outcome.text;
    }
    if (
      !finalized &&
      typeof outcome?.text === "string" &&
      collected.trim() === outcome.text.trim() &&
      Array.isArray(outcome.quoteCitations)
    ) {
      quotes = outcome.quoteCitations;
    }
  } catch (error) {
    if (options.signal?.aborted) throw new Error("Analysis cancelled");
    if (!timedOut) {
      if ((error as Error)?.message === CLOSED_CONVERSATION) {
        if (
          (nextConversationKeys.get(session) ?? key >>> 0) ===
          request.conversationKey
        ) {
          nextConversationKeys.set(
            session,
            (request.conversationKey + 1) >>> 0,
          );
        }
        throw new Error("宿主研读会话已关闭，请重试以开启新会话。");
      }
      throw error;
    }
  } finally {
    if (timer) clearTimeout(timer);
    options.signal?.removeEventListener?.("abort", abort);
  }
  if (timedOut) {
    throw new Error(`Agent 研读超时（${AGENT_TIMEOUT_MS / 60_000} 分钟）`);
  }

  const text = collected.trim();
  if (!text) throw new EmptyAgentResult("Agent 没有产出可用文本");
  if (pdf && attachmentFingerprint) {
    quotes = quotes.map((entry) => {
      if (!entry || typeof entry !== "object") return entry;
      const quote = entry as Record<string, unknown>;
      if (
        quote.contextItemId !== pdf.id ||
        (quote.itemId != null && quote.itemId !== item.id)
      )
        return entry;
      return { ...quote, attachmentFingerprint };
    });
  }
  return {
    markdown: text,
    quotes,
    sources,
    ...(webSourceAnchors ? { webSourceAnchors } : {}),
    ...(usage ? { usage } : {}),
  };
}

/**
 * 跑一篇分析。只产出 Markdown，不落盘——调用方决定是预览、写笔记还是丢弃。
 */
export async function runAnalysis(
  item: Zotero.Item,
  prompt: AnalysisPrompt,
  options: AnalysisRunOptions = {},
): Promise<AnalysisOutcome> {
  const startedAt = Date.now();
  if (options.signal?.aborted) {
    return {
      ok: false,
      markdown: "",
      body: {
        kind: "abstract",
        text: "",
        pages: 0,
        attachmentId: null,
        attachmentName: "",
      },
      elapsedMs: 0,
      error: "Analysis cancelled",
    };
  }
  if (
    prompt.mode === "agent" &&
    typeof (Zotero as any).LLMForZotero?.api?.agent?.runTurn === "function"
  ) {
    const body: PaperBody = {
      kind: "agent-context",
      text: "",
      pages: 0,
      attachmentId: null,
      attachmentName: "",
    };
    try {
      const instruction = buildUserText(prompt, body, item, false);
      const result = await runAgent(instruction, item, options);
      return { ok: true, ...result, body, elapsedMs: Date.now() - startedAt };
    } catch (error: any) {
      if (!(error instanceof EmptyAgentResult) || options.signal?.aborted) {
        return {
          ok: false,
          markdown: "",
          body,
          elapsedMs: Date.now() - startedAt,
          error: String(error?.message || error),
        };
      }
      options.onProgress?.("Agent 未返回正文，改用单轮分析。");
    }
  } else if (prompt.mode === "agent") {
    options.onProgress?.("Agent 不可用，改用单轮分析。");
  }
  const config = getLlmfzModelConfig();
  if (!config) {
    return {
      ok: false,
      markdown: "",
      body: {
        kind: "abstract",
        text: "",
        pages: 0,
        attachmentId: null,
        attachmentName: "",
      },
      elapsedMs: Date.now() - startedAt,
      error: "llm-for-zotero 未配置可用模型，请先在其设置中选择模型",
    };
  }

  let body: PaperBody;
  try {
    options.onProgress?.("读取正文…");
    body = await readPaperBody(item);
  } catch (error: any) {
    return {
      ok: false,
      markdown: "",
      body: {
        kind: "abstract",
        text: "",
        pages: 0,
        attachmentId: null,
        attachmentName: "",
      },
      elapsedMs: Date.now() - startedAt,
      error: String(error?.message || error),
    };
  }

  const userText = buildUserText(prompt, body, item);
  try {
    if (options.signal?.aborted) throw new Error("Analysis cancelled");
    options.onProgress?.("模型分析中…");
    const markdown = await runSingle(config, userText, options);
    return {
      ok: true,
      markdown,
      body,
      elapsedMs: Date.now() - startedAt,
      ...(config.usedFallback ? { modelFallback: config.model } : {}),
    };
  } catch (error: any) {
    return {
      ok: false,
      markdown: "",
      body,
      elapsedMs: Date.now() - startedAt,
      error: providerErrorMessage(error) || String(error?.message || error),
    };
  }
}
