/**
 * 通过 llm-for-zotero 的开放接口（`Zotero.LLMForZotero.api.agent.runTurn`）
 * 在 Zotero 内直接执行论文拆解任务。
 *
 * request 结构对齐对方 bundle 的 `buildAgentRuntimeRequest` 输出：
 * - `conversationKey = item.id`：与该论文的正常聊天共用 key，拆解对话可在
 *   对方面板的历史中回看；
 * - 模型配置从对方 prefs `modelProviderGroups` + `lastUsedModelEntryId` 解析
 *   （等价其 UI 选中的当前模型条目），runTurn 直接消费这些字段；
 * - `onEvent` 收到 `confirmation_required` 时自动批准：用户点击右键菜单
 *   即视为对本次任务写入（子笔记等）的授权，否则无人弹确认卡会挂死。
 */

import { getString } from "../utils/locale";
import { ensurePaperSkill } from "./paperSkill";
import { getSelectedItems } from "./zoteroItem";

const LLMFZ_PREFIX = "extensions.zotero.llmforzotero";

export interface LlmfzModelConfig {
  model: string;
  apiBase: string;
  apiKey: string;
  authMode: string;
  providerProtocol: string;
  modelProviderLabel?: string;
}

interface ProviderGroup {
  id?: string;
  label?: string;
  name?: string;
  apiBase?: string;
  apiKey?: string;
  authMode?: string;
  providerProtocol?: string;
  models?: Array<{ id?: string; model?: string }>;
}

/** 从 modelProviderGroups JSON 中解析 lastUsed 条目（纯函数，可单测）。 */
export function resolveModelConfigFromGroups(
  groupsJson: string | null | undefined,
  lastEntryId: string | null | undefined,
): LlmfzModelConfig | null {
  if (!groupsJson) return null;
  let groups: ProviderGroup[];
  try {
    groups = JSON.parse(groupsJson);
  } catch {
    return null;
  }
  if (!Array.isArray(groups)) return null;
  const build = (g: ProviderGroup, model: string): LlmfzModelConfig | null => {
    if (!g.apiKey || !model) return null;
    return {
      model,
      apiBase: g.apiBase || "",
      apiKey: g.apiKey,
      authMode: g.authMode || "api_key",
      providerProtocol: g.providerProtocol || "openai_chat_compat",
      modelProviderLabel: g.label || g.name || undefined,
    };
  };
  if (lastEntryId) {
    for (const g of groups) {
      const m = (g.models || []).find((x) => x.id === lastEntryId);
      if (m?.model) {
        const cfg = build(g, m.model);
        if (cfg) return cfg;
      }
    }
  }
  // 兜底：第一个配了 key 的 provider 的第一个模型
  for (const g of groups) {
    const m = (g.models || [])[0];
    if (m?.model) {
      const cfg = build(g, m.model);
      if (cfg) return cfg;
    }
  }
  return null;
}

function readLlmfzPref(key: string): unknown {
  try {
    return Zotero.Prefs.get(`${LLMFZ_PREFIX}.${key}`, true);
  } catch {
    return undefined;
  }
}

/** 解析 llm-for-zotero 当前可用模型（groups 优先，单模型 prefs 兜底）。 */
export function getLlmfzModelConfig(): LlmfzModelConfig | null {
  const cfg = resolveModelConfigFromGroups(
    readLlmfzPref("modelProviderGroups") as string | undefined,
    readLlmfzPref("lastUsedModelEntryId") as string | undefined,
  );
  if (cfg) return cfg;
  const model = String(readLlmfzPref("model") || "").trim();
  const apiKey = String(readLlmfzPref("apiKey") || "").trim();
  if (model && apiKey) {
    return {
      model,
      apiBase: String(readLlmfzPref("apiBase") || "").trim(),
      apiKey,
      authMode: "api_key",
      providerProtocol: "openai_chat_compat",
    };
  }
  return null;
}

