import { getMcpConfig } from "../../utils/prefs";
import { getString } from "../../utils/locale";
import { markSelfSave, discardSelfSave } from "../../utils/selfSave";
import { saveZoteroItem } from "../pko/render/zoteroHtml";
import type { SyncErrorType, SyncOptions } from "../syncTypes";
import { WpsMcpClient } from "../wpsMcpClient";

export function getClient(options?: SyncOptions): WpsMcpClient {
  const config = getMcpConfig();

  const interfaceType = options?.interfaceType || config.interfaceType;
  const endpoint = options?.endpoint || config.endpoint;
  const apiKey = options?.apiKey || config.apiKey;

  if (!apiKey) {
    const label =
      interfaceType === "local"
        ? getString("err-auth-local")
        : getString("err-auth-cloud");
    throw new Error(getString("err-not-configured-wps", { args: { label } }));
  }

  return new WpsMcpClient({ interfaceType, endpoint, apiKey });
}

export function isMappingInvalidError(err: any): boolean {
  const msg = String(err?.message || "").toLowerCase();
  const patterns = [
    "note not found",
    "笔记不存在",
    "note 不存在",
    "invalid note_id",
    "note_id 无效",
    "已删除",
    "deleted",
  ];
  return patterns.some((p) => msg.includes(p));
}

export interface WpsSearchCandidate {
  note_id?: string;
  title?: string;
}

/**
 * WPS 标题搜索兑底的候选选择器（纯函数，可单测）。
 *
 * 匹配优先级：
 *   1. 精确等于模板渲染后的完整标题（默认含「[Zotero] 」前缀）；
 *   2. 标题内含唯一 item key（模板变量 {{itemKey}}，全局唯一）；
 *   3. 宽松包含文献标题（旧笔记/自改标题场景，最易误报，放最后）。
 * 每一级都先过滤 isOwnedByOther：同名文献场景下，搜索兑底命中
 * 已映射给其他条目的笔记并接管，会让两篇共写一篇互相覆盖
 * （Craft 侧同型逻辑已早有此校验，见 craftSync 搜索兑底注释）。
 */
export function pickWpsSearchMatch(
  candidates: WpsSearchCandidate[],
  ref: { templateTitle: string; itemTitle: string; itemKey: string },
  isOwnedByOther: (noteId?: string) => boolean,
): WpsSearchCandidate | undefined {
  const norm = (s?: string) =>
    String(s || "")
      .trim()
      .toLowerCase();
  const tpl = norm(ref.templateTitle);
  const dataTitle = norm(ref.itemTitle);
  if (!tpl && !dataTitle) return undefined;

  const available = candidates.filter(
    (c) => c.note_id && !isOwnedByOther(c.note_id),
  );
  return (
    (tpl && available.find((c) => norm(c.title) === tpl)) ||
    available.find((c) => norm(c.title).includes(norm(ref.itemKey))) ||
    (dataTitle && available.find((c) => norm(c.title).includes(dataTitle))) ||
    undefined
  );
}

export function classifyError(err: any): SyncErrorType {
  const code = (err as any)?.code;
  const msg = String(err?.message || "").toLowerCase();

  // 优先根据结构化错误码判断
  if (code !== undefined) {
    if (
      code === 401 ||
      code === 403 ||
      code === "UNAUTHORIZED" ||
      code === "AUTH_ERROR" ||
      code === "INVALID_API_KEY"
    ) {
      return "mcp";
    }
    if (
      code === 429 ||
      code === 500 ||
      code === 502 ||
      code === 503 ||
      code === 504 ||
      code === "RATE_LIMIT" ||
      code === "TIMEOUT" ||
      code === "EMPTY_RESPONSE"
    ) {
      return "network";
    }
    if (
      code === "NOTE_NOT_FOUND" ||
      code === "INVALID_NOTE_ID" ||
      code === "BLOCK_NOT_FOUND" ||
      code === "INVALID_CONTENT" ||
      code === "TOOL_ERROR"
    ) {
      return "mcp";
    }
    if (code === "IMAGE_ERROR" || code === "INSERT_IMAGE_FAILED") {
      return "image";
    }
  }

  if (
    msg.includes("network") ||
    msg.includes("timeout") ||
    msg.includes("abort") ||
    msg.includes("offline") ||
    msg.includes("connection") ||
    msg.includes("enet") ||
    msg.includes("econnrefused") ||
    msg.includes("无法连接") ||
    msg.includes("连接超时")
  ) {
    return "network";
  }
  if (
    msg.includes("mcp error") ||
    msg.includes("mcp tool error") ||
    msg.includes("mcp initialize") ||
    msg.includes("initialize http") ||
    msg.includes("未配置") ||
    msg.includes("未提供") ||
    msg.includes("未返回") ||
    msg.includes("api key") ||
    msg.includes("token") ||
    msg.includes("认证") ||
    msg.includes("鉴权") ||
    msg.includes("unauthorized") ||
    msg.includes("invalid") ||
    msg.includes("expired") ||
    msg.includes("bad request")
  ) {
    return "mcp";
  }
  if (
    msg.includes("image") ||
    msg.includes("图片") ||
    msg.includes("insert_image")
  ) {
    return "image";
  }
  return "other";
}

