import { markSelfSave, discardSelfSave } from "../../utils/selfSave";
import { saveZoteroItem } from "../pko/render/zoteroHtml";

const EXTRA_CRAFT_ID_KEY = "ZWS-Craft-Id";

/** 从条目 extra 读取冗余备份的 Craft documentId */
export function readCraftDocIdFromExtra(item: Zotero.Item): string | undefined {
  const extra = (item.getField("extra") as string) || "";
  for (const line of extra.split(/\r?\n/)) {
    const m = line.match(/^\s*ZWS-Craft-Id\s*:\s*(\S+)\s*$/i);
    if (m) return m[1];
  }
  return undefined;
}

/** 把 Craft documentId 冗余写入 extra（幂等，失败不阻断） */
export async function writeCraftDocIdToExtra(
  item: Zotero.Item,
  docId: string,
): Promise<void> {
  try {
    const base = ((item.getField("extra") as string) || "").replace(/\s+$/, "");
    const lines = base
      ? base.split(/\r?\n/).filter((l) => !/^\s*ZWS-Craft-Id\s*:/i.test(l))
      : [];
    const next = [...lines, `${EXTRA_CRAFT_ID_KEY}: ${docId}`].join("\n");
    if (next === base) return;
    item.setField("extra", next);
    const selfSaveMarker = markSelfSave(item.key);
    try {
      await saveZoteroItem(item, { notifierData: selfSaveMarker });
    } catch (e) {
      discardSelfSave(item.key, selfSaveMarker);
      throw e;
    }
    ztoolkit.log("Wrote craftDocId to item extra", item.key, docId);
  } catch (e) {
    ztoolkit.log("Write craftDocId to extra failed (non-fatal)", e);
  }
}

/** 清除 extra 中的 Craft 冗余行（映射文档被删时调用） */
export async function clearCraftDocIdFromExtra(
  item: Zotero.Item,
): Promise<void> {
  try {
    const base = ((item.getField("extra") as string) || "").replace(/\s+$/, "");
    const lines = base
      ? base.split(/\r?\n/).filter((l) => !/^\s*ZWS-Craft-Id\s*:/i.test(l))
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
    ztoolkit.log("Cleared craftDocId from item extra", item.key);
  } catch (e) {
    ztoolkit.log("Clear craftDocId from extra failed (non-fatal)", e);
  }
}