/** 面向 Zotero 内嵌 agent 的拆解指令（论文由 activeItemId 关联，无需链接）。 */
export function buildLlmDeconstructPrompt(item: Zotero.Item): string {
  const title = String(item.getField("title") || item.key);
  return [
    `请先 load_skill('paper-deconstruction')，严格按其 SKILL.md 流程对《${title}》`,
    "执行完整四层拆解（结构、逻辑、语言、细节），中文讲解，并按其 references/library.md",
    "完成素材入库（素材库目录用 file_io 写 record.json，索引可用 run_command 跑 scripts/library.py）。",
    "",
    "交付：",
    "1. 完整拆解报告用 note_write 写为本条目的子笔记（标题：[PaperNote] + 题名）；",
    "2. note_write 只允许传 mode:'create'、targetItemId（本条目 id）、content；",
    "   严禁传 collections、target、targetNoteId——传 collections 会把笔记建成独立笔记而非子笔记；",
    "3. 写回子笔记即可，无需同步——WPS/Craft 同步由我的另一个插件处理。",
    "",
    "若 load_skill 找不到 paper-deconstruction（skill 尚未注册），按以下简要结构直接执行：",
    "① 结构拆解（标题树/段落边界/篇幅比例）② 逻辑拆解（逐段功能/段间关系/论证线）",
    "③ 语言拆解（引入/发现/转折/收尾四类句式）④ 细节拆解（原表原图/引用嵌入/排版）",
    "⑤ 素材记录（可复用元素及其适用条件）。",
  ].join("\n");
}

function progressWindow() {
  return new ztoolkit.ProgressWindow(addon.data.config.addonName, {
    closeOnClick: true,
    closeTime: 6000,
  });
}

/** 常驻单行进度窗：拆解全程实时更新，结束后定时自动关闭。 */
function liveProgressWindow(headline: string) {
  const popup = new ztoolkit.ProgressWindow(addon.data.config.addonName, {
    closeOnClick: false,
    closeTime: -1,
  });
  popup.createLine({ text: headline, type: "default" });
  popup.show(-1);
  return popup;
}

function getAgentApi(): any | null {
  const api = (Zotero as any).LLMForZotero?.api?.agent;
  return api && typeof api.runTurn === "function" ? api : null;
}

// ── 路径 A：在 llm-for-zotero 独立窗口中发起（原生实时进度流） ──────────────

function findStandaloneChatWindow(): Window | null {
  try {
    const en = Services.wm.getEnumerator(null);
    while (en.hasMoreElements()) {
      const w = en.getNext();
      try {
        if (
          String(w.document?.documentElement?.id) ===
          "llmforzotero-standalone-chat"
        ) {
          return w as unknown as Window;
        }
      } catch {
        /* 窗口可能正在关闭 */
      }
    }
  } catch {
    /* window mediator 不可用 */
  }
  return null;
}

/** 打开独立窗并聚焦选中条目的论文对话（等价其 Cmd+Shift+L 快捷键）。 */
async function openStandaloneForItem(
  item: Zotero.Item,
): Promise<Window | null> {
  const win = Zotero.getMainWindow();
  try {
    await Zotero.getActiveZoteroPane()?.selectItem(item.id);
  } catch (e) {
    ztoolkit.log("llm-deconstruct selectItem failed", e);
  }
  const keyEl = win.document.getElementById("llmforzotero-key-standalone");
  if (!keyEl) return null;
  keyEl.dispatchEvent(new win.CustomEvent("command", { bubbles: true }));
  for (let i = 0; i < 28; i++) {
    await new Promise((r) => setTimeout(r, 250));
    const chatWin = findStandaloneChatWindow();
    if (chatWin) return chatWin;
  }
  return null;
}

/** 向窗口输入框填入 prompt 并点击发送（React 受控组件用原生 setter）。 */
async function fillAndSend(chatWin: Window, prompt: string): Promise<boolean> {
  const doc = chatWin.document;
  const ta = doc.querySelector("textarea.llm-input") as
    | HTMLTextAreaElement
    | null;
  if (!ta) return false;
  const proto = Object.getOwnPropertyDescriptor(
    chatWin.HTMLTextAreaElement.prototype,
    "value",
  );
  if (!proto?.set) return false;
  proto.set.call(ta, prompt);
  ta.dispatchEvent(new chatWin.Event("input", { bubbles: true }));
  await new Promise((r) => setTimeout(r, 500));
  const sendBtn = doc.querySelector(
    "button.llm-send-btn[aria-label='发送']",
  ) as HTMLButtonElement | null;
  if (!sendBtn || sendBtn.disabled) return false;
  sendBtn.click();
  return true;
}

