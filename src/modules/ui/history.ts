import { showOperationStatus } from "./operationNotice";
import { dispatchUiAction } from "./dispatcher";
/** 文献笔记档案窗口（列表 / 筛选 / 行内操作 / 重试） */
import { pullFromCraft, pullFromWps } from "./pull";
import { getString } from "../../utils/locale";
import { ZOTERO_NATIVE_CSS } from "../../utils/nativeStyles";
import {
  getPref,
  getCraftConfig,
  getSyncTargets,
  hasSyncConnection,
  type SyncTarget,
  getCraftConfigurationRevision,
} from "../../utils/prefs";
import {
  getAllMappings,
  getMappedEntry,
  getCraftMappedEntry,
  getCraftNoteUrl,
  clearTargetMapping,
  setCraftTarget,
  recordSyncResult,
  checkpointMapping,
  updateNoteModified,
} from "../syncMapping";
import { syncItem, beginOperation, endOperation } from "../syncEngine";
import { getClient } from "../sync/wpsDestination";
import { runWithConcurrency } from "../../utils/concurrencyHelper";
import { semanticXmlToZoteroHtml } from "../../utils/semanticRender";
import { craftMarkdownToZoteroHtml } from "../../utils/craftMarkdown";
import {
  getCraftClient,
  extractLastModified,
  type CraftBlock,
} from "../craftClient";
import { discardPendingCraftWrite } from "../sync/craftJournal";
import { partitionFingerprint } from "../sync/craftPartition";
import { PARTITION_PHRASE } from "../../utils/partition";
import type { SyncResult } from "../syncTypes";
import {
  escapeHtml,
  formatSyncTime,
  openUrlSafely,
  findItemByKey,
  parseDefaultTags,
} from "./shared";
import { listNoteProfiles } from "../../utils/noteProfile";
import { showResults } from "./syncResults";
import { openSyncSettings } from "./onboarding";
// 缓存同步历史窗口，防止重复打开

export function isWindowClosed(win: Window | null): boolean {
  if (!win) return true;
  try {
    return win.closed || win.document.readyState === "uninitialized";
  } catch {
    return true;
  }
}
export function refreshSyncHistory() {
  const syncHistoryWindow = addon.data.ui.syncHistory ?? null;
  if (isWindowClosed(syncHistoryWindow)) return;
  const iframe = syncHistoryWindow!.document.querySelector<HTMLIFrameElement>(
    "#zws-history-host iframe",
  );
  if (iframe) loadHistoryFrame(iframe);
}
import { getNoteProfile } from "../../utils/noteProfile";

export const DEFAULT_RETRY_CONCURRENCY = 2;

export async function retryFailedItems(
  itemKeys: string[],
  only?: SyncTarget | "index",
) {
  const win = addon.data.ui.syncHistory ?? Zotero.getMainWindow();
  const popup = new ztoolkit.ProgressWindow(addon.data.config.addonName, {
    closeTime: -1,
    closeOnClick: false,
  })
    .createLine({
      text: getString("retry-begin", { args: { n: itemKeys.length } }),
      type: "default",
    })
    .show();

  if (!beginOperation("retry")) {
    popup.close();
    if (win) showOperationStatus(win, "failed", [getString("busy-another-op")]);
    return;
  }
  try {
    // 先解析 item，保留索引以维持结果顺序
    const entries: { key: string; item?: Zotero.Item }[] = itemKeys.map(
      (key) => ({
        key,
        item: findItemByKey(key),
      }),
    );

    const results = await runWithConcurrency<
      { key: string; item?: Zotero.Item },
      SyncResult
    >(
      entries,
      async ({ key, item }) => {
        if (!item) {
          return {
            success: false,
            itemKey: key,
            title: "-",
            error: getString("pull-no-mapping"),
          };
        }
        try {
          const profile = getNoteProfile(key);
          const targets = getSyncTargets().filter((target) => {
            if (!hasSyncConnection(target)) return false;
            if (only) return target === (only === "index" ? "craft" : only);
            const attempt = profile?.[target].attempt;
            return (
              attempt &&
              !attempt.success &&
              attempt.outcome !== "unknown" &&
              attempt.outcome !== "not-attempted"
            );
          });
          if (!targets.length)
            return {
              success: false,
              itemKey: key,
              title: profile?.title || item.key,
              error: getString("history-sync-unavailable"),
            };
          return await syncItem(item, {
            targets,
            indexCraft: targets.includes("craft"),
            addTags: parseDefaultTags(),
            updateExisting: true,
          });
        } catch (e: any) {
          ztoolkit.log("Batch retry failed", key, e?.message || String(e));
          return {
            success: false,
            itemKey: key,
            title: String(item.getField("title") || ""),
            error: e?.message || String(e),
          };
        }
      },
      {
        concurrency: DEFAULT_RETRY_CONCURRENCY,
        onProgress: (completed, total, _result, _index, { item }) => {
          const title = item
            ? String(item.getField("title") || "").slice(0, 30)
            : "";
          popup.changeLine({
            text: title
              ? getString("retry-progress", {
                  args: { done: completed, total, title },
                })
              : getString("retry-progress-notitle", {
                  args: { done: completed, total },
                }),
          });
        },
      },
    );

    showResults(results, win);
    refreshSyncHistory();
  } catch {
    if (win) showOperationStatus(win, "failed");
  } finally {
    popup.close();
    endOperation();
  }
}

