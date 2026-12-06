/**
 * WPS 端改动轮询提醒（受控双向的"主动发现"环节）。
 * 定期比对映射中的 noteModified 基准，发现 WPS 端新改动时弹汇总窗，
 * 由用户决定是否批量拉取——不自动覆盖、不自动回流。
 */
import { getPref, getCraftConfig } from "../utils/prefs";
import {
  getAllMappings,
  getCraftBaseline,
  removeMappedNote,
  clearTargetMapping,
  parseMappingKey,
} from "./syncMapping";
import { beginOperation, endOperation, getClient } from "./syncEngine";
import {
  getCraftClient,
  CraftError,
  extractLastModified,
  type CraftClient,
} from "./craftClient";
import { clearCraftDocIdFromExtra } from "./craftSync";
import { runWithConcurrency } from "../utils/concurrencyHelper";
import { pullFromCraft, pullFromWps } from "./ui";
import { applyNativeDialogStyles } from "../utils/nativeStyles";
import { getString } from "../utils/locale";

type ChangedEntry = { key: string; wpsTime: string; target: "wps" | "craft" };

let pollTimer: ReturnType<typeof setTimeout> | null = null;
/** 插件关闭后置位：不再发起新一轮检测，也不再弹改动对话框 */
let pollerStopped = false;
let polling = false;
/** pollOnce 开始时间（僵尸保护用），0 表示当前无进行中的轮询 */
let pollingSince = 0;
/** 已提醒过的改动（itemKey → WPS 端 update_time），同一批改动只提醒一次 */
const notified = new Map<string, string>();
/** notified 上限：防止长期运行无界增长（超限时淘汰最早条目，Map 保插入序） */
const NOTIFIED_MAX = 2000;

function markNotified(key: string, time: string): void {
  notified.set(key, time);
  if (notified.size > NOTIFIED_MAX) {
    const oldest = notified.keys().next().value;
    if (oldest !== undefined) notified.delete(oldest);
  }
}

export function startChangePoller(): void {
  pollerStopped = false;
  if (pollTimer !== null) return; // 防多窗口重复启动
  scheduleNext();
}

export function stopChangePoller(): void {
  pollerStopped = true;
  if (pollTimer !== null) {
    clearTimeout(pollTimer);
    pollTimer = null;
  }
}

/** 设置变更后立即重启轮询（关→开即时生效，间隔变更下轮生效） */
export function restartChangePoller(): void {
  stopChangePoller();
  startChangePoller();
}

function scheduleNext(): void {
  // 每轮排程前读开关：关闭时不再排程，自然停止
  if (getPref("changePollEnabled") === false) {
    pollTimer = null;
    return;
  }
  const minutes = Math.max(5, Number(getPref("changePollInterval")) || 30);
  // Zotero 10 已移除 Zotero.setTimeout，使用标准全局定时器
  pollTimer = setTimeout(
    () => {
      pollTimer = null;
      void pollOnce().catch((e) => ztoolkit.log("change poll failed", e));
      scheduleNext();
    },
    minutes * 60 * 1000,
  );
}

export interface PollOnceOptions {
  /**
   * true（默认，后台轮询）：清理孤儿/失效映射、记录已提醒标记、弹出汇总对话框。
   * false（MCP / agent 工具等外部只读调用）：只做检测——不改映射、不写 Zotero、
   * 不更新已提醒标记、不弹窗，避免「只读」工具产生本地写副作用或阻塞在用户对话框上。
   */
  interactive?: boolean;
}

/**
 * 执行一轮检测：并发比对映射中各笔记的 WPS 端 update_time 与同步基准。
 * 返回新检出的 {key, wpsTime} 列表（已提醒过的同一批改动不重复返回）。
 */
