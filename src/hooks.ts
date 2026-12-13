import { createAbortController } from "./modules/ui/shared";

import { refreshCraftCapability } from "./modules/pko/craftProbe";
import { getString, initLocale } from "./utils/locale";
import { createZToolkit } from "./utils/ztoolkit";
import {
  preparePaperKnowledge,
  prepareReadOnlyPaperKnowledge,
} from "./modules/pko";
import { pkoStore } from "./modules/pko/store";
import {
  analyzeItemsQuick,
  openAnalysisWorkbench,
} from "./modules/analysis/workbench";
import { exportMarkdown } from "./modules/exportSuite";
import { loadAnalysisPrompts } from "./modules/analysis/prompts";
import {
  registerMenus,
  unregisterMenus,
  closeSyncHistoryWindow,
  runSync,
  openSyncHistory,
  pullFromWps,
  pullFromCraft,
  pullFromAllTargets,
} from "./modules/ui";
import {
  syncSelectedItems,
  syncItem,
  syncItemWithLock,
  getClient,
  beginOperation,
  endOperation,
  type ConflictKind,
  type ConflictResolution,
} from "./modules/syncEngine";
import { consumeSelfSaveEvent } from "./utils/selfSave";
import {
  closeReadingPreview,
  openReadingPreview,
} from "./modules/ui/previewWindow";
import { closeAnalysisWorkbench } from "./modules/analysis/workbench";
import {
  startChangePoller,
  stopChangePoller,
  pollOnce,
} from "./modules/changePoller";
import { registerAgentTools, unregisterAgentTools } from "./modules/agentTools";
import { registerBnEntry, unregisterBnEntry } from "./modules/betterNotesEntry";
import { registerMcpServer, unregisterMcpServer } from "./modules/mcpServer";
import {
  closeOnboarding,
  PREFERENCES_PANE_ID,
  showOnboarding,
} from "./modules/ui/onboarding";
import { registerPrefsScripts } from "./modules/preferenceScript";
import { htmlToWpsXml } from "./utils/htmlToWps";
import { getPref, isAutoSyncLibrary } from "./utils/prefs";
import { operationLock } from "./utils/operationLock";
import { createAutoSyncQueue } from "./utils/autoSyncQueue";
import {
  updateNoteModified,
  initMappingPersistence,
  mappingKeyFor,
} from "./modules/syncMapping";
import { flushMappingMirror } from "./utils/mappingStore";

// Notifier observer ID，用于插件关闭时注销
let notifierObserverID: string | null = null;
// 自动同步去重集合，防止同一 item 并发触发多次同步
const syncingItems = new Set<string>();
// 自动同步防抖定时器，避免连续 modify 触发多次同步
const autoSyncTimers = new Map<string, ReturnType<typeof setTimeout>>();
// 每个主窗口注入的样式表，窗口卸载时清理
const styleSheetRegistry = new WeakMap<Window, HTMLLinkElement>();

/**
 * 撞锁时不再丢弃本次变更：登记为 dirty，等全局操作锁释放后补推。
 * 兜底定时器用于「锁异常长期不释放」的场景；达到上限后明确提醒用户，
 * 而不是无声地丢数据。
 */
const pendingAutoSync = createAutoSyncQueue<Zotero.Item>(40);
const AUTO_SYNC_FLUSH_DELAY_MS = 1500;
let autoSyncFlushTimer: ReturnType<typeof setTimeout> | null = null;
let flushingAutoSync = false;
let releaseListenerOff: (() => void) | null = null;

let craftStartupProbe: AbortController | undefined;