async function rebindCraftFromHistory(itemKey: string) {
  const win = Zotero.getMainWindow();
  const label = getString("history-btn-rebind-craft");
  if (!beginOperation("rebind-craft")) {
    if (win) showOperationStatus(win, "failed", [getString("busy-another-op")]);
    return;
  }
  try {
    const input = { value: getCraftMappedEntry(itemKey)?.craftDocId || "" };
    if (
      !Services.prompt.prompt(
        win,
        label,
        getString("history-rebind-craft-id"),
        input,
        null,
        {},
      )
    )
      return;
    const docId = input.value.trim();
    if (!/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(docId))
      throw new Error(getString("history-rebind-craft-invalid"));
    if (
      Object.entries(getAllMappings()).some(
        ([key, value]) =>
          key !== itemKey &&
          value.craftDocId?.toLowerCase() === docId.toLowerCase(),
      )
    )
      throw new Error(getString("history-rebind-craft-owned"));

    const revision = getCraftConfigurationRevision();
    const cfg = getCraftConfig();
    const client = getCraftClient(cfg.link, cfg.token);
    const trash = await client.listDocuments({ location: "trash" });
    if (trash.items.some((doc) => doc.id.toLowerCase() === docId.toLowerCase()))
      throw new Error(getString("history-rebind-craft-invalid"));
    const root = await client.fetchCompleteBlocks(docId, true);
    const blocks = root.content || [];
    const markers = blocks.filter((block) =>
      (block.markdown || "").includes(PARTITION_PHRASE),
    );
    if (
      root.type !== "page" ||
      markers.length !== 1 ||
      !root.metadata?.clickableLink
    )
      throw new Error(getString("history-rebind-craft-invalid"));
    if (
      !Services.prompt.confirm(
        win,
        label,
        getString("history-rebind-craft-confirm", {
          args: {
            id: root.id,
            title: (root.markdown || blocks[0]?.markdown || root.id).slice(
              0,
              80,
            ),
          },
        }),
      )
    )
      return;

    if (revision !== getCraftConfigurationRevision())
      throw new Error(getString("history-rebind-craft-invalid"));

    const marker = markers[0];
    clearTargetMapping(itemKey, "craft");
    setCraftTarget(itemKey, root.id);
    recordSyncResult(itemKey, {
      target: "craft",
      success: false,
      outcome: "not-attempted",
      craftDocId: root.id,
      craftNoteUrl: root.metadata.clickableLink,
      craftNoteModified: extractLastModified(root),
      markerBlockId: marker.id,
      craftOwnership: partitionFingerprint(
        blocks.slice(0, blocks.indexOf(marker)),
      ),
    });
    checkpointMapping();
    discardPendingCraftWrite(itemKey);
    refreshSyncHistory();
    if (win) showOperationStatus(win, "done");
  } catch (error) {
    if (win)
      showOperationStatus(win, "failed", [
        error instanceof Error ? error.message : String(error),
      ]);
  } finally {
    endOperation();
  }
}