/** 等待当前 agent run 结束（多篇串行时避免并发冲突），超时返回 false。 */
async function waitForAgentRunIdle(timeoutMs: number): Promise<boolean> {
  const deadline = Date.now() + timeoutMs;
  await new Promise((r) => setTimeout(r, 4000));
  while (Date.now() < deadline) {
    try {
      const rows = await Zotero.DB.queryAsync(
        "SELECT status FROM llm_for_zotero_agent_runs ORDER BY created_at DESC, rowid DESC LIMIT 1",
      );
      if (rows?.length && String(rows[0].status) !== "running") return true;
    } catch (e) {
      ztoolkit.log("llm-deconstruct waitForIdle error", e);
      return false;
    }
    await new Promise((r) => setTimeout(r, 3000));
  }
  return false;
}

/**
 * 优先在 llm-for-zotero 独立窗口中发起拆解：它的 UI 展示原生实时进度
 * （Working 计时、执行步骤、任务进度面板）。返回 false 表示窗口路径不可用。
 */
async function deconstructViaStandaloneWindow(
  items: Zotero.Item[],
): Promise<boolean> {
  const chatWin = await openStandaloneForItem(items[0]);
  if (!chatWin) return false;
  for (let i = 0; i < items.length; i++) {
    const item = items[i];
    if (i > 0) {
      const win = Zotero.getMainWindow();
      try {
        await Zotero.getActiveZoteroPane()?.selectItem(item.id);
      } catch (e) {
        ztoolkit.log("llm-deconstruct selectItem failed", e);
      }
      const keyEl = win.document.getElementById("llmforzotero-key-standalone");
      keyEl?.dispatchEvent(new win.CustomEvent("command", { bubbles: true }));
      await new Promise((r) => setTimeout(r, 1200));
    }
    const sent = await fillAndSend(chatWin, buildLlmDeconstructPrompt(item));
    if (!sent) {
      if (i === 0) return false;
      ztoolkit.log("llm-deconstruct fillAndSend failed for item", item.id);
      break;
    }
    if (i < items.length - 1) {
      const idle = await waitForAgentRunIdle(15 * 60 * 1000);
      if (!idle) break;
    }
  }
  progressWindow()
    .createLine({
      text: getString("deconstruct-llm-in-window", {
        args: { n: items.length },
      }),
      type: "success",
    })
    .show(3000);
  return true;
}