async function onStartup() {
  await Promise.all([
    Zotero.initializationPromise,
    Zotero.unlockPromise,
    Zotero.uiReadyPromise,
  ]);

  initLocale();

  registerPrefs();
  craftStartupProbe = createAbortController();
  void refreshCraftCapability(craftStartupProbe.signal).catch(() => undefined);

  // 映射表文件镜像：prefs 损坏/清空时从带版本号的 JSON 自动恢复
  await initMappingPersistence();

  // 全局操作锁释放时立即补推被延迟的自动同步（避免变更永久丢失）
  releaseListenerOff = operationLock.onRelease(() => {
    if (pendingAutoSync.size) scheduleAutoSyncFlush(0);
  });

  // 注册 Zotero.Notifier，监听 item 修改事件（用于标签触发自动同步）
  notifierObserverID = Zotero.Notifier.registerObserver(
    { notify: onNotify },
    ["item"],
    "zotero-wpsnote-sync",
  );

  await Promise.all(
    Zotero.getMainWindows().map((win) => onMainWindowLoad(win)),
  );

  // 暴露 API 供调试/自动化调用
  (addon.api as any).runSync = runSync;
  (addon.api as any).syncSelectedItems = syncSelectedItems;
  (addon.api as any).openSyncHistory = openSyncHistory;
  (addon.api as any).pullFromWps = pullFromWps;
  (addon.api as any).pullFromCraft = pullFromCraft;
  (addon.api as any).pullFromAllTargets = pullFromAllTargets;
  (addon.api as any).updateNoteModified = updateNoteModified;
  (addon.api as any).readNote = (noteId: string) =>
    getClient().readNote(noteId);
  (addon.api as any).syncItem = syncItemWithLock;
  (addon.api as any).analyzeItems = (items?: Zotero.Item[]) =>
    analyzeItemsQuick(items || []);
  (addon.api as any).openAnalysisWorkbench = openAnalysisWorkbench;
  (addon.api as any).preparePaperKnowledge = preparePaperKnowledge;
  (addon.api as any).inspectPaperAnalysis = async (item: Zotero.Item) => {
    const { pko, preview } = await prepareReadOnlyPaperKnowledge(item);
    return {
      pkoId: pko.pkoId,
      sourceKind: pko.source.kind,
      unprocessed: preview.unprocessed,
      findings: Object.values(pko.findings).map((finding) => ({
        id: finding.id,
        sectionId: finding.sectionId,
        stale: finding.stale,
        citeState: finding.citeState,
        quoteCount: finding.quoteIds.length,
        webAnchorCount: finding.webAnchorIds.length,
        usageReported: finding.usage !== undefined,
      })),
    };
  };
  (addon.api as any).createPaperKnowledgeNote = openReadingPreview;
  (addon.api as any).exportMarkdown = exportMarkdown;
  (addon.api as any).searchNotes = (query: string, limit?: number) =>
    getClient().searchNotes(query, limit);
  (addon.api as any).pollOnce = pollOnce;
  (addon.api as any).htmlToWpsXml = (html: string) => htmlToWpsXml(html);
  (addon.api as any).callTool = (name: string, args: Record<string, unknown>) =>
    (
      getClient() as unknown as {
        callTool: (n: string, a: unknown) => Promise<unknown>;
      }
    ).callTool(name, args);
  (addon.api as any).createReportNote = async (title: string, xml: string) => {
    const client = getClient();
    const created = await client.createNote(title);
    const outline = await client.getNoteOutline(created.noteId);
    const firstBlockId = outline?.blocks?.[0]?.id;
    if (!firstBlockId) throw new Error(getString("err-no-block-id"));
    await client.editBlock(created.noteId, "replace", {
      block_id: firstBlockId,
      content: xml,
    });
    return { noteId: created.noteId, noteUrl: created.noteUrl };
  };

  // llm-for-zotero Agent 工具注册（对话式同步）+ 本插件 MCP Server（/wpsnote/mcp）
  registerAgentTools();
  registerBnEntry();
  registerMcpServer();

  // 预置分析指令：首次启动落库，之后完全以用户保存的为准
  loadAnalysisPrompts();

  addon.data.initialized = true;
}

async function onMainWindowLoad(win: _ZoteroTypes.MainWindow): Promise<void> {
  // 避免多窗口时重复覆盖全局 ztoolkit 实例
  if (!addon.data.ztoolkit) {
    addon.data.ztoolkit = createZToolkit();
  }

  win.MozXULElement.insertFTLIfNeeded(
    `${addon.data.config.addonRef}-mainWindow.ftl`,
  );

  registerStyleSheet(win);
  registerMenus(win);
  registerBnEntry();
  showOnboarding(win);

  // 启动 WPS 改动轮询提醒（内部防多窗口重复启动）
  startChangePoller();
}

async function onMainWindowUnload(win: Window): Promise<void> {
  // 清理该窗口注入的样式表
  const link = styleSheetRegistry.get(win);
  if (link && link.parentNode) {
    link.parentNode.removeChild(link);
    styleSheetRegistry.delete(win);
  }
  unregisterMenus(win);
  // 这里只清理当前窗口的资源：ztoolkit.unregisterAll() 会把其它仍存活
  // 主窗口的菜单/样式一并注销，全局清理只应在 onShutdown 做一次
}