export function bindHistoryActions(iframe: HTMLIFrameElement): () => void {
  // Zotero 10 的 XUL 文档用 innerHTML 解析时会丢弃 input/button 等表单控件，
  // 因此历史窗口内容写在 HTML iframe 文档里，事件也绑定在 iframe 上
  const win = iframe.contentWindow!;
  const doc = iframe.contentDocument!;
  type ListenerEntry = {
    target: EventTarget;
    type: string;
    listener: EventListener;
  };
  const listeners: ListenerEntry[] = [];

  const addListener = (
    target: EventTarget,
    type: string,
    listener: EventListener,
  ) => {
    target.addEventListener(type, listener);
    listeners.push({ target, type, listener });
  };

  // 操作按钮（打开/重试/删除）
  doc.querySelectorAll("[data-history-action]").forEach((el: Element) => {
    addListener(el, "click", (ev: Event) => {
      const target = ev.currentTarget as HTMLElement;
      const action = target.dataset.historyAction;
      const itemKey = target.dataset.itemKey;
      if (!itemKey) return;

      if (action === "open-note") {
        const noteUrl = target.dataset.noteUrl;
        if (noteUrl) {
          openUrlSafely(noteUrl);
        }
      } else if (action === "rebind-craft") {
        void dispatchUiAction("sync", () => rebindCraftFromHistory(itemKey));
      } else if (action === "pull-craft" || action === "pull-wps") {
        const item = findItemByKey(itemKey);
        if (!item) return;
        const pull = action === "pull-craft" ? pullFromCraft : pullFromWps;
        void dispatchUiAction("pull", () => pull([item]));
      } else if (
        action === "retry-craft" ||
        action === "retry-wps" ||
        action === "retry-index"
      ) {
        const target =
          action === "retry-craft"
            ? "craft"
            : action === "retry-wps"
              ? "wps"
              : "index";
        void dispatchUiAction("sync", () =>
          retryFailedItems([itemKey], target),
        );
      }
    });
  });

  const settings = doc.getElementById("zws-history-settings");
  if (settings)
    addListener(settings, "click", () => {
      void openSyncSettings();
    });
  // 刷新按钮
  const refreshBtn = doc.getElementById("zws-history-refresh");
  if (refreshBtn) {
    addListener(refreshBtn, "click", () => {
      refreshSyncHistory();
    });
  }

  // 批量重试失败
  const retryFailedBtn = doc.getElementById("zws-history-retry-failed");
  if (retryFailedBtn) {
    addListener(retryFailedBtn, "click", () => {
      const failedKeys: string[] = [];
      doc
        .querySelectorAll<HTMLElement>("[data-history-row]")
        .forEach((row: HTMLElement) => {
          if (row.dataset.retryable === "true") {
            const key = row.dataset.itemKey;
            if (key) failedKeys.push(key);
          }
        });
      if (!failedKeys.length) {
        new ztoolkit.ProgressWindow(addon.data.config.addonName, {
          closeTime: 2500,
        })
          .createLine({
            text: getString("retry-none"),
            type: "default",
          })
          .show();
        return;
      }
      void dispatchUiAction("sync", () => retryFailedItems(failedKeys));
    });
  }

  // 搜索框
  const searchInput = doc.getElementById(
    "zws-history-search",
  ) as HTMLInputElement | null;
  if (searchInput) {
    addListener(searchInput, "input", () => {
      applyHistoryFilter(win, searchInput.value.trim());
    });
  }

  // 状态筛选按钮
  doc.querySelectorAll("[data-history-filter]").forEach((el: Element) => {
    addListener(el, "click", (ev: Event) => {
      const target = ev.currentTarget as HTMLElement;
      const filter = target.dataset.historyFilter || "all";
      doc.querySelectorAll("[data-history-filter]").forEach((btn: Element) => {
        btn.classList.toggle("active", btn === target);
        btn.setAttribute("aria-pressed", String(btn === target));
      });
      (win as any).__zwsHistoryFilter = filter;
      applyHistoryFilter(
        win,
        (
          doc.getElementById("zws-history-search") as HTMLInputElement
        )?.value?.trim() || "",
      );
    });
  });

  const cleanup = () => {
    for (const { target, type, listener } of listeners) {
      target.removeEventListener(type, listener);
    }
    listeners.length = 0;
  };

  addListener(win, "unload", cleanup);

  return cleanup;
}

export function applyHistoryFilter(win: Window, keyword: string) {
  const filter = (win as any).__zwsHistoryFilter || "all";
  const lower = keyword.toLowerCase();
  let visible = 0;
  win.document
    .querySelectorAll<HTMLElement>("[data-history-row]")
    .forEach((row: HTMLElement) => {
      const show =
        (filter === "all" || filter === row.dataset.status) &&
        (row.dataset.searchText || "").toLowerCase().includes(lower);
      row.hidden = !show;
      if (show) visible++;
    });
  const empty = win.document.getElementById("zws-history-no-matches");
  empty?.toggleAttribute("hidden", Boolean(visible));
}

export function closeSyncHistoryWindow() {
  const syncHistoryWindow = addon.data.ui.syncHistory ?? null;
  delete addon.data.ui.syncHistory;
  if (!isWindowClosed(syncHistoryWindow)) {
    try {
      syncHistoryWindow!.close();
    } catch (e) {
      ztoolkit.log("Failed to close sync history window", e);
    }
  }
}

