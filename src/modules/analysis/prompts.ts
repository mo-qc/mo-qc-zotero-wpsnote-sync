/**
 * 「分析指令」存储：用户在设置里维护的 prompt / skill 列表。
 *
 * 每条指令是一段告诉 AI「怎么处理这篇论文」的文本，执行时和论文正文一起
 * 发给模型。分两种执行方式：
 *   - `single`：一次性把正文 + 指令发给模型，拿回 Markdown（默认，可控）
 *   - `agent` ：走 llm-for-zotero 的 runTurn，让 Agent 按指令逐步处理
 *     （能读原图、跑脚本，耗时不可控）
 *
 * 存在 Zotero.Prefs 里（JSON 字符串）。这样换机器跟 profile 一起走，
 * 也不需要单独的数据文件。
 */

export type AnalysisPromptMode = "single" | "agent";

export interface AnalysisPrompt {
  id: string;
  name: string;
  /** 指令正文，支持 {{title}} / {{authors}} / {{year}} / {{venue}} / {{body}} */
  content: string;
  mode: AnalysisPromptMode;
  /** 是否为右键快捷方式使用的默认指令 */
  isDefault?: boolean;
}

const PREF_KEY = "extensions.zotero.zoterowpsnotesync.analysisPrompts";
const DEFAULT_ID = "writing-craft";

/**
 * 预置指令。第一条是默认项——右键「AI 分析此论文」直接跑它。
 * 用户可以随时改内容、换默认、或全删了自己写。
 */
const PRESET_PROMPTS: AnalysisPrompt[] = [
  {
    id: DEFAULT_ID,
    name: "论文写作方法拆解",
    mode: "single",
    isDefault: true,
    content: [
      "你是论文写作方法分析师。请通读下面这篇论文的正文，从「可迁移的写作方法」角度拆解它，输出一份 Markdown 笔记。",
      "",
      "要求：",
      "1. 先给「核心贡献」3–5 行；",
      "2. 再按「结构安排 / 论证推进 / 语言表达 / 图表与数据呈现」四节展开，每节列 3–5 条可复用做法，每条都注明出处（章节或段落大意）；",
      "3. 最后给「可以照抄的句式/结构」清单，每条附上原文片段；",
      "4. 只写 Markdown，不要代码块包裹，不要客套话。",
      "",
      "论文题名：{{title}}",
      "作者：{{authors}}",
      "年份 / 出处：{{year}} · {{venue}}",
      "",
      "论文正文：",
      "{{body}}",
    ].join("\n"),
  },
  {
    id: "abstract-zh",
    name: "中文摘要 + 要点",
    mode: "single",
    content: [
      "请为下面这篇论文写一份中文阅读笔记，Markdown 格式：",
      "1. 中文摘要（150–200 字）；",
      "2. 研究问题与方法（列表）；",
      "3. 关键结果与数据（列表，保留原文数值）；",
      "4. 局限与可延伸方向；",
      "5. 一句话评价这篇论文最值得学的一点。",
      "",
      "论文题名：{{title}}",
      "作者：{{authors}}",
      "年份 / 出处：{{year}} · {{venue}}",
      "",
      "论文正文：",
      "{{body}}",
    ].join("\n"),
  },
  {
    id: "review-comments",
    name: "审稿意见式挑问题",
    mode: "single",
    content: [
      "请以审稿人的视角读下面这篇论文，输出一份 Markdown 审稿意见：",
      "1. Summary（2–3 句）；",
      "2. Major concerns（每条指明所在章节/图表，说明为什么是问题）；",
      "3. Minor issues（表述、图表、引用格式等）；",
      "4. Questions to authors；",
      "5. Recommendation（accept / minor / major / reject）并说明理由。",
      "",
      "论文题名：{{title}}",
      "作者：{{authors}}",
      "年份 / 出处：{{year}} · {{venue}}",
      "",
      "论文正文：",
      "{{body}}",
    ].join("\n"),
  },
  {
    id: "deep-read",
    name: "深度精读（Agent）",
    mode: "agent",
    content: [
      "请深度精读这篇论文，输出一份 Markdown 深度阅读笔记。正文已附在下方；如需核对 PDF 原文、查看原图或表格细节，可使用你可用的工具。",
      "",
      "笔记要求：",
      "1. 核心贡献（3–5 行）；",
      "2. 论证主线：按「研究问题 → 方法设计 → 关键证据 → 结论」梳理论文如何一步步说服读者；",
      "3. 最体现作者功力的 3–5 处设计（结构安排 / 论证技巧 / 语言表达 / 图表呈现），每条注明出处并说明为什么好；",
      "4. 可直接照抄的句式/结构清单，每条附原文片段；",
      "5. 局限与可延伸方向（各 2–3 条）；",
      "6. 只写 Markdown，不要代码块包裹，不要客套话。",
      "",
      "论文题名：{{title}}",
      "作者：{{authors}}",
      "年份 / 出处：{{year}} · {{venue}}",
    ].join("\n"),
  },
];

