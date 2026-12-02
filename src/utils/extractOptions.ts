/**
 * 条目内容抽取选项：从 sync* 偏好读取 WPS/Craft 共用的默认值。
 *
 * prefs.js 键名与 ExtractOptions 字段一一对应（显式映射表，
 * 不再用字符串拼接 + as any 的隐式约定）。
 */
import type { ExtractOptions } from "../modules/zoteroItem";
import { getPref } from "./prefs";

type PluginPrefsMap = _ZoteroTypes.Prefs["PluginPrefsMap"];

const EXTRACT_PREF_KEYS: Record<keyof ExtractOptions, keyof PluginPrefsMap> = {
  includeAbstract: "syncIncludeAbstract",
  includeAttachments: "syncIncludeAttachments",
  includeAnnotations: "syncIncludeAnnotations",
  includeTags: "syncIncludeTags",
  includeNotes: "syncIncludeNotes",
};

/** WPS 与 Craft 同步共用的抽取选项默认值（偏好缺失时全部开启） */
export function getDefaultExtractOptions(): ExtractOptions {
  const read = (key: keyof ExtractOptions): boolean => {
    const val = getPref(EXTRACT_PREF_KEYS[key]);
    return val === undefined ? true : Boolean(val);
  };
  return {
    includeAbstract: read("includeAbstract"),
    includeAttachments: read("includeAttachments"),
    includeAnnotations: read("includeAnnotations"),
    includeTags: read("includeTags"),
    includeNotes: read("includeNotes"),
  };
}
