/**
 * 公共 XML/字符串处理工具，供模板引擎与 XML 构建器复用。
 */

export function escapeXml(text: string): string {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

/**
 * 链接协议白名单：http/https/mailto/doi/zotero（zotero:// 回链是同步内容的刚需，
 * doi: 统一规范化为 https://doi.org/）。其余显式协议（javascript:、data:、
 * vbscript:、file: 等）一律拒绝，由调用方降级为纯文本。
 * 判定前剔除控制字符与空白，避免 "java\nscript:" 之类的拆分绕过。
 */
export function sanitizeHref(href: string): string {
  const raw = String(href || "")
    .replace(/[\p{Cc}\s]/gu, "")
    .trim();
  if (!raw) return "";
  const match = /^([A-Za-z][A-Za-z0-9+.-]*):/.exec(raw);
  if (!match) {
    // 没有协议：相对路径 / 锚点 / 主机名，不具备脚本执行能力，原样保留
    return raw;
  }
  const protocol = match[1].toLowerCase();
  if (protocol === "doi") {
    const id = raw.slice(raw.indexOf(":") + 1).replace(/^\/+/, "");
    return id ? `https://doi.org/${id}` : "";
  }
  const allowed = new Set(["http", "https", "mailto", "zotero"]);
  return allowed.has(protocol) ? raw : "";
}

export function link(href: string, text: string): string {
  const safe = sanitizeHref(href);
  // 协议不被允许时降级为纯文本，绝不输出可点击的危险 href
  if (!safe) return escapeXml(text);
  return `<a href="${escapeXml(safe)}">${escapeXml(text)}</a>`;
}

function controlCharReplacer(_ch: string): string {
  // 使用回调动态判断字符码，避免在正则字面量中直接写控制字符范围。
  const code = _ch.charCodeAt(0);
  if (code < 0x20 && code !== 0x09 && code !== 0x0a && code !== 0x0d) {
    return "";
  }
  return _ch;
}

export function normalizeForXml(text: string): string {
  return text
    .replace(/[\s\S]/g, controlCharReplacer)
    .replace(/\r\n/g, "\n")
    .replace(/\r/g, "\n");
}

export function paragraph(text: string): string {
  if (!text) return "";
  const lines = normalizeForXml(text).split("\n");
  return lines.map((line) => `<p>${escapeXml(line) || "<br/>"}</p>`).join("");
}