export async function pollOnce(
  options: PollOnceOptions = {},
): Promise<string[]> {
  if (pollerStopped) return [];
  const interactive = options.interactive !== false;
  if (polling) {
    // 僵尸保护：上一轮超过 5 分钟未结束（如宿主中断导致 finally 未执行）
    // 时强制重置，避免轮询永久空转
    if (pollingSince && Date.now() - pollingSince > 5 * 60_000) {
      ztoolkit.log("pollOnce: stale polling flag reset");
      polling = false;
    } else {
      return [];
    }
  }
  polling = true;
  pollingSince = Date.now();
  try {
    let wpsClient: ReturnType<typeof getClient> | undefined;
    try {
      wpsClient = getClient();
    } catch {
      wpsClient = undefined; // WPS MCP 未配置：只走 Craft 检测
    }
    const craftCfg = getCraftConfig();
    const craftClient =
      craftCfg.link && craftCfg.token
        ? getCraftClient(craftCfg.link, craftCfg.token)
        : undefined;
    if (!wpsClient && !craftClient) return []; // 两端都未配置时静默跳过
    // 检测阶段与同步/回流互斥，避免读到同步中途的基准造成误报；
    // 弹窗等待用户操作前释放锁，不阻塞用户手动同步。
    if (!beginOperation("poll")) return [];
    let changed: ChangedEntry[];
    try {
      changed = await detectChanges(wpsClient, craftClient, interactive);
    } finally {
      endOperation();
    }
    if (interactive && changed.length && !pollerStopped) {
      // key 按端隔离：双目标条目同轮两端都变时，单槽会互相覆盖导致下轮重复提醒
      for (const c of changed) markNotified(`${c.key}:${c.target}`, c.wpsTime);
      await showChangeDialog(changed);
    }
    return changed.map((c) => c.key);
  } finally {
    polling = false;
    pollingSince = 0;
  }
}

/**
 * 一次性拉取全部 WPS 笔记的 update_time 索引。
 * 失败（未配置/网络/鉴权）返回 null，由调用方退回逐条 get_note_info。
 */
async function loadWpsUpdateTimes(
  client: ReturnType<typeof getClient>,
): Promise<Map<string, number> | null> {
  try {
    return await client.getNoteUpdateTimes();
  } catch (e) {
    ztoolkit.log("Poller: list_notes failed, fallback per-note", e);
    return null;
  }
}

/**
 * 一次性拉取全部 Craft 文档的 lastModifiedAt 索引（fetchMetadata）。
 * 失败返回 null，由调用方退回逐文档 fetchBlocks。
 */
async function loadCraftModifiedTimes(
  client: CraftClient,
): Promise<Map<string, string> | null> {
  try {
    const res = await client.listDocuments({ fetchMetadata: true });
    const map = new Map<string, string>();
    for (const doc of res.items || []) {
      const id = String(doc.id || "");
      const modified = String(
        doc.lastModifiedAt || extractLastModified(doc) || "",
      );
      if (id && modified) map.set(id, modified);
    }
    return map;
  } catch (e) {
    ztoolkit.log("Poller: listDocuments failed, fallback per-document", e);
    return null;
  }
}

