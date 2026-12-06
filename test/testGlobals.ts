/**
 * 新测试共用的 Zotero / ztoolkit 全局 mock：按 key 前缀模拟 PluginPrefs，
 * 返回的 restore() 会原样恢复全局（含「之前并不存在」的情况），避免套件间污染。
 */

const PREFS_PREFIX = "extensions.zotero.zoterowpsnotesync.";

export interface TestGlobals {
  /** 以插件 pref 短键（不含前缀）为键的存储，可直接读写做断言 */
  prefs: Map<string, unknown>;
  zotero: Record<string, any>;
  restore(): void;
}

export function installTestGlobals(
  options: {
    prefs?: Record<string, unknown>;
    zotero?: Record<string, unknown>;
  } = {},
): TestGlobals {
  const g = globalThis as any;
  const hadZotero = "Zotero" in g;
  const originalZotero = g.Zotero;
  const hadZtoolkit = "ztoolkit" in g;
  const originalZtoolkit = g.ztoolkit;

  const prefs = new Map<string, unknown>(Object.entries(options.prefs || {}));
  const shortKey = (key: string) =>
    key.startsWith(PREFS_PREFIX) ? key.slice(PREFS_PREFIX.length) : key;

  const zotero: Record<string, any> = {
    Prefs: {
      get: (key: string) => prefs.get(shortKey(key)),
      set: (key: string, value: unknown) => {
        prefs.set(shortKey(key), value);
        return true;
      },
      clear: (key: string) => {
        prefs.delete(shortKey(key));
      },
    },
    Libraries: { userLibraryID: 1 },
    ...(options.zotero || {}),
  };

  g.Zotero = zotero;
  g.ztoolkit = { log: () => {} };

  return {
    prefs,
    zotero,
    restore() {
      if (hadZotero) g.Zotero = originalZotero;
      else delete g.Zotero;
      if (hadZtoolkit) g.ztoolkit = originalZtoolkit;
      else delete g.ztoolkit;
    },
  };
}