function renderHistoryDocument() {
  const profiles = listNoteProfiles();
  const enabled = getSyncTargets().filter(hasSyncConnection);
  let retryCount = 0;
  const rows = profiles
    .map((profile) => {
      const key = escapeHtml(profile.itemKey);
      const action = (name: string, label: string, extra = "") =>
        `<button type="button" class="zws-history-btn" data-history-action="${name}" data-item-key="${key}" ${extra}>${escapeHtml(label)}</button>`;
      const status = (outcome: string | undefined) => {
        const code =
          outcome === "success"
            ? "history-status-synced"
            : outcome === "failed"
              ? "history-status-failed"
              : outcome === "unknown"
                ? "history-needs-review"
                : "history-status-none";
        return `<span class="zws-tag" data-outcome="${outcome ?? "not-attempted"}">${escapeHtml(getString(code))}</span>`;
      };
      let retryable = false;
      const targets = (["craft", "wps"] as const).flatMap((target) => {
        const { attempt, id, url } = profile[target];
        if (!attempt && !id) return [];
        const name = target === "craft" ? "Craft" : getString("target-wps");
        const ready = enabled.includes(target);
        const outcome =
          attempt?.outcome ??
          (attempt ? (attempt.success ? "success" : "failed") : undefined);
        retryable ||= Boolean(ready && outcome === "failed");
        const buttons = [
          url
            ? action(
                "open-note",
                getString("history-open-note"),
                `data-note-url="${escapeHtml(url)}"`,
              )
            : "",
          id && hasSyncConnection(target)
            ? action("pull-" + target, getString("history-pull-snapshot"))
            : "",
          ready && attempt && !attempt.success
            ? action(
                "retry-" + target,
                getString(
                  outcome === "unknown"
                    ? "history-check-write"
                    : outcome === "not-attempted"
                      ? "history-sync-now"
                      : "history-btn-retry",
                ),
              )
            : "",
        ];
        return [
          `<div class="zws-target-row">
        <div class="zws-target-heading"><strong>${escapeHtml(name)}</strong>${status(outcome)}</div>
        <div class="zws-history-actions">${buttons.join("")}</div>
        ${attempt?.error ? `<p class="zws-target-detail">${escapeHtml(attempt.error)}</p>` : ""}
      </div>`,
        ];
      });
      const index = profile.craftLibrary;
      const indexAttention = index && index.outcome !== "success";
      if (retryable) retryCount++;
      const rowStatus =
        profile.status === "failed" || indexAttention
          ? "failed"
          : profile.status;
      const search = [
        profile.title,
        profile.itemKey,
        profile.craft.id,
        profile.wps.id,
        profile.craft.attempt?.error,
        profile.wps.attempt?.error,
        index?.lastIndexError,
      ].join(" ");
      return `<article class="zws-sync-record" data-history-row data-status="${rowStatus}" data-retryable="${retryable}" data-item-key="${key}" data-search-text="${escapeHtml(search)}">
      <header><h2>${escapeHtml(profile.title)}</h2>${profile.lastSync ? `<small>${formatSyncTime(profile.lastSync)}</small>` : ""}</header>
      ${targets.join("")}
      ${
        index
          ? `<div class="zws-target-row">
        <div class="zws-target-heading"><strong>${getString("history-craft-index")}</strong>${status(index.outcome)}</div>
        ${indexAttention && enabled.includes("craft") ? `<div class="zws-history-actions">${action("retry-index", getString(index.outcome === "unknown" ? "history-check-write" : "history-btn-retry"))}</div>` : ""}
        ${index.lastIndexError ? `<p class="zws-target-detail">${escapeHtml(index.lastIndexError)}</p>` : ""}
      </div>`
          : ""
      }
      ${!targets.length && profile.lastError ? `<p class="zws-target-detail">${escapeHtml(profile.lastError)}</p>` : ""}
      <details class="zws-record-details">
        <summary>${getString("history-more-details")}</summary>
        <p>Zotero · ${key}</p>
        ${profile.craft.id ? `<p>Craft · ${escapeHtml(profile.craft.id)}</p>` : ""}
        ${profile.wps.id ? `<p>WPS · ${escapeHtml(profile.wps.id)}</p>` : ""}
        ${index?.collectionItemId ? `<p>Collection · ${escapeHtml(index.collectionItemId)}</p>` : ""}
        ${hasSyncConnection("craft") ? action("rebind-craft", getString("history-btn-rebind-craft")) : ""}
      </details>
    </article>`;
    })
    .join("");
  const filters = [
    ["all", "history-filter-all"],
    ["failed", "history-needs-attention"],
    ["success", "history-status-synced"],
  ] as const;

  return `<!doctype html>
<html><head><meta charset="utf-8" /><style>
${ZOTERO_NATIVE_CSS}
html, body { margin: 0; background: var(--zws-page-bg); }
</style></head>
<body>
<main class="zws-history-window">
  <header class="zws-history-intro">
    <h1>${getString("sync-history-title")}</h1>
    <p>${getString("history-banner")}</p>
    <button id="zws-history-settings" class="zws-history-btn">${getString("menu-sync-settings")}</button>
  </header>
  <div class="zws-history-toolbar">
    <input id="zws-history-search" class="zws-history-search" type="search" aria-label="${escapeHtml(getString("history-search-placeholder"))}" placeholder="${escapeHtml(getString("history-search-placeholder"))}"/>
    <div class="zws-history-filter-group">
      ${filters.map(([choice, label]) => `<button class="zws-history-filter ${choice === "all" ? "active" : ""}" aria-pressed="${choice === "all"}" data-history-filter="${choice}">${getString(label)}</button>`).join("")}
    </div>
    ${retryCount ? `<button id="zws-history-retry-failed" class="zws-history-btn zws-history-btn-primary">${getString("history-retry-failed-btn", { args: { n: retryCount } })}</button>` : ""}
    <button id="zws-history-refresh" class="zws-history-btn">${getString("history-refresh")}</button>
  </div>
  <div class="zws-record-list">${rows}</div>
  ${
    rows
      ? `<p class="zws-history-empty" id="zws-history-no-matches" hidden>${getString("history-no-matches")}</p>`
      : `<p class="zws-history-empty">${getString("history-empty")}</p>`
  }
</main>
</body></html>`;
}