async function detectChanges(
  wpsClient: ReturnType<typeof getClient> | undefined,
  craftClient: CraftClient | undefined,
  /** 是否允许清理映射 / 回写 extra；只读检测传 false */
  mutate = true,
): Promise<ChangedEntry[]> {
  const mapping = getAllMappings();
  const entries = Object.entries(mapping).filter(
    ([, entry]) =>
      entry.lastSuccess &&
      (entry.noteModified || entry.craftNoteModified) &&
      (entry.noteId || entry.craftDocId),
  );
  if (!entries.length) return [];

  // 批量预取远端时间索引：list_notes / GET /documents 各一次请求拿到全量
  // update_time / lastModifiedAt，把「映射条数 × 1 次请求」降为固定 2 次。
  // 取不到（网络/鉴权失败）时索引为 null，退回逐条查询，不阻断轮询。
  const wpsTimes = wpsClient ? await loadWpsUpdateTimes(wpsClient) : null;
  const craftTimes = craftClient
    ? await loadCraftModifiedTimes(craftClient)
    : null;

  const results = await runWithConcurrency<
    [string, (typeof entries)[number][1]],
    ChangedEntry[] | null
  >(
    entries,
    async ([key, entry]) => {
      // 孤儿映射清理：条目已从 Zotero 删除时移除映射，避免每轮空查
      let item: Zotero.Item | undefined;
      // 映射键带 libraryID：群组库条目不再被误判为「用户库找不到」的孤儿
      const { libraryID, itemKey } = parseMappingKey(key);
      try {
        const found = await Zotero.Items.getByLibraryAndKey(libraryID, itemKey);
        if (!found || found.deleted) {
          if (mutate) {
            removeMappedNote(key);
            ztoolkit.log("Poller: orphan mapping cleared", key);
          } else {
            ztoolkit.log("Poller: orphan mapping detected (read-only)", key);
          }
          return null;
        }
        item = found;
      } catch (e) {
        ztoolkit.log("Poller: item lookup failed", key, e);
        return null;
      }

      // 双目标 entry（noteId + craftDocId 并存）两个分支各检测各的基准
      const out: ChangedEntry[] = [];

      // Craft 分支：craft 基准（ISO；兼容旧数据的 ISO noteModified）
      const craftBase = getCraftBaseline(entry);
      if (craftBase && entry.craftDocId && craftClient) {
        // 分区就绪：标记后的用户笔记区手改是预期行为（不属于"远端改动"，
        // 无需提醒回流）；标记前的 Zotero 区以 Zotero 为准，同样无需回流
        if (!entry.markerBlockId) {
          const prev = Date.parse(craftBase);
          if (Number.isFinite(prev)) {
            // 批量索引命中：无需额外请求
            const cached = craftTimes?.get(entry.craftDocId);
            if (cached !== undefined) {
              const curr = Date.parse(cached);
              if (
                Number.isFinite(curr) &&
                curr > prev &&
                notified.get(`${key}:craft`) !== cached
              ) {
                out.push({ key, wpsTime: cached, target: "craft" as const });
              }
            } else {
              // 索引未命中（文档不在列表中/拉取失败）→ 逐条校验
              try {
                const root = await craftClient.fetchBlocks(entry.craftDocId, {
                  maxDepth: 0,
                  fetchMetadata: true,
                });
                const remote = String(extractLastModified(root) || "");
                const curr = Date.parse(remote);
                if (
                  remote &&
                  Number.isFinite(curr) &&
                  curr > prev &&
                  notified.get(`${key}:craft`) !== remote
                ) {
                  out.push({ key, wpsTime: remote, target: "craft" as const });
                }
              } catch (e) {
                if (
                  e instanceof CraftError &&
                  (e.status === 404 || e.status === 400)
                ) {
                  // 文档已删（回收站）：清映射与 extra 冗余，下次同步走新建。
                  // 增量跳过先行后，同步路径不再做存在性校验，轮询成为唯一的悬空映射发现点。
                  // 只读检测（MCP/agent）只报告，不动映射与 extra。
                  if (mutate) {
                    // 仅 Craft 文档失效：清 Craft 目标字段，保留 WPS 映射
                    clearTargetMapping(key, "craft");
                    if (item) await clearCraftDocIdFromExtra(item);
                  }
                  ztoolkit.log(
                    "Poller: craft doc missing, mapping cleared",
                    key,
                  );
                } else {
                  ztoolkit.log("fetchBlocks failed during poll", key, e);
                }
              }
            }
          }
        }
      }

      // WPS 分支：noteModified 数字时间戳基准（ISO 说明是旧 Craft 数据，不属 WPS）。
      // 分区就绪（wpsMarkerBlockId 存在）时跳过：marker 后用户区手改是预期行为、
      // marker 前 Zotero 区以 Zotero 为准——与 Craft 分区就绪跳过检测对等。
      const wpsBase = String(entry.noteModified || "");
      if (
        wpsBase &&
        !/^\d{4}-\d{2}-\d{2}T/.test(wpsBase) &&
        entry.noteId &&
        wpsClient &&
        !entry.wpsMarkerBlockId
      ) {
        const baseNum = Number(wpsBase);
        if (Number.isFinite(baseNum)) {
          const cachedWps = wpsTimes?.get(entry.noteId);
          if (cachedWps !== undefined) {
            if (
              cachedWps > baseNum &&
              notified.get(`${key}:wps`) !== String(cachedWps)
            ) {
              out.push({
                key,
                wpsTime: String(cachedWps),
                target: "wps" as const,
              });
            }
          } else {
            try {
              const info = await wpsClient.getNoteInfo(entry.noteId);
              const wps = String(info.updateTime || "");
              if (wps && Number.isFinite(Number(wps))) {
                if (
                  Number(wps) > baseNum &&
                  notified.get(`${key}:wps`) !== wps
                ) {
                  out.push({ key, wpsTime: wps, target: "wps" as const });
                }
              }
            } catch (e) {
              ztoolkit.log("getNoteInfo failed during poll", key, e); // 单条失败跳过
            }
          }
        }
      }

      return out.length ? out : null;
    },
    { concurrency: 3 },
  );
  return results.flatMap((r) => r ?? []);
}

