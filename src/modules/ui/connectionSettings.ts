import { config } from "../../../package.json";
import { getString } from "../../utils/locale";
import {
  getApiKey,
  getCraftApiToken,
  getCraftConfig,
  getMcpConfig,
  getPref,
  getSyncTargets,
  hasSyncConnection,
  parseMcpConfigJson,
  setApiKey,
  setCraftApiToken,
  setPref,
} from "../../utils/prefs";
import { CraftClient, type CraftFolder } from "../craftClient";
import { McpError, WpsMcpClient } from "../wpsMcpClient";
import {
  canWriteCraft,
  probeCraftBoundary,
  recordCraftCapability,
  type CraftCapabilityState,
} from "../pko/craftProbe";
import { createCapabilityProbe } from "./capabilityProbe";
import { createAbortController } from "./shared";

const XUL_NS = "http://www.mozilla.org/keymaster/gatekeeper/there.is.only.xul";

/** XUL button 文案在 label 属性，HTML button 在 textContent */
function getButtonLabel(el: Element): string {
  return el.namespaceURI === XUL_NS
    ? el.getAttribute("label") || ""
    : el.textContent || "";
}
function setButtonLabel(el: Element, text: string): void {
  if (el.namespaceURI === XUL_NS) el.setAttribute("label", text);
  else el.textContent = text;
}

/** MCP 接口类型展示名（本地 / 云端）；懒求值 */
function mcpKindLabel(interfaceType: string | undefined): string {
  return interfaceType === "local"
    ? getString("pref-test-local")
    : getString("pref-test-cloud");
}

const craftCapabilityLabels = {
  connected: "pref-craft-probe-connected",
  partial: "pref-craft-probe-partial",
  blocked: "pref-craft-probe-blocked",
  token_invalid: "pref-craft-probe-token-invalid",
  rate_limited: "pref-craft-probe-rate-limited",
  unreachable: "pref-craft-probe-unreachable",
} as const satisfies Record<CraftCapabilityState, string>;

