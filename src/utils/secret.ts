/**
 * 对敏感偏好值进行简单的混淆存储。
 * 这不是强加密，只是避免在 Zotero 偏好中直接明文保存 API Key。
 */

import { config } from "../../package.json";

function xorWithKey(text: string, key: string): string {
  let result = "";
  for (let i = 0; i < text.length; i++) {
    result += String.fromCharCode(
      text.charCodeAt(i) ^ key.charCodeAt(i % key.length),
    );
  }
  return result;
}

/** 编码版本前缀：让「明文 / 旧版混淆值 / 新版混淆值」可以被区分 */
const OBF_PREFIX = "obf:v1:";

export function encryptString(text: string): string {
  return OBF_PREFIX + btoa(xorWithKey(text, config.addonID));
}

/** 解码结果是否为可打印文本（旧混淆值解回明文必然可打印，乱码通常含控制字符） */
function looksPrintable(text: string): boolean {
  if (!text) return false;
  for (const ch of text) {
    const code = ch.codePointAt(0) ?? 0;
    if (code < 0x20 || code === 0x7f) return false;
  }
  return true;
}

export function decryptString(text: string): string | null {
  const raw = String(text || "");
  if (!raw) return null;
  if (raw.startsWith(OBF_PREFIX)) {
    try {
      return xorWithKey(atob(raw.slice(OBF_PREFIX.length)), config.addonID);
    } catch {
      return null;
    }
  }
  // 旧版无前缀混淆值：只有解出可打印文本才接受，否则按明文处理。
  // 旧实现对任何能 atob 的字符串都直接 XOR，会把合法的 Base64 形态明文
  // API key 变成乱码（用户没改配置却突然鉴权失败）。
  try {
    const decoded = xorWithKey(atob(raw), config.addonID);
    return looksPrintable(decoded) ? decoded : null;
  } catch {
    return null;
  }
}

/**
 * 生成 MCP Server 访问令牌：32 字节密码学随机数的 hex（64 字符）。
 * 沙箱里全局 crypto 不一定存在，回退到主窗口的 crypto；取不到就抛错，
 * 绝不退化成 Math.random() 之类的可预测令牌。
 */
export function generateAccessToken(byteLength = 32): string {
  const g = globalThis as any;
  const mainWindow = g.Zotero?.getMainWindow?.();
  const cryptoImpl =
    g.crypto || mainWindow?.crypto || mainWindow?.window?.crypto;
  if (!cryptoImpl?.getRandomValues) {
    throw new Error("Secure random source unavailable for token generation");
  }
  const bytes = new Uint8Array(byteLength);
  cryptoImpl.getRandomValues(bytes);
  return Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
}
