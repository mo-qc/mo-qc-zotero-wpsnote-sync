/** ui 共享小工具：与具体界面无关 */
import { getPref } from "../../utils/prefs";

export const AbortControllerImpl =
  (globalThis as any).AbortController ||
  class {
    signal: { aborted: boolean };
    constructor() {
      this.signal = { aborted: false };
    }
    abort() {
      this.signal.aborted = true;
    }
  };

export function parseDefaultTags(): string[] {
  const raw = String(getPref("defaultTags") || "");
  return raw
    .split(/[,，;；]/)
    .map((t) => t.trim())
    .filter(Boolean);
}
export function formatSyncTime(timestamp: number): string {
  if (!timestamp) return "-";
  try {
    return new Date(timestamp).toLocaleString();
  } catch {
    return String(timestamp);
  }
}

export function escapeHtml(text: string): string {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

export function openUrlSafely(url: string): void {
  try {
    if (typeof (Zotero as any).launchURL === "function") {
      (Zotero as any).launchURL(url);
      return;
    }
  } catch (e: any) {
    ztoolkit.log("Zotero.launchURL failed", url, e?.message || String(e));
  }

  try {
    const internal = (Zotero as any).Utilities?.Internal;
    if (typeof internal?.openURL === "function") {
      internal.openURL(url);
      return;
    }
  } catch (e: any) {
    ztoolkit.log(
      "Zotero.Utilities.Internal.openURL failed",
      url,
      e?.message || String(e),
    );
  }

  // 兜底：使用系统默认浏览器打开
  try {
    const { nsIScriptSecurityManager } = Components.interfaces;
    const uri = Services.io.newURI(url, null, null);
    const principal = Services.scriptSecurityManager.createNullPrincipal(
      {} as any,
    );
    Cc["@mozilla.org/uriloader/external-protocol-service;1"]
      .getService(Ci.nsIExternalProtocolService)
      .loadURI(uri, { triggeringPrincipal: principal } as any);
  } catch (e: any) {
    ztoolkit.log("Failed to open URL", url, e?.message || String(e));
  }
}

export function findItemByKey(key: string): Zotero.Item | undefined {
  try {
    for (const lib of Zotero.Libraries.getAll()) {
      const item = (Zotero.Items as any).getByLibraryAndKey(lib.libraryID, key);
      if (item) return item;
    }
  } catch (e) {
    ztoolkit.log("findItemByKey failed", key, e);
  }
  return undefined;
}