function loadHistoryFrame(iframe: HTMLIFrameElement) {
  const previous = iframe.contentDocument;
  const previousWindow = iframe.contentWindow;
  const filter =
    (previousWindow as (Window & { __zwsHistoryFilter?: string }) | null)
      ?.__zwsHistoryFilter || "all";
  const search =
    (previous?.getElementById("zws-history-search") as HTMLInputElement | null)
      ?.value || "";
  iframe.srcdoc = renderHistoryDocument();
  let attempts = 0;
  const bind = () => {
    if (!iframe.isConnected) return;
    const current = iframe.contentDocument;
    if (
      current !== previous &&
      current?.getElementById("zws-history-refresh")
    ) {
      bindHistoryActions(iframe);
      const win = iframe.contentWindow;
      const input = current.getElementById(
        "zws-history-search",
      ) as HTMLInputElement | null;
      if (!win || !input) return;
      input.value = search;
      (win as Window & { __zwsHistoryFilter?: string }).__zwsHistoryFilter =
        filter;
      for (const button of current.querySelectorAll<HTMLElement>(
        "[data-history-filter]",
      )) {
        const active = button.dataset.historyFilter === filter;
        button.classList.toggle("active", active);
        button.setAttribute("aria-pressed", String(active));
      }
      applyHistoryFilter(win, search.trim());
    } else if (++attempts < 100) {
      setTimeout(bind, 50);
    }
  };
  bind();
}

export function openSyncHistory() {
  if (!addon.data.alive) return;
  const ui = addon.data.ui;
  const syncHistoryWindow = ui.syncHistory ?? null;
  // 如果窗口已存在且未关闭，则聚焦并返回
  if (!isWindowClosed(syncHistoryWindow)) {
    syncHistoryWindow!.focus();
    return;
  }
  const dialog = new ztoolkit.Dialog(1, 1);
  dialog.setDialogData({
    loadCallback: () => {
      if (dialog.window !== ui.syncHistory || !addon.data.alive) return;
      const doc = dialog.window?.document;
      const host = doc?.getElementById("zws-history-host");
      if (!doc || !host) return;
      const iframe = doc.createElementNS(
        "http://www.w3.org/1999/xhtml",
        "iframe",
      ) as HTMLIFrameElement;
      iframe.style.cssText = "width:100%;height:100%;border:0;margin:0;";
      host.appendChild(iframe);
      loadHistoryFrame(iframe);
    },
    unloadCallback: () => {
      if (ui.syncHistory === dialog.window) delete ui.syncHistory;
    },
  });
  dialog
    .addCell(0, 0, {
      tag: "div",
      namespace: "html",
      properties: { id: "zws-history-host" },
      styles: {
        width: "100%",
        height: "480px",
        padding: "0",
        overflow: "hidden",
      },
    })
    .open(getString("sync-history-title"), {
      width: 820,
      height: 560,
      centerscreen: true,
      resizable: true,
    });

  if (dialog.window) ui.syncHistory = dialog.window;
}
