/** ui 共享小工具：与具体界面无关 */
import { parseMappingKey } from "../syncMapping";
import { getPref } from "../../utils/prefs";

/**
 * 最小可用 AbortSignal 回退实现。
 *
 * 插件沙箱可能没有全局 AbortController；旧回退只造了 `{aborted}` 假信号，
 * 下游（CraftClient.request/sleep、分析 provider）会调用
 * `addEventListener("abort", ...)` → TypeError「externalSignal.addEventListener
 * is not a function」，Craft 同步整条链被吞掉。这里补齐 EventTarget 语义，
 * 兼容 `{once:true}` 与已 abort 后注册立即触发。
 */
export class FallbackAbortSignal {
  aborted = false;
  private listeners = new Map<
    (this: unknown, ev: unknown) => unknown,
    { once: boolean }
  >();

  addEventListener(
    type: string,
    listener: ((this: unknown, ev: unknown) => unknown) | null,
    options?: boolean | { once?: boolean },
  ): void {
    if (type !== "abort" || typeof listener !== "function") return;
    if (this.aborted) {
      // 与原生一致：已 abort 时新注册的监听器立即收到一次
      if ((typeof options === "object" && options?.once) !== true) {
        this.listeners.set(listener, { once: false });
      }
      try {
        listener.call(undefined, { type: "abort", target: this });
      } catch (e) {
        if (typeof ztoolkit !== "undefined") {
          ztoolkit.log("FallbackAbortSignal listener error", e);
        }
      }
      return;
    }
    this.listeners.set(listener, {
      once: typeof options === "object" ? Boolean(options?.once) : false,
    });
  }

  removeEventListener(
    type: string,
    listener: ((this: unknown, ev: unknown) => unknown) | null,
  ): void {
    if (type === "abort" && typeof listener === "function") {
      this.listeners.delete(listener);
    }
  }

  /** 由 FallbackAbortController.abort() 调用 */
  _fire(): void {
    if (this.aborted) return;
    this.aborted = true;
    for (const [listener, opts] of Array.from(this.listeners.entries())) {
      if (opts.once) this.listeners.delete(listener);
      try {
        listener.call(undefined, { type: "abort", target: this });
      } catch (e) {
        if (typeof ztoolkit !== "undefined") {
          ztoolkit.log("FallbackAbortSignal listener error", e);
        }
      }
    }
  }
}

export class FallbackAbortController {
  readonly signal = new FallbackAbortSignal();
  abort(): void {
    this.signal._fire();
  }
}

/**
 * 优先使用真实 AbortController：沙箱全局缺失时从 Zotero 主窗口取构造器
 * （CraftClient 也用同一策略），都没有才用上面的完整回退。
 */
export function createAbortController(): AbortController {
  const g = globalThis as any;
  const Ctor =
    (typeof g.AbortController === "function" && g.AbortController) ||
    g.Zotero?.getMainWindow?.()?.AbortController;
  if (typeof Ctor === "function") return new Ctor() as AbortController;
  return new FallbackAbortController() as unknown as AbortController;
}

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
    const { libraryID, itemKey } = parseMappingKey(key);
    return Zotero.Items.getByLibraryAndKey(libraryID, itemKey) || undefined;
  } catch (e) {
    ztoolkit.log("findItemByKey failed", key, e);
  }
  return undefined;
}
