/**
 * 单篇论文分析执行。
 *
 * 流程：取正文（MinerU Markdown 优先）→ 套用用户配置的分析指令 → 交给
 * 模型（单轮直调或 Agent runTurn）→ 拿回 Markdown。
 *
 * 不负责写笔记：写笔记是 notes.ts 的事，这样分析结果可以先预览再落盘。
 */

import { readPaperBody, type PaperBody } from "./paperBody";
import { fillAnalysisPrompt, type AnalysisPrompt } from "./prompts";
import { getLlmfzModelConfig, type ModelConfig } from "./modelConfig";
import { callChatModel, providerErrorMessage } from "./provider";

/** 单轮补全的输出上限；分析笔记通常 2–6k token，留足余量 */
const SINGLE_MAX_TOKENS = 8000;
const SINGLE_TIMEOUT_MS = 300_000;
/** Agent 模式上限：让 Agent 有读图、跑脚本的时间，但不让一次点击变成无限期授权 */
const AGENT_TIMEOUT_MS = 15 * 60 * 1000;

export interface AnalysisRunOptions {
  signal?: AbortSignal;
  onProgress?: (message: string) => void;
}

export interface AnalysisOutcome {
  ok: boolean;
  markdown: string;
  body: PaperBody;
  elapsedMs: number;
  error?: string;
  /** 模型回退到非 lastUsed 条目时的模型名 */
  modelFallback?: string;
}

export function analysisModelConfig(): ModelConfig | null {
  return getLlmfzModelConfig();
}

function buildUserText(
  prompt: AnalysisPrompt,
  body: PaperBody,
  item: Zotero.Item,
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
async function runAgent(
  config: ModelConfig,
  userText: string,
  item: Zotero.Item,
  options: AnalysisRunOptions,
): Promise<string> {
  const api = (Zotero as any).LLMForZotero?.api?.agent;
  if (!api || typeof api.runTurn !== "function") {
    throw new Error(
      "未检测到 llm-for-zotero 的 Agent 接口，无法执行 skill 类指令",
    );
  }
  const request = {
    conversationKey: `wps-analysis-${item.id}`,
    mode: "agent",
    conversationKind: "paper",
    userText,
    activeItemId: item.id,
    item,
    libraryID: item.libraryID,
    history: [] as unknown[],
    model: config.model,
    apiBase: config.apiBase,
    apiKey: config.apiKey,
    authMode: config.authMode,
    providerProtocol: config.providerProtocol,
    metadata: { sourceMessageTimestamp: Date.now() },
  };

  const Ctor =
    (Zotero.getMainWindow() as any)?.AbortController ||
    (globalThis as any).AbortController;
  const controller = Ctor ? new Ctor() : null;
  const timer = controller
    ? setTimeout(() => controller.abort(), AGENT_TIMEOUT_MS)
    : null;
  if (controller && options.signal) {
    options.signal.addEventListener("abort", () => controller.abort(), {
      once: true,
    });
  }

  const collected: string[] = [];
  let toolCalls = 0;
  try {
    const outcome = await api.runTurn(
      request,
      (event: any) => {
        try {
          if (event?.type === "confirmation_required") {
            // 用户选了 Agent 模式 = 授权它在本篇论文范围内调用工具；
            // 这里一律放行，否则每一步都要弹确认卡。
            api.resolveConfirmation?.(event.requestId, true);
            return;
          }
          if (event?.type === "tool_call") {
            toolCalls += 1;
            options.onProgress?.(`工具调用 ${toolCalls} 次…`);
            return;
          }
          if (event?.type === "thinking" || event?.type === "text") {
            const text = String(event?.text || "").trim();
            if (text) collected.push(text);
          }
        } catch (error) {
          ztoolkit.log("analysis agent: event handler failed", error);
        }
      },
      controller ? { signal: controller.signal } : {},
    );
    if (outcome?.text) collected.push(String(outcome.text));
  } finally {
    if (timer) clearTimeout(timer);
  }

  const text = collected.join("\n\n").trim();
  if (!text) throw new Error("Agent 没有产出可用文本");
  return text;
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
    options.onProgress?.(
      prompt.mode === "agent" ? "交给 Agent 处理…" : "模型分析中…",
    );
    const markdown =
      prompt.mode === "agent"
        ? await runAgent(config, userText, item, options)
        : await runSingle(config, userText, options);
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