const EXTRA_NOTE_ID_KEY = "ZWS-Note-Id";

/** 从条目 extra 字段读取冗余备份的 WPS noteId */
export function readNoteIdFromExtra(item: Zotero.Item): string | undefined {
  const extra = (item.getField("extra") as string) || "";
  for (const line of extra.split(/\r?\n/)) {
    const m = line.match(/^\s*ZWS-Note-Id\s*:\s*(\S+)\s*$/i);
    if (m) return m[1];
  }
  return undefined;
}

/**
 * 把 noteId 冗余写入条目 extra 字段（映射丢失时可从条目自身恢复）。
 * 幂等：值未变化不保存，避免触发条目修改→自动同步循环；失败不阻断。
 */
export async function writeNoteIdToExtra(
  item: Zotero.Item,
  noteId: string,
): Promise<void> {
  try {
    const base = ((item.getField("extra") as string) || "").replace(/\s+$/, "");
    const lines = base
      ? base.split(/\r?\n/).filter((l) => !/^\s*ZWS-Note-Id\s*:/i.test(l))
      : [];
    const next = [...lines, `${EXTRA_NOTE_ID_KEY}: ${noteId}`].join("\n");
    if (next === base) return;
    item.setField("extra", next);
    // saveTx 触发的 modify 属于自我修改：标记后由 hooks.onNotify 过滤，
    // 避免自动同步再排一轮全量同步
    const selfSaveMarker = markSelfSave(item.key);
    try {
      await saveZoteroItem(item, { notifierData: selfSaveMarker });
    } catch (e) {
      discardSelfSave(item.key, selfSaveMarker);
      throw e;
    }
    ztoolkit.log("Wrote noteId to item extra", item.key, noteId);
  } catch (e) {
    ztoolkit.log("Write noteId to extra failed (non-fatal)", e);
  }
}

// 正常笔记可见集合缓存（回收站校验用）：批量同步期间共享，
// 避免每篇同步都拉一次 list_notes。
let visibleNotesCache: {
  client: WpsMcpClient;
  ids: Set<string>;
  ts: number;
} | null = null;
const VISIBLE_CACHE_TTL = 30_000;

export function invalidateVisibleWpsNotes(): void {
  visibleNotesCache = null;
}

export async function getVisibleNoteIds(
  client: ReturnType<typeof getClient>,
): Promise<Set<string>> {
  if (
    visibleNotesCache &&
    Date.now() - visibleNotesCache.ts < VISIBLE_CACHE_TTL &&
    (client === visibleNotesCache.client ||
      client.usesSameConnection(visibleNotesCache.client))
  ) {
    return visibleNotesCache.ids;
  }
  const all = await client.listNotes(1000);
  const ids = new Set(all.map((n) => String(n.note_id || "")).filter(Boolean));
  visibleNotesCache = { client, ids, ts: Date.now() };
  return ids;
}

/**
 * 清除条目 extra 中的 noteId 冗余行（映射笔记在 WPS 端被删除时调用，
 * 避免下次同步从 extra 恢复到已进回收站的 noteId）。失败不阻断。
 */
export async function clearNoteIdFromExtra(item: Zotero.Item): Promise<void> {
  try {
    const base = ((item.getField("extra") as string) || "").replace(/\s+$/, "");
    const lines = base
      ? base.split(/\r?\n/).filter((l) => !/^\s*ZWS-Note-Id\s*:/i.test(l))
      : [];
    const next = lines.join("\n");
    if (next === base) return;
    item.setField("extra", next);
    const selfSaveMarker = markSelfSave(item.key);
    try {
      await saveZoteroItem(item, { notifierData: selfSaveMarker });
    } catch (e) {
      discardSelfSave(item.key, selfSaveMarker);
      throw e;
    }
    ztoolkit.log("Cleared noteId from item extra", item.key);
  } catch (e) {
    ztoolkit.log("Clear noteId from extra failed (non-fatal)", e);
  }
}