async function onShutdown(): Promise<void> {
  craftStartupProbe?.abort();
  craftStartupProbe = undefined;
  // 关闭前把尚未落盘的映射写入文件，并真正等待串行写链结束。
  // 旧实现 void 掉 Promise，bootstrap await 到的只是同步返回，可能提前卸载。
  // 加超时兜底：文件系统异常时也不能卡住 Zotero 的关闭流程。
  try {
    await Promise.race([
      Promise.all([flushMappingMirror(), pkoStore.flush()]),
      new Promise<void>((resolve) => setTimeout(resolve, 3000)),
    ]);
  } catch (e) {
    ztoolkit.log("Failed to flush sync mapping on shutdown", e);
  }

  // 注销 Notifier observer
  if (notifierObserverID !== null) {
    try {
      Zotero.Notifier.unregisterObserver(notifierObserverID);
    } catch (e) {
      ztoolkit.log("Failed to unregister notifier observer", e);
    }
    notifierObserverID = null;
  }

  // 清理未执行的自动同步定时器与 dirty 队列
  for (const timerId of autoSyncTimers.values()) {
    clearTimeout(timerId);
  }
  autoSyncTimers.clear();
  if (autoSyncFlushTimer) {
    clearTimeout(autoSyncFlushTimer);
    autoSyncFlushTimer = null;
  }
  pendingAutoSync.clear();
  releaseListenerOff?.();
  releaseListenerOff = null;

  // 停止 WPS 改动轮询
  stopChangePoller();

  // 注销 llm-for-zotero 工具与本插件 MCP Server
  unregisterBnEntry();
  unregisterAgentTools();
  unregisterMcpServer();

  // 关闭分析工作台与同步历史窗口，避免插件更新/禁用后残留孤儿窗口
  addon.data.ui.operations.close();
  closeOnboarding();
  closeReadingPreview();
  closeAnalysisWorkbench();
  closeSyncHistoryWindow();
  const { closeCandidateWindows } =
    await import("./modules/ui/candidateWindow");
  closeCandidateWindows();
  unregisterMenus();
  ztoolkit.unregisterAll();
  addon.data.alive = false;
  // @ts-expect-error - Plugin instance is not typed
  delete Zotero[addon.data.config.addonInstance];
}

/**
 * 根据批注或附件 item 找到其所属的常规文献条目。
 * 顺序：annotation -> attachment parent -> regular item
 */
function resolveRegularItem(item: Zotero.Item): Zotero.Item | undefined {
  if (!item) return undefined;

  if (item.isRegularItem && item.isRegularItem()) {
    return item;
  }

  if (item.isAnnotation && item.isAnnotation()) {
    const parentItem = item.parentItem;
    if (parentItem && parentItem.isRegularItem && parentItem.isRegularItem()) {
      return parentItem;
    }
    const grandParent =
      parentItem?.parentID && parentItem.parentID
        ? Zotero.Items.get(parentItem.parentID)
        : undefined;
    if (
      grandParent &&
      grandParent.isRegularItem &&
      grandParent.isRegularItem()
    ) {
      return grandParent;
    }
    return undefined;
  }

  if (item.isAttachment && item.isAttachment()) {
    const parentItem = item.parentItem;
    if (parentItem && parentItem.isRegularItem && parentItem.isRegularItem()) {
      return parentItem;
    }
    return undefined;
  }

  // 子笔记修改（AI 写入/手动编辑）→ 归属父条目；standalone 笔记无父不触发
  if (item.isNote && item.isNote()) {
    const parentItem = item.parentItem;
    if (parentItem && parentItem.isRegularItem && parentItem.isRegularItem()) {
      return parentItem;
    }
    return undefined;
  }

  return undefined;
}

function getItemTags(item: Zotero.Item): string[] {
  return item.getTags
    ? item
        .getTags()
        .map((t: any) => String(t.tag || ""))
        .filter(Boolean)
    : [];
}

/**
 * 自动同步的冲突策略：无人在场，宁可跳过不可覆盖。
 *
 * - kind = "item"（Zotero 侧变更）：这正是本次自动同步要推送的内容，直接覆盖远端；
 * - kind = "wps"/"craft"（远端被手改）/ "both"（双端同时改）：自动同步时
 *   无法弹窗征询，跳过本次并把远端改动留在原地，弹提醒由用户手动处理；
 * - 不受 promptOnConflict 偏好影响：手动同步关掉提示是用户在场时的授权，
 *   自动同步无人在场，静默覆盖的代价比多弹一条提醒高。
 */