async function runOne(
  api: any,
  item: Zotero.Item,
  popup: ReturnType<typeof liveProgressWindow>,
): Promise<string> {
  const modelCfg = getLlmfzModelConfig();
  const title = String(item.getField("title") || item.key).slice(0, 40);
  if (!modelCfg) {
    popup.changeLine({
      text: getString("deconstruct-llm-no-model"),
      type: "error",
    });
    popup.startCloseTimer(6000);
    return "no-model";
  }
  const request = {
    conversationKey: item.id,
    mode: "agent",
    conversationKind: "paper",
    userText: buildLlmDeconstructPrompt(item),
    activeItemId: item.id,
    item,
    libraryID: item.libraryID,
    history: [] as unknown[],
    ...modelCfg,
    metadata: { sourceMessageTimestamp: Date.now() },
  };
  popup.changeLine({
    text: getString("deconstruct-llm-running", { args: { title } }),
    type: "default",
  });
  let toolCalls = 0;
  let lastThinkAt = 0;
  let thinkBuf = "";
  try {
    const outcome = await api.runTurn(request, (event: any) => {
      try {
        if (event?.type === "confirmation_required") {
          ztoolkit.log(
            "llm-deconstruct auto-approve",
            event.requestId,
            JSON.stringify(event.action || {}).slice(0, 200),
          );
          api.resolveConfirmation(event.requestId, true);
          popup.changeLine({
            text: getString("deconstruct-llm-progress-approve"),
            type: "default",
          });
        } else if (event?.type === "tool_call") {
          toolCalls += 1;
          popup.changeLine({
            text: getString("deconstruct-llm-progress-tool", {
              args: {
                name: String(event.toolLabel || event.name || "tool"),
                n: toolCalls,
              },
            }),
            type: "default",
          });
        } else if (event?.type === "agent_stage") {
          const label = String(event.toolLabel || event.stage || "").trim();
          if (label) {
            popup.changeLine({
              text: getString("deconstruct-llm-progress-stage", {
                args: { stage: label },
              }),
              type: "default",
            });
          }
        } else if (
          event?.type === "reasoning" ||
          event?.type === "message_delta"
        ) {
          const chunk = String(event.text || "");
          if (chunk) {
            thinkBuf = (thinkBuf + chunk).slice(-160);
            const now = Date.now();
            if (now - lastThinkAt > 1200) {
              lastThinkAt = now;
              popup.changeLine({
                text: getString("deconstruct-llm-progress-think", {
                  args: { text: thinkBuf.slice(0, 100) },
                }),
                type: "default",
              });
            }
          }
        } else if (event?.type === "status") {
          const msg = String(event.message || event.status || "").trim();
          if (msg) {
            popup.changeLine({ text: msg, type: "default" });
          }
        }
      } catch (e) {
        ztoolkit.log("llm-deconstruct onEvent error", e);
      }
    });
    const kind = String(outcome?.kind || "");
    if (
      kind === "completed" ||
      kind === "done" ||
      kind === "completed_with_exceptions"
    ) {
      popup.changeLine({
        text: getString("deconstruct-llm-done", { args: { title } }),
        type: "success",
      });
      popup.startCloseTimer(6000);
      return "done";
    }
    if (kind === "fallback") {
      popup.changeLine({
        text: getString("deconstruct-llm-fallback", {
          args: { reason: String(outcome?.reason || "").slice(0, 120) },
        }),
        type: "warning",
      });
      popup.startCloseTimer(8000);
      return "fallback";
    }
    popup.changeLine({
      text: getString("deconstruct-llm-failed", {
        args: { error: kind || JSON.stringify(outcome || {}).slice(0, 120) },
      }),
      type: "error",
    });
    popup.startCloseTimer(8000);
    return "failed";
  } catch (e: any) {
    popup.changeLine({
      text: getString("deconstruct-llm-failed", {
        args: { error: String(e?.message || e).slice(0, 160) },
      }),
      type: "error",
    });
    popup.startCloseTimer(8000);
    ztoolkit.log("llm-deconstruct failed", e);
    return "error";
  }
}

/** 对当前选中条目逐篇串行执行 LLM 拆解（fire-and-forget，由菜单调用）。 */
export async function deconstructSelectionWithLlmfz(): Promise<void> {
  const items = getSelectedItems();
  if (!items.length) {
    progressWindow()
      .createLine({ text: getString("deconstruct-no-selection"), type: "fail" })
      .show();
    return;
  }
  // 幂等保障：skill 未注册时先自动注册（首次使用零配置）
  try {
    const installed = await ensurePaperSkill();
    if (installed?.ok) {
      ztoolkit.log("paper-deconstruction skill auto-installed", installed.path);
    }
  } catch (e) {
    ztoolkit.log("ensurePaperSkill failed", e);
  }
  // 首选：llm-for-zotero 独立窗口（原生实时进度流）
  try {
    const viaWindow = await deconstructViaStandaloneWindow(items);
    if (viaWindow) return;
    ztoolkit.log(
      "llm-deconstruct standalone window unavailable, fallback to runTurn",
    );
  } catch (e) {
    ztoolkit.log("llm-deconstruct standalone path error", e);
  }
  // 兜底：后台 runTurn + 自建进度窗
  const api = getAgentApi();
  if (!api) {
    progressWindow()
      .createLine({
        text: getString("deconstruct-llm-no-plugin"),
        type: "error",
      })
      .show();
    return;
  }
  const popup = liveProgressWindow(
    getString("deconstruct-llm-queue", { args: { n: items.length } }),
  );
  for (const item of items) {
    await runOne(api, item, popup);
  }
}
