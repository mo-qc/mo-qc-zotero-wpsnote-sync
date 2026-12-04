/** 文献笔记档案窗口（列表 / 筛选 / 行内操作 / 重试） */
import { getString } from "../../utils/locale";
import { ZOTERO_NATIVE_CSS } from "../../utils/nativeStyles";
import { getPref, getCraftConfig } from "../../utils/prefs";
import {
  getAllMappings,
  getMappedEntry,
  getCraftMappedEntry,
  getCraftNoteUrl,
  removeMappedNote,
  updateNoteModified,
} from "../syncMapping";
import {
  syncItem,
  beginOperation,
  endOperation,
  getClient,
} from "../syncEngine";
import { runWithConcurrency } from "../../utils/concurrencyHelper";
import { semanticXmlToZoteroHtml } from "../../utils/semanticRender";
import { craftMarkdownToZoteroHtml } from "../../utils/craftMarkdown";
import {
  getCraftClient,
  extractLastModified,
  type CraftBlock,
} from "../craftClient";
import type { SyncResult } from "../syncTypes";
import {
  escapeHtml,
  formatSyncTime,
  openUrlSafely,
  findItemByKey,
  parseDefaultTags,
} from "./shared";
import { listNoteProfiles } from "../../utils/noteProfile";
import {
  showResults,
  confirmDelete,
  errorTypeLabel,
  errorActionAdvice,
} from "./dialogs";
// 缓存同步历史窗口，防止重复打开
export let syncHistoryWindow: Window | null = null;

export function isWindowClosed(win: Window | null): boolean {
  if (!win) return true;
  try {
    return win.closed || win.document.readyState === "uninitialized";
  } catch {
    return true;
  }
}
export function refreshSyncHistory() {
  if (!isWindowClosed(syncHistoryWindow)) {
    syncHistoryWindow!.close();
  }
  syncHistoryWindow = null;
  openSyncHistory();
}
export const DEFAULT_RETRY_CONCURRENCY = 2;

export async function retryFailedItems(itemKeys: string[]) {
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
    popup.changeLine({
      text: getString("busy-another-op"),
      type: "fail",
    });
    popup.startCloseTimer(3000);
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
          return await syncItem(item, {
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

    const succeeded = results.filter((r) => r.success).length;
    popup.changeLine({
      text: getString("retry-done", {
        args: { ok: succeeded, total: results.length },
      }),
      type: succeeded === results.length ? "success" : "default",
    });
    popup.startCloseTimer(2000);
    showResults(results);
    refreshSyncHistory();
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
      } else if (action === "retry") {
        (async () => {
          const item = findItemByKey(itemKey);
          if (!item) {
            new ztoolkit.ProgressWindow(addon.data.config.addonName, {
              closeTime: 3000,
            })
              .createLine({
                text: getString("pull-no-mapping"),
                type: "error",
              })
              .show();
            return;
          }
          const popup = new ztoolkit.ProgressWindow(
            addon.data.config.addonName,
            { closeTime: -1, closeOnClick: false },
          )
            .createLine({
              text: getString("retry-running"),
              type: "default",
            })
            .show();
          if (!beginOperation("retry")) {
            popup.changeLine({
              text: getString("busy-another-op"),
              type: "fail",
            });
            popup.startCloseTimer(3000);
            return;
          }
          try {
            const result = await syncItem(item, {
              addTags: parseDefaultTags(),
              updateExisting: true,
            });
            popup.close();
            showResults([result]);
            refreshSyncHistory();
          } catch (e: any) {
            popup.close();
            ztoolkit.log("Retry failed", itemKey, e?.message || String(e));
            new ztoolkit.ProgressWindow(addon.data.config.addonName, {
              closeTime: 4000,
            })
              .createLine({
                text: getString("retry-failed", {
                  args: { error: e?.message || String(e) },
                }).slice(0, 120),
                type: "error",
              })
              .show();
          } finally {
            endOperation();
          }
        })();
      } else if (action === "clear-mapping") {
        (async () => {
          try {
            const entry = getAllMappings()[itemKey];
            const confirmed = await confirmDelete(entry?.title || itemKey);
            if (!confirmed) return;
            removeMappedNote(itemKey);
            refreshSyncHistory();
          } catch (e: any) {
            ztoolkit.log(
              "Clear mapping failed",
              itemKey,
              e?.message || String(e),
            );
          }
        })();
      }
    });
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
          if (row.dataset.status === "failed") {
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
      retryFailedItems(failedKeys);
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

  // 窗口卸载时自动清理，同时把缓存引用置空
  addListener(win, "unload", () => {
    syncHistoryWindow = null;
    cleanup();
  });

  return cleanup;
}

export function applyHistoryFilter(win: Window, keyword: string) {
  const filter = (win as any).__zwsHistoryFilter || "all";
  const lower = keyword.toLowerCase();
  win.document
    .querySelectorAll<HTMLElement>("[data-history-row]")
    .forEach((row: HTMLElement) => {
      const status = row.dataset.status || "";
      const text = (row.dataset.searchText || "").toLowerCase();
      const statusMatch =
        filter === "all" ||
        (filter === "success" && status === "success") ||
        (filter === "failed" && status === "failed") ||
        (filter === "pending" && status === "pending");
      const keywordMatch = !lower || text.includes(lower);
      row.style.display = statusMatch && keywordMatch ? "" : "none";
    });
}

