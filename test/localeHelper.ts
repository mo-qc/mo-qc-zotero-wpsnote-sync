/**
 * 单测假 locale：解析真实 zh-CN ftl 并做 { $var } 插值。
 *
 * 背景：getString 依赖 addon.data.locale.current.formatMessagesSync，
 * 单测环境没有 Localization；若不装假 locale，getString 会回退成裸键名，
 * 依赖文案插值的断言（如 mergeSyncResults 的错误合并）会失真。
 * 以 ftl 文件为唯一真源，避免测试内手抄文案与 ftl 漂移。
 */
import * as fs from "node:fs";
import * as path from "node:path";
import { config } from "../package.json";

const FTL_DIR = path.join(__dirname, "..", "addon", "locale", "zh-CN");

function loadFtlMessages(): Record<string, string> {
  const messages: Record<string, string> = {};
  for (const file of ["addon.ftl", "preferences.ftl"]) {
    const p = path.join(FTL_DIR, file);
    if (!fs.existsSync(p)) continue;
    for (const line of fs.readFileSync(p, "utf8").split("\n")) {
      const m = line.match(/^([a-zA-Z0-9-]+)\s*=\s*(.*)$/);
      if (m) messages[m[1]] = m[2];
    }
  }
  return messages;
}

export function installFakeLocale(): void {
  const messages = loadFtlMessages();
  const g = globalThis as any;
  g.addon ||= { data: {} };
  g.addon.data ||= {};
  g.addon.data.locale = {
    current: {
      formatMessagesSync: (
        items: Array<{ id: string; args?: Record<string, unknown> }>,
      ) => {
        const req = items[0];
        if (!req) return [];
        const bare = req.id.startsWith(`${config.addonRef}-`)
          ? req.id.slice(config.addonRef.length + 1)
          : req.id;
        const tpl = messages[bare] || req.id;
        return [
          {
            value: tpl.replace(/\{ \$(\w+) \}/g, (_m, key) =>
              String(req.args?.[key] ?? ""),
            ),
            attributes: null,
          },
        ];
      },
    },
  };
}
