import { expect } from "chai";

const storage: Record<string, any> = {};
const PREF_PREFIX = "extensions.zotero.zoterowpsnotesync.";

(globalThis as any).Zotero = {
  Prefs: {
    get: (key: string) => storage[key],
    set: (key: string, value: any) => {
      storage[key] = value;
    },
  },
  log: () => {},
};

(globalThis as any).ztoolkit = {
  log: () => {},
};

/** 读写一律走 Zotero.Prefs（各测试文件共享同一 mock 实例，直写 storage 会失配） */
function setMockPref(suffix: string, value: unknown): void {
  (globalThis as any).Zotero.Prefs.set(PREF_PREFIX + suffix, value);
}

describe("sync 共享工具", function () {
  describe("getDefaultExtractOptions", function () {
    let getDefaultExtractOptions: typeof import("../src/utils/extractOptions").getDefaultExtractOptions;

    before(async function () {
      const mod = await import("../src/utils/extractOptions");
      getDefaultExtractOptions = mod.getDefaultExtractOptions;
    });

    beforeEach(function () {
      for (const k of [
        "syncIncludeAbstract",
        "syncIncludeAttachments",
        "syncIncludeAnnotations",
        "syncIncludeTags",
        "syncIncludeNotes",
      ]) {
        setMockPref(k, undefined);
      }
    });

    it("偏好缺失时默认全部开启", function () {
      expect(getDefaultExtractOptions()).to.deep.equal({
        includeAbstract: true,
        includeAttachments: true,
        includeAnnotations: true,
        includeTags: true,
        includeNotes: true,
      });
    });

    it("读取 sync* 偏好（显式键映射，非字符串拼接）", function () {
      setMockPref("syncIncludeAbstract", false);
      setMockPref("syncIncludeNotes", false);
      setMockPref("syncIncludeTags", true);
      expect(getDefaultExtractOptions()).to.deep.equal({
        includeAbstract: false,
        includeAttachments: true,
        includeAnnotations: true,
        includeTags: true,
        includeNotes: false,
      });
    });

    it("非布尔值强制转布尔", function () {
      setMockPref("syncIncludeAttachments", 0);
      setMockPref("syncIncludeAnnotations", 1);
      const opts = getDefaultExtractOptions();
      expect(opts.includeAttachments).to.equal(false);
      expect(opts.includeAnnotations).to.equal(true);
    });
  });

  describe("selfSave", function () {
    let markSelfSave: typeof import("../src/utils/selfSave").markSelfSave;
    let isSelfSave: typeof import("../src/utils/selfSave").isSelfSave;

    before(async function () {
      const mod = await import("../src/utils/selfSave");
      markSelfSave = mod.markSelfSave;
      isSelfSave = mod.isSelfSave;
    });

    it("窗口期内视为自我保存，过期后失效", function () {
      const realNow = Date.now;
      try {
        let offset = 0;
        Date.now = () => realNow.call(Date) + offset;
        markSelfSave("EXTRACT-SELF-A");
        expect(isSelfSave("EXTRACT-SELF-A")).to.equal(true);
        expect(isSelfSave("EXTRACT-OTHER")).to.equal(false);
        offset = 11_000;
        expect(isSelfSave("EXTRACT-SELF-A")).to.equal(false);
      } finally {
        Date.now = realNow;
      }
    });

    it("容量超限时淘汰最早条目且不会卡死", function () {
      for (let i = 0; i < 1005; i++) markSelfSave(`EXTRACT-CAP${i}`);
      expect(isSelfSave("EXTRACT-CAP0")).to.equal(false);
      expect(isSelfSave("EXTRACT-CAP1004")).to.equal(true);
    });
  });
});