export function autoSyncConflictPolicy(
  kind: ConflictKind | undefined,
  title: string,
): ConflictResolution {
  if (!kind || kind === "item") return "overwrite";
  if (kind === "both") {
    notifyAutoSyncBothConflict(title);
    return "skip";
  }
  notifyAutoSyncRemoteConflict(kind, title);
  return "skip";
}

function notifyAutoSyncBothConflict(title: string) {
  try {
    new ztoolkit.ProgressWindow(addon.data.config.addonName, {
      closeTime: 8000,
    })
      .createLine({
        text: getString("autosync-both-conflict", {
          args: { title: title.slice(0, 40) },
        }),
        type: "warning",
      })
      .show();
  } catch (e) {
    ztoolkit.log("Auto-sync both-conflict notify failed", e);
  }
}

function notifyAutoSyncRemoteConflict(kind: ConflictKind, title: string) {
  try {
    const target = kind === "craft" ? "Craft" : "WPS";
    new ztoolkit.ProgressWindow(addon.data.config.addonName, {
      closeTime: 8000,
    })
      .createLine({
        text: getString("autosync-remote-conflict", {
          args: { target, title: title.slice(0, 40) },
        }),
        type: "warning",
      })
      .show();
  } catch (e) {
    ztoolkit.log("Auto-sync conflict notify failed", e);
  }
}

/** 合并多次 flush 请求，避免锁释放事件 + 兜底定时器叠加出一堆并发任务。 */
function scheduleAutoSyncFlush(delay = AUTO_SYNC_FLUSH_DELAY_MS): void {
  if (autoSyncFlushTimer) return;
  autoSyncFlushTimer = setTimeout(() => {
    autoSyncFlushTimer = null;
    void flushPendingAutoSync();
  }, delay);
}

function notifyAutoSyncDeferredGiveUp(itemKey: string): void {
  ztoolkit.log("Auto-sync deferred too long, giving up", itemKey);
  try {
    new ztoolkit.ProgressWindow(addon.data.config.addonName, {
      closeTime: 10000,
    })
      .createLine({
        text: getString("autosync-deferred-given-up", {
          args: { key: itemKey },
        }),
        type: "warning",
      })
      .show();
  } catch (e) {
    ztoolkit.log("Auto-sync give-up notify failed", e);
  }
}

/** 已取得全局锁的前提下执行自动同步；finally 必定释放锁并清理去重标记。 */
async function runAutoSync(item: Zotero.Item): Promise<void> {
  syncingItems.add(mappingKeyFor(item));
  try {
    await syncItem(item, {
      addTags: ["Zotero"],
      updateExisting: true,
      // 不再强制关闭增量：WPS/Craft 已改用渲染正文指纹判定，子笔记/批注
      // 改动会改变 hash 从而正常推送，渲染等价的修改则零请求跳过。
      // 用户主动关闭「增量同步」偏好时，仍按每次全量推送处理。
      // 无人在场：条目自身变更是推送意图（覆盖），远端手改一律跳过并提醒
      promptOnConflict: true,
      onConflict: (_item, title, _mapping, kind) =>
        Promise.resolve(autoSyncConflictPolicy(kind, title)),
    });
  } catch (e: any) {
    ztoolkit.log("Auto-sync failed", item.key, e?.message || String(e));
  } finally {
    syncingItems.delete(mappingKeyFor(item));
    endOperation();
  }
}

/** 锁空闲后把 dirty 队列里的条目逐条补推；仍撞锁则留待下一轮。 */
async function flushPendingAutoSync(): Promise<void> {
  if (flushingAutoSync || pendingAutoSync.size === 0) return;
  flushingAutoSync = true;
  try {
    for (const entry of pendingAutoSync.snapshot()) {
      if (syncingItems.has(entry.key)) {
        if (pendingAutoSync.recordBusy(entry.key)) {
          notifyAutoSyncDeferredGiveUp(entry.key);
        }
        continue;
      }
      if (!beginOperation("autosync")) {
        if (pendingAutoSync.recordBusy(entry.key)) {
          notifyAutoSyncDeferredGiveUp(entry.key);
        }
        break;
      }
      pendingAutoSync.done(entry.key);
      await runAutoSync(entry.payload);
    }
  } finally {
    flushingAutoSync = false;
    if (pendingAutoSync.size) scheduleAutoSyncFlush();
  }
}

