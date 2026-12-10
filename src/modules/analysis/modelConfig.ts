/**
 * 从 llm-for-zotero 的配置里读出当前可用模型。
 *
 * 新链路的「单轮直调」直接走用户在 llm-for-zotero 里配好的模型，不另立
 * 一套 key 配置——两处配置同一份，换模型时不用改两个地方。
 */

const LLMFZ_PREFIX = "extensions.zotero.llmforzotero";

export interface ModelConfig {
  model: string;
  apiBase: string;
  apiKey: string;
  authMode: string;
  providerProtocol: string;
  modelProviderLabel?: string;
  /** lastUsed 条目不可用、退回首个有 key 的模型时为 true */
  usedFallback?: boolean;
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
): ModelConfig | null {
  if (!groupsJson) return null;
  let groups: ProviderGroup[];
  try {
    groups = JSON.parse(groupsJson);
  } catch {
    return null;
  }
  if (!Array.isArray(groups)) return null;
  const build = (
    g: ProviderGroup,
    model: string,
    usedFallback = false,
  ): ModelConfig | null => {
    if (!g.apiKey || !model) return null;
    return {
      model,
      apiBase: g.apiBase || "",
      apiKey: g.apiKey,
      authMode: g.authMode || "api_key",
      providerProtocol: g.providerProtocol || "openai_chat_compat",
      modelProviderLabel: g.label || g.name || undefined,
      ...(usedFallback ? { usedFallback: true } : {}),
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
  // 无 last-used 标记时，唯一可用配置是确定选择；多个候选才算回退。
  const candidates = groups.flatMap((g) =>
    (g.models || [])
      .map((m) => (m?.model ? build(g, m.model) : null))
      .filter((cfg): cfg is ModelConfig => cfg !== null),
  );
  if (candidates.length === 1) return candidates[0];
  if (candidates.length > 1) return { ...candidates[0], usedFallback: true };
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
export function getLlmfzModelConfig(): ModelConfig | null {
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