async function showChangeDialog(changed: ChangedEntry[]): Promise<void> {
  const items: Zotero.Item[] = [];
  const titles: string[] = [];
  const targetOf = new Map<string, "wps" | "craft">();
  for (const c of changed) {
    try {
      const { libraryID, itemKey } = parseMappingKey(c.key);
      const item = await Zotero.Items.getByLibraryAndKey(libraryID, itemKey);
      if (item && !item.deleted) {
        items.push(item);
        titles.push(String(item.getField("title") || c.key));
        targetOf.set(item.key, c.target);
      }
    } catch (e) {
      ztoolkit.log("resolve item failed", c.key, e);
    }
  }
  if (!items.length) return;

  const esc = (s: string) => Zotero.Utilities.htmlSpecialChars(s);
  const shown = titles
    .slice(0, 8)
    .map((t) => `<li>${esc(t.slice(0, 50))}</li>`)
    .join("");
  const more =
    titles.length > 8
      ? `<li class="zws-dialog-more">${getString("poll-more", { args: { n: titles.length } })}</li>`
      : "";

  const hasWps = changed.some((c) => c.target === "wps");
  const hasCraft = changed.some((c) => c.target === "craft");
  const headline =
    hasWps && hasCraft
      ? getString("poll-headline-both")
      : hasCraft
        ? getString("poll-headline-craft")
        : getString("poll-headline-wps");
  const desc =
    hasWps && hasCraft
      ? getString("poll-desc-both")
      : hasCraft
        ? getString("poll-desc-craft")
        : getString("poll-desc-wps");

  const dialogData: {
    _lastButtonId?: string;
    unloadLock?: { promise: Promise<void> };
  } = {};

  const dialog = new (ztoolkit as any).Dialog(1, 1)
    .addCell(0, 0, {
      tag: "div",
      namespace: "html",
      properties: {
        innerHTML: `
          <div class="zws-fluent-dialog">
            <div class="zws-dialog-title">${headline}</div>
            <p class="zws-dialog-body">${desc}</p>
            <ul class="zws-dialog-list">${shown}${more}</ul>
          </div>
        `,
      },
    })
    .addButton(getString("poll-btn-pull"), "pull")
    .addButton(getString("poll-btn-later"), "later")
    .setDialogData(dialogData);

  dialog.open(getString("dialog-generic-title"), {
    width: 480,
    height: 340,
    centerscreen: true,
    resizable: false,
    fitContent: true,
    noDialogMode: true,
  });
  applyNativeDialogStyles(dialog, dialogData);

  await dialog.dialogData.unloadLock!.promise;

  if (dialog.dialogData._lastButtonId === "pull") {
    const wpsItems: Zotero.Item[] = [];
    const craftItems: Zotero.Item[] = [];
    for (const it of items) {
      if (targetOf.get(it.key) === "craft") craftItems.push(it);
      else wpsItems.push(it);
    }
    if (wpsItems.length) await pullFromWps(wpsItems);
    if (craftItems.length) await pullFromCraft(craftItems);
  }
}