export function closeSyncHistoryWindow() {
  if (!isWindowClosed(syncHistoryWindow)) {
    try {
      syncHistoryWindow!.close();
    } catch (e) {
      ztoolkit.log("Failed to close sync history window", e);
    }
  }
  syncHistoryWindow = null;
}

export function openSyncHistory() {
  // 如果窗口已存在且未关闭，则聚焦并返回
  if (!isWindowClosed(syncHistoryWindow)) {
    syncHistoryWindow!.focus();
    return;
  }

  // 状态读取统一走 note profile（itemKey 为主键的聚合视图，见 utils/noteProfile）
  const profiles = listNoteProfiles();
  // 双目标条目的 ID 列要放下 WPS + Craft 两个 id；显示时截断、完整值放
  // title 与搜索文本，避免长 UUID 撑破表格造成横向滚动 / 操作列被裁切。
  const shortId = (value: string) =>
    value.length > 16 ? `${value.slice(0, 14)}…` : value;

  const rows = profiles
    .map((profile) => {
      const { itemKey, wps, craft } = profile;
      const isSuccess = profile.status === "success";
      const isFailed = profile.status === "failed";
      const status = profile.status;
      const statusClass =
        status === "success"
          ? "zws-status-success"
          : status === "failed"
            ? "zws-status-error"
            : "zws-status-pending";
      const statusText = isSuccess
        ? getString("history-status-synced")
        : isFailed
          ? getString("history-status-failed")
          : getString("history-status-none");
      const title = profile.title;
      const noteId = wps.id || "-";
      const error = profile.lastError || "";
      const errorType = profile.lastErrorType || "";
      const errorCode = profile.lastErrorCode;
      const noteUrl = wps.url || "";
      const craftDocId = craft.id || "";
      const craftUrl = craft.url || "";
      // 双目标条目在同一列分列展示 WPS / Craft：Craft 链接可点击直达，
      // 不再因为两边共用 noteUrl 字段而丢失其中一个。
      const craftLine = craftDocId
        ? craftUrl
          ? `<button type="button" class="zws-history-link" data-history-action="open-note" data-item-key="${escapeHtml(itemKey)}" data-note-url="${escapeHtml(craftUrl)}" title="${escapeHtml(craftDocId)}">Craft: ${escapeHtml(shortId(craftDocId))} ↗</button>`
          : `<span class="zws-history-secondary" title="${escapeHtml(craftDocId)}">Craft: ${escapeHtml(shortId(craftDocId))}</span>`
        : "";
      const noteIdTitle = craftDocId
        ? `WPS: ${wps.id || "-"} / Craft: ${craftDocId}`
        : noteId;
      const noteIdCell = craftLine
        ? `${wps.id ? `WPS: ${escapeHtml(shortId(noteId))}` : "-"}<br>${craftLine}`
        : escapeHtml(shortId(noteId));
      const searchText = `${title} ${itemKey} ${noteId} ${craftDocId} ${statusText} ${error}`;
      const openBtn = noteUrl
        ? `<button data-history-action="open-note" data-item-key="${escapeHtml(itemKey)}" data-note-url="${escapeHtml(noteUrl)}" class="zws-history-btn">${getString("history-open-note")}</button>`
        : `<button class="zws-history-btn" disabled>${getString("history-open-note")}</button>`;
      return `<tr data-history-row data-status="${status}" data-item-key="${escapeHtml(itemKey)}" data-search-text="${escapeHtml(searchText)}">
<td class="zws-history-cell zws-history-title">${escapeHtml(title)}</td>
<td class="zws-history-cell zws-history-mono">${escapeHtml(itemKey)}</td>
<td class="zws-history-cell zws-history-mono">${formatSyncTime(profile.lastSync)}</td>
<td class="zws-history-cell"><span class="zws-history-status ${statusClass}"><span aria-hidden="true">●</span> ${statusText}</span></td>
<td class="zws-history-cell zws-history-mono zws-history-ids" title="${escapeHtml(noteIdTitle)}">${noteIdCell}</td>
<td class="zws-history-cell zws-history-error" title="${escapeHtml(error)}">${errorTypeLabel(errorType, errorCode)}${escapeHtml(error.slice(0, 80))}</td>
<td class="zws-history-cell zws-history-actions">
${openBtn}<button data-history-action="retry" data-item-key="${escapeHtml(itemKey)}" class="zws-history-btn zws-history-btn-primary">${getString("history-btn-retry")}</button><button data-history-action="clear-mapping" data-item-key="${escapeHtml(itemKey)}" class="zws-history-btn zws-history-btn-danger">${getString("history-btn-clear-mapping")}</button>
</td>
</tr>`;
    })
    .join("");

  const failedCount = profiles.filter((p) => p.status === "failed").length;

  const historyDocHtml = `
<!doctype html>
<html>
<head>
<meta charset="utf-8" />
<style>
${ZOTERO_NATIVE_CSS}
html, body { height: 100%; margin: 0; background: var(--zws-page-bg); }
body { overflow: auto; }
</style>
</head>
<body>
<div class="zws-history-window">
  <div class="zws-history-banner">${getString("history-banner")}</div>
  <div class="zws-history-toolbar">
    <input id="zws-history-search" class="zws-history-search" type="text" placeholder="${getString("history-search-placeholder")}"/>
    <div class="zws-history-filter-group">
      <button class="zws-history-filter active" data-history-filter="all">${getString("history-filter-all")}</button>
      <button class="zws-history-filter" data-history-filter="success">${getString("history-status-synced")}</button>
      <button class="zws-history-filter" data-history-filter="failed">${getString("history-status-failed")}</button>
      <button class="zws-history-filter" data-history-filter="pending">${getString("history-status-none")}</button>
    </div>
    <button id="zws-history-retry-failed" class="zws-history-btn zws-history-btn-primary">${getString("history-retry-failed-btn", { args: { n: failedCount } })}</button>
    <button id="zws-history-refresh" class="zws-history-btn">${getString("history-refresh")}</button>
  </div>
  <table class="zws-history-table">
    <thead>
      <tr>
        <th>${getString("history-th-title")}</th>
        <th>${getString("history-th-key")}</th>
        <th>${getString("history-th-time")}</th>
        <th>${getString("history-th-status")}</th>
        <th>${getString("history-th-target")}</th>
        <th>${getString("history-th-error")}</th>
        <th>${getString("history-th-actions")}</th>
      </tr>
    </thead>
    <tbody>
      ${rows || `<tr><td colspan="7" class="zws-history-empty">${getString("history-empty")}</td></tr>`}
    </tbody>
  </table>
</div>
</body>
</html>`;

  const dialog = new (ztoolkit as any).Dialog(1, 1);
  const win = dialog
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
      // 7 列 + 操作列 3 个按钮的 min-content 约 1080px；ID 列现在可能
      // 同时显示 WPS / Craft 两行，额外留出余量避免操作按钮被裁。
      width: 1200,
      height: 540,
      centerscreen: true,
      resizable: true,
    });

  syncHistoryWindow = win;

  // Dialog.open 返回时窗口 document 可能尚未就绪（win.document 为 undefined），
  // 轮询等待 host 渲染完成后再挂载 iframe
  let mountTries = 0;
  const findHistoryDoc = (): Document | undefined => {
    try {
      if (
        win &&
        win.document &&
        win.document.getElementById("zws-history-host")
      ) {
        return win.document;
      }
    } catch (e) {
      // win.document 尚未就绪，走枚举兜底
    }
    try {
      const wins = Services.wm.getEnumerator(null);
      while (wins.hasMoreElements()) {
        const w = wins.getNext();
        try {
          const d = w.document;
          // 只认空 host：插件热重载残留的孤儿窗口也带同名 host，
          // 挂到孤儿上会让新窗口永远空白
          const host = d && d.getElementById("zws-history-host");
          if (host && !host.querySelector("iframe")) return d;
        } catch (e) {
          // 个别窗口 document 暂不可访问
        }
      }
    } catch (e) {
      // 枚举失败时继续重试
    }
    return undefined;
  };
  const mountHistoryIframe = () => {
    try {
      const doc = findHistoryDoc();
      if (!doc) return false;
      const host = doc.getElementById("zws-history-host");
      if (!host) return false;
      let iframe = host.querySelector("iframe") as HTMLIFrameElement | null;
      if (!iframe) {
        iframe = doc.createElement("iframe");
        iframe.style.cssText = "width:100%;height:100%;border:0;margin:0;";
        // bootstrap sandbox 对 about:blank 文档执行 document.write 会抛
        // SecurityError("The operation is insecure")，改用 srcdoc 由引擎注入；
        // srcdoc 文档继承宿主 chrome principal，load 后可正常读 contentDocument。
        // iframe 首次 load 可能是初始 about:blank（body 为空），此时轮询等待
        // srcdoc 文档就绪后再绑定，避免错过唯一一次 load
        let bound = false;
        const tryBind = () => {
          if (bound) return;
          try {
            const idoc = iframe!.contentDocument;
            if (idoc && idoc.body && idoc.body.childElementCount > 0) {
              bindHistoryActions(iframe!);
              bound = true;
              return;
            }
          } catch (e) {
            ztoolkit.log("bind history actions failed", e);
            bound = true;
            return;
          }
          setTimeout(tryBind, 50);
        };
        iframe.addEventListener("load", tryBind);
        iframe.srcdoc = historyDocHtml;
        host.appendChild(iframe);
        // load 未触发的兜底（srcdoc 就绪早于监听等极端时序）
        setTimeout(tryBind, 100);
      }
      return true;
    } catch (e) {
      ztoolkit.log("mount history iframe failed", e);
      return false;
    }
  };
  const tryMount = () => {
    if (mountHistoryIframe()) return;
    if (++mountTries < 100) {
      setTimeout(tryMount, 50);
    }
  };
  tryMount();
}