export function bindConnectionSettings(doc: Document): void {
  const wpsProbe = createCapabilityProbe(() => {});
  const craftProbe = createCapabilityProbe(() => {});

  const wpsSource = doc.getElementById(
    "zws-wps-connection-source",
  ) as HTMLSelectElement | null;
  const wpsKey = doc.getElementById(
    "zws-wps-access-key",
  ) as HTMLInputElement | null;
  const paintWpsSource = () => {
    if (!wpsSource || !wpsKey) return;
    const source = getPref("wpsConnectionSource");
    const official =
      source === "official" ||
      (!source &&
        !getPref("mcpConfigJson") &&
        getMcpConfig().interfaceType === "cloud");
    wpsSource.value = official ? "official" : "custom";
    doc
      .getElementById("zws-wps-key-fields")
      ?.toggleAttribute("hidden", !official);
    doc
      .getElementById("zws-wps-custom-fields")
      ?.toggleAttribute("hidden", official);
  };
  if (wpsKey) wpsKey.value = getApiKey();
  paintWpsSource();
  wpsSource?.addEventListener("change", () => {
    setPref("wpsConnectionSource", wpsSource.value);
    paintWpsSource();
  });
  wpsKey?.addEventListener("change", () => {
    setApiKey(wpsKey.value);
    setPref("wpsConnectionSource", "official");
  });
  const mcpConfigInput = doc.getElementById(
    `zotero-prefpane-${config.addonRef}-mcpConfigJson`,
  ) as HTMLTextAreaElement | null;
  const mcpConfigStatus = doc.getElementById(
    `zotero-prefpane-${config.addonRef}-mcpConfigStatus`,
  ) as HTMLParagraphElement | null;
  const mcpTestBtn = doc.getElementById(
    `zotero-prefpane-${config.addonRef}-mcpTestBtn`,
  ) as HTMLButtonElement | null;
  const mcpTestResult = doc.getElementById(
    `zotero-prefpane-${config.addonRef}-mcpTestResult`,
  ) as HTMLSpanElement | null;

  const refreshMcpStatus = () => {
    if (mcpConfigInput && mcpConfigStatus) {
      updateMcpConfigStatus(mcpConfigInput, mcpConfigStatus);
    }
  };
  refreshMcpStatus();
  // preference 属性回填 textarea 是异步的，回填后再刷一次状态
  setTimeout(refreshMcpStatus, 200);

  // MCP JSON 配置实时校验与状态提示
  if (mcpConfigInput && mcpConfigStatus) {
    mcpConfigInput.addEventListener("input", () => {
      setPref("mcpConfigJson", mcpConfigInput.value);
      updateMcpConfigStatus(mcpConfigInput, mcpConfigStatus);
    });
    mcpConfigInput.addEventListener("change", () => {
      updateMcpConfigStatus(mcpConfigInput, mcpConfigStatus);
    });
  }

  // 验证当前 JSON；尚未填写时兼容已保存的旧版本连接。
  if (mcpTestBtn && mcpTestResult) {
    const btnLabel =
      getButtonLabel(mcpTestBtn) || getString("pref-test-verify");
    mcpTestBtn.addEventListener("command", async () => {
      const official = wpsSource?.value === "official";
      const json = mcpConfigInput?.value.trim() || "";
      if (official && wpsKey) {
        setApiKey(wpsKey.value);
        setPref("wpsConnectionSource", "official");
      } else {
        setPref("mcpConfigJson", json);
        setPref("wpsConnectionSource", "custom");
      }
      const parsed =
        !official && json ? parseMcpConfigJson(json) : getMcpConfig();
      const result = wpsProbe.begin();
      if (!parsed || !parsed.apiKey) {
        result("failed");
        mcpTestResult.className = "zws-mcp-test-result error";
        mcpTestResult.textContent = official
          ? getString("pref-wps-key-required")
          : json
            ? getString("pref-test-json-invalid")
            : getString("pref-test-json-empty");
        return;
      }
      mcpTestBtn.disabled = true;
      setButtonLabel(mcpTestBtn, getString("pref-test-testing"));
      mcpTestResult.className = "zws-mcp-test-result pending";
      mcpTestResult.textContent = getString("pref-cap-checking");
      try {
        const client = new WpsMcpClient({
          ...parsed,
          timeout: 15000,
          retries: 0,
        });
        await client.listNotesPage({ limit: 1, page: 1, pageSize: 1 });
        if (!result("ready")) return;
        mcpTestResult.className = "zws-mcp-test-result ok";
        mcpTestResult.textContent = getString("pref-wps-read-verified");
      } catch (error) {
        if (!result("failed")) return;
        mcpTestResult.className = "zws-mcp-test-result error";
        mcpTestResult.textContent = getString(
          error instanceof McpError && [401, 403].includes(Number(error.code))
            ? "pref-wps-access-denied"
            : "pref-cap-failed",
        );
      } finally {
        mcpTestBtn.disabled = false;
        setButtonLabel(mcpTestBtn, btnLabel);
      }
    });
  }

  const invalidateWps = () => {
    wpsProbe.invalidate();
    if (mcpTestResult) mcpTestResult.textContent = "";
  };
  for (const field of [mcpConfigInput, wpsSource, wpsKey]) {
    for (const event of ["input", "change", "command", "syncfrompreference"])
      field?.addEventListener(event, invalidateWps);
  }

  // Craft 连接：token 即时加密存储+ 连接测试
  const craftTokenInput = doc.getElementById(
    `zotero-prefpane-${config.addonRef}-craftApiToken`,
  ) as HTMLInputElement | null;
  const craftTestBtn = doc.getElementById(
    `zotero-prefpane-${config.addonRef}-craftTestBtn`,
  ) as HTMLButtonElement | null;
  const craftTestResult = doc.getElementById(
    `zotero-prefpane-${config.addonRef}-craftTestResult`,
  ) as HTMLSpanElement | null;
  const craftLinkInput = doc.getElementById(
    `zotero-prefpane-${config.addonRef}-craftApiLink`,
  ) as HTMLInputElement | null;
  let craftValidation: AbortController | undefined;
  doc.defaultView?.addEventListener("unload", () => craftValidation?.abort(), {
    once: true,
  });
  const invalidateCraft = () => {
    craftValidation?.abort();
    craftProbe.invalidate();
    if (getPref("craftCapability")) setPref("craftCapability", "");
    if (craftTestResult) {
      craftTestResult.textContent = "";
      craftTestResult.removeAttribute("data-probe-state");
    }
  };
  for (const field of [craftTokenInput, craftLinkInput]) {
    for (const event of ["input", "change", "syncfrompreference"])
      field?.addEventListener(event, invalidateCraft);
  }
  if (craftTokenInput) {
    craftTokenInput.value = getCraftApiToken();
    const saveCraftToken = () => {
      const v = craftTokenInput.value.trim();
      if (v !== getCraftApiToken()) setCraftApiToken(v);
    };
    craftTokenInput.addEventListener("input", saveCraftToken);
    craftTokenInput.addEventListener("change", saveCraftToken);
  }
  if (craftTestBtn && craftTestResult) {
    const craftBtnLabel =
      getButtonLabel(craftTestBtn) || getString("pref-test-verify");
    craftTestBtn.addEventListener("command", async () => {
      if (craftValidation) return;
      const cfg = getCraftConfig();
      cfg.link = craftLinkInput?.value.trim() ?? cfg.link;
      cfg.token = craftTokenInput?.value.trim() ?? cfg.token;
      const result = craftProbe.begin();
      if (!cfg.link || !cfg.token) {
        result("failed");
        craftTestResult.className = "zws-mcp-test-result error";
        craftTestResult.textContent = getString("pref-test-craft-missing");
        return;
      }
      const controller = createAbortController();
      craftValidation = controller;
      craftTestBtn.disabled = true;
      craftTestResult.removeAttribute("data-probe-state");
      setButtonLabel(craftTestBtn, getString("pref-test-testing"));
      craftTestResult.className = "zws-mcp-test-result pending";
      craftTestResult.textContent = getString("pref-test-craft-connecting");
      try {
        const client = new CraftClient({
          link: cfg.link,
          token: cfg.token,
          timeoutMs: 15000,
          signal: controller.signal,
        });
        const capability = await probeCraftBoundary(client);
        const allowed = canWriteCraft(capability);
        if (controller.signal.aborted || !result(allowed ? "ready" : "failed"))
          return;
        recordCraftCapability(capability);
        const message = getString(craftCapabilityLabels[capability.state]);
        craftTestResult.className = "zws-mcp-test-result";
        craftTestResult.setAttribute(
          "data-probe-state",
          capability.state === "partial"
            ? "partial"
            : allowed
              ? "ready"
              : "failed",
        );
        craftTestResult.textContent = message;
      } catch {
        if (controller.signal.aborted || !result("failed")) return;
        craftTestResult.className = "zws-mcp-test-result error";
        craftTestResult.textContent = getString("pref-cap-failed");
      } finally {
        craftValidation = undefined;
        craftTestBtn.disabled = false;
        setButtonLabel(craftTestBtn, craftBtnLabel);
      }
    });
  }

  bindSetupControls(doc, craftLinkInput, craftTokenInput);
}