function scheduleAutoSync(item: Zotero.Item, delay = 2000): void {
  // 队列 / 去重键带库作用域：不同库的同 key 条目不再互相阻塞
  const itemKey = mappingKeyFor(item);
  const existing = autoSyncTimers.get(itemKey);
  if (existing) {
    clearTimeout(existing);
  }

  // Zotero 10 已移除 Zotero.setTimeout，使用标准全局定时器
  const timerId = setTimeout(() => {
    autoSyncTimers.delete(itemKey);
    // 与批量同步/回流互斥。旧实现撞锁直接 return（本次变更永久丢失），
    // 现在登记为 dirty，由 onRelease 或兜底定时器在锁释放后补推。
    if (syncingItems.has(itemKey) || !beginOperation("autosync")) {
      pendingAutoSync.enqueue(itemKey, item);
      ztoolkit.log(
        "Auto-sync deferred: another operation in progress",
        itemKey,
      );
      scheduleAutoSyncFlush();
      return;
    }
    void runAutoSync(item);
  }, delay);

  autoSyncTimers.set(itemKey, timerId);
}

async function onNotify(
  event: string,
  type: string,
  ids: Array<string | number>,
  extraData: { [key: string]: any },
) {
  // 自动同步：监听 item 的 add/modify 事件
  if (type !== "item" || (event !== "modify" && event !== "add")) return;

  if (!getPref("autoSyncEnabled")) return;

  const autoSyncTag = String(getPref("autoSyncTag") || "").trim();
  const autoSyncOnModify = Boolean(getPref("autoSyncOnModify"));
  if (!autoSyncTag && !autoSyncOnModify) return;

  for (const itemId of ids) {
    const rawItem = Zotero.Items.get(itemId);
    if (!rawItem) continue;

    // 批注/附件修改时，需要找到其归属的常规条目
    const item = resolveRegularItem(rawItem);
    if (!item) continue;

    // 文献库范围：未配置时默认排除订阅(feed)库；配置后按白名单
    if (!isAutoSyncLibrary(item.libraryID)) continue;

    // 不再因「该条目正在自动同步」直接丢弃事件：防抖 timer 会把变更
    // 合并到 dirty 队列，正在跑的那一轮结束后补推，避免中途编辑丢失。
    const itemKey = item.key;

    // 插件自己写 extra / AI 子笔记触发的事件：extraData 里的一次性 token
    // 匹配才跳过。不再按时间窗吞事件——用户紧跟其后的真实编辑必须照常入队
    if (consumeSelfSaveEvent(itemKey, extraData?.[itemId])) continue;

    const tags = getItemTags(item);
    const shouldSyncByTag = autoSyncTag && tags.includes(autoSyncTag);
    const shouldSyncByModify = autoSyncOnModify && event === "modify";
    if (!shouldSyncByTag && !shouldSyncByModify) continue;

    scheduleAutoSync(item);
  }
}

async function onPrefsEvent(type: string, data: { [key: string]: any }) {
  switch (type) {
    case "load":
      registerPrefsScripts(data.window);
      break;
    default:
      return;
  }
}

function registerPrefs() {
  const rootURI = `chrome://${addon.data.config.addonRef}/`;
  // reload 会重复注册，先移除同插件旧 pane，避免设置侧栏出现重复入口
  try {
    const existing =
      (
        Zotero.PreferencePanes as unknown as {
          pluginPanes?: Array<{ id: string; pluginID: string }>;
        }
      ).pluginPanes || [];
    for (const p of existing) {
      if (p.pluginID === addon.data.config.addonID) {
        Zotero.PreferencePanes.unregister(p.id);
      }
    }
  } catch {
    // 去重失败不影响注册
  }
  Zotero.PreferencePanes.register({
    id: PREFERENCES_PANE_ID,
    pluginID: addon.data.config.addonID,
    src: rootURI + "content/preferences.xhtml",
    label: getString("prefs-title"),
    image: rootURI + "content/icons/favicon.png",
  });
}

function registerStyleSheet(win: Window) {
  const doc = win.document;
  const root = doc.documentElement;
  if (!root) return;
  // 避免重复注入
  if (styleSheetRegistry.has(win)) return;
  const styles = doc.createElement("link");
  styles.rel = "stylesheet";
  styles.href = `chrome://${addon.data.config.addonRef}/content/zoteroPane.css`;
  styles.type = "text/css";
  root.appendChild(styles);
  styleSheetRegistry.set(win, styles);
}

export default {
  onStartup,
  onShutdown,
  onMainWindowLoad,
  onMainWindowUnload,
  onNotify,
  onPrefsEvent,
};