function readRaw(): string {
  try {
    return String(Zotero.Prefs.get(PREF_KEY, true) || "");
  } catch {
    return "";
  }
}

function writeRaw(value: string): void {
  Zotero.Prefs.set(PREF_KEY, value, true);
}

function normalize(
  entry: Partial<AnalysisPrompt> | null | undefined,
): AnalysisPrompt | null {
  if (!entry || typeof entry !== "object") return null;
  const name = String(entry.name || "").trim();
  const content = String(entry.content || "").trim();
  if (!name || !content) return null;
  return {
    id: String(entry.id || "") || `prompt-${Date.now().toString(36)}`,
    name,
    content,
    mode: entry.mode === "agent" ? "agent" : "single",
    ...(entry.isDefault ? { isDefault: true } : {}),
  };
}

/**
 * 读取全部指令。第一次调用会把预置项写进去，之后完全以用户保存的为准
 * （用户删光了预置项就不该再塞回来）。
 */
export function loadAnalysisPrompts(): AnalysisPrompt[] {
  const raw = readRaw();
  if (!raw) {
    writeRaw(JSON.stringify(PRESET_PROMPTS));
    return PRESET_PROMPTS.map((prompt) => ({ ...prompt }));
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    ztoolkit.log("analysis prompts: stored JSON is broken, restoring presets");
    writeRaw(JSON.stringify(PRESET_PROMPTS));
    return PRESET_PROMPTS.map((prompt) => ({ ...prompt }));
  }
  const list = Array.isArray(parsed) ? parsed : [];
  const cleaned = list
    .map((entry) => normalize(entry as AnalysisPrompt))
    .filter((entry): entry is AnalysisPrompt => entry !== null);
  // 保证只有一个默认项；没人标默认就让第一项当默认
  let sawDefault = false;
  for (const entry of cleaned) {
    if (entry.isDefault) {
      if (sawDefault) delete entry.isDefault;
      sawDefault = true;
    }
  }
  if (!sawDefault && cleaned.length) cleaned[0].isDefault = true;
  return cleaned;
}

export function saveAnalysisPrompts(prompts: AnalysisPrompt[]): void {
  writeRaw(JSON.stringify(prompts));
}

/** 右键快捷方式用的那条；列表为空时返回 null（调用方提示去设置里加） */
export function getDefaultAnalysisPrompt(): AnalysisPrompt | null {
  const list = loadAnalysisPrompts();
  return list.find((prompt) => prompt.isDefault) || list[0] || null;
}

export function getAnalysisPrompt(id: string): AnalysisPrompt | null {
  return loadAnalysisPrompts().find((prompt) => prompt.id === id) || null;
}

function persist(list: AnalysisPrompt[]): AnalysisPrompt[] {
  saveAnalysisPrompts(list);
  // 读回一次：load 会补齐「没人标默认就让第一项当默认」，直接返回 list 会漏掉
  return loadAnalysisPrompts();
}

export function upsertAnalysisPrompt(entry: AnalysisPrompt): AnalysisPrompt[] {
  const list = loadAnalysisPrompts();
  const normalized = normalize(entry);
  if (!normalized) return list;
  const index = list.findIndex((prompt) => prompt.id === normalized.id);
  if (index >= 0) list[index] = normalized;
  else list.push(normalized);
  return persist(list);
}

export function removeAnalysisPrompt(id: string): AnalysisPrompt[] {
  const list = loadAnalysisPrompts().filter((prompt) => prompt.id !== id);
  return persist(list);
}

export function setDefaultAnalysisPrompt(id: string): AnalysisPrompt[] {
  const list = loadAnalysisPrompts().map((prompt) => {
    if (prompt.id === id) return { ...prompt, isDefault: true };
    const copy = { ...prompt };
    delete copy.isDefault;
    return copy;
  });
  return persist(list);
}

/**
 * 把指令里的占位符换成这篇论文的元数据。
 * `{{body}}` 由调用方按需替换（正文可能很大，不适合先拼好再传）。
 */
export function fillAnalysisPrompt(
  content: string,
  meta: {
    title?: string;
    authors?: string;
    year?: string;
    venue?: string;
  },
): string {
  return String(content || "")
    .replace(/\{\{\s*title\s*\}\}/g, String(meta.title || "（未命名论文）"))
    .replace(/\{\{\s*authors\s*\}\}/g, String(meta.authors || "（未填作者）"))
    .replace(/\{\{\s*year\s*\}\}/g, String(meta.year || ""))
    .replace(/\{\{\s*venue\s*\}\}/g, String(meta.venue || ""));
}