function bindSetupControls(
  doc: Document,
  link: HTMLInputElement | null,
  token: HTMLInputElement | null,
) {
  const control = (key: string) =>
    doc.getElementById("zotero-prefpane-" + config.addonRef + "-" + key);
  const refresh = () => {
    const targets = getSyncTargets();
    for (const target of ["craft", "wps"] as const) {
      const ready = hasSyncConnection(target);
      const status = doc.getElementById("zws-" + target + "-setup-status");
      if (!status) continue;
      const enabled = targets.includes(target);
      status.textContent = getString(
        !enabled
          ? "pref-flow-off"
          : ready
            ? "pref-flow-configured"
            : "pref-flow-missing",
      );
      status.setAttribute(
        "data-setup-state",
        enabled && !ready ? "missing" : "neutral",
      );
    }
    const scope = doc.getElementById("zws-auto-scope");
    scope?.toggleAttribute("hidden", !getPref("autoSyncEnabled"));
    const reminders = doc.getElementById("zws-reminder-options");
    reminders?.toggleAttribute("hidden", !getPref("changePollEnabled"));
  };
  let disposed = false;
  const refreshAfterBinding = () => {
    void Promise.resolve().then(() => {
      if (!disposed) refresh();
    });
  };
  for (const field of [
    link,
    token,
    doc.getElementById("zws-wps-connection-source"),
    doc.getElementById("zws-wps-access-key"),
    ...[
      "syncTargetCraft",
      "syncTargetWps",
      "mcpConfigJson",
      "autoSyncEnabled",
      "autoSyncOnModify",
      "changePollEnabled",
    ].map(control),
  ]) {
    for (const event of [
      "input",
      "change",
      "command",
      "synctopreference",
      "syncfrompreference",
    ])
      field?.addEventListener(event, refreshAfterBinding);
  }
  refresh();

  const load = doc.getElementById(
    "zws-load-craft-folders",
  ) as HTMLButtonElement;
  const choices = doc.getElementById(
    "zws-craft-folder-choices",
  ) as HTMLSelectElement;
  const folder = control("craftFolderId") as HTMLInputElement;
  const status = doc.getElementById("zws-craft-folders-status");
  let request: AbortController | undefined;
  const invalidate = () => {
    request?.abort();
    choices.hidden = true;
    choices.replaceChildren();
    if (status) status.textContent = "";
  };
  doc.defaultView?.addEventListener(
    "unload",
    () => {
      disposed = true;
      request?.abort();
    },
    { once: true },
  );
  for (const field of [link, token])
    for (const event of ["input", "change", "syncfrompreference"])
      field?.addEventListener(event, invalidate);
  const addFolder = (id: string, name: string) => {
    const option = doc.createElementNS(
      "http://www.w3.org/1999/xhtml",
      "option",
    ) as HTMLOptionElement;
    option.value = id;
    option.textContent = name;
    choices.appendChild(option);
  };
  const addTree = (nodes: CraftFolder[], parent = "") => {
    for (const node of nodes) {
      const path = parent + (node.name || node.id);
      addFolder(node.id, path);
      if (node.folders?.length) addTree(node.folders, path + " / ");
    }
  };
  load.addEventListener("click", async () => {
    const cfg = getCraftConfig();
    invalidate();
    if (!cfg.link || !cfg.token) {
      if (status) status.textContent = getString("pref-test-craft-missing");
      return;
    }
    const controller = createAbortController();
    request = controller;
    load.disabled = true;
    if (status) status.textContent = getString("pref-cap-checking");
    try {
      const { items } = await new CraftClient({
        link: cfg.link,
        token: cfg.token,
        signal: controller.signal,
      }).listFolders();
      if (disposed || controller.signal.aborted) return;
      addFolder("", getString("pref-flow-default-folder"));
      addTree(items);
      if (
        folder.value &&
        !Array.from(choices.options).some(
          (o) => o.getAttribute("value") === folder.value,
        )
      )
        addFolder(folder.value, getString("pref-flow-saved-folder"));
      choices.value = folder.value;
      choices.hidden = false;
      if (status) status.textContent = "";
    } catch {
      if (!disposed && !controller.signal.aborted && status)
        status.textContent = getString("pref-flow-folder-error");
    } finally {
      if (request === controller) {
        request = undefined;
        load.disabled = false;
      }
    }
  });
  choices.addEventListener("change", () => {
    if (setPref("craftFolderId", choices.value) !== false)
      folder.value = choices.value;
  });
  folder.addEventListener("input", () => {
    choices.value = folder.value;
  });
}

function updateMcpConfigStatus(
  input: HTMLTextAreaElement,
  status: HTMLParagraphElement,
) {
  const value = input.value.trim();
  if (!value) {
    const config = getMcpConfig();
    if (config.apiKey) {
      status.className = "zws-mcp-status ok";
      status.textContent = getString("pref-mcp-status-simple", {
        args: {
          kind: mcpKindLabel(config.interfaceType),
          endpoint: config.endpoint,
        },
      });
    } else {
      status.className = "zws-mcp-status fallback";
      status.textContent = getString("pref-test-no-key");
    }
    return;
  }

  const parsed = parseMcpConfigJson(value);
  if (parsed) {
    status.className = "zws-mcp-status ok";
    status.textContent = getString("pref-mcp-status-json", {
      args: {
        kind: mcpKindLabel(parsed.interfaceType),
        endpoint: parsed.endpoint,
      },
    });
  } else {
    status.className = "zws-mcp-status error";
    status.textContent = getString("pref-test-json-invalid");
  }
}
