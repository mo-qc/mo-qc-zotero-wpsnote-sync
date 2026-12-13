interface HostSurface {
  LLMForZotero?: { api?: { agent?: { runTurn?: unknown } } };
  BetterNotes?: {
    data?: { alive?: boolean; initialized?: boolean };
    api?: { editor?: { getEditorInstance?: unknown } };
  };
}

export async function inspectLiveHostCapabilities(host: HostSurface) {
  try {
    const { AddonManager } = ChromeUtils.importESModule(
      "resource://gre/modules/AddonManager.sys.mjs",
    );
    const llm = await AddonManager.getAddonByID(
      "zotero-llm@github.com.yilewang",
    );
    return inspectHostCapabilities(host, llm?.isActive === true);
  } catch {
    return inspectHostCapabilities(host, false);
  }
}

export function inspectHostCapabilities(host: HostSurface, agentActive = true) {
  const bn = host.BetterNotes;
  return {
    agent:
      agentActive &&
      typeof host.LLMForZotero?.api?.agent?.runTurn === "function",
    betterNotes: Boolean(
      bn?.data?.alive &&
      bn.data.initialized &&
      typeof bn.api?.editor?.getEditorInstance === "function",
    ),
  };
}
