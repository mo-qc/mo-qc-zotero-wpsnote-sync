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

    it("uses only the saved visual template for extraction and can fall back to legacy preferences", function () {
      setMockPref("syncIncludeNotes", false);
      const include = {
        ...getDefaultExtractOptions(null),
        includeNotes: true,
        includeTags: false,
      };
      try {
        setMockPref(
          "readingTemplate",
          JSON.stringify({
            order: ["abstract", "annotations", "notes"],
            include,
          }),
        );
        expect(getDefaultExtractOptions()).to.deep.equal(include);
        expect(getDefaultExtractOptions(null).includeNotes).to.equal(false);
        setMockPref(
          "readingTemplate",
          JSON.stringify({
            order: ["abstract", "notes", "notes"],
            include,
          }),
        );
        expect(getDefaultExtractOptions().includeNotes).to.equal(false);
      } finally {
        setMockPref("readingTemplate", undefined);
      }
    });

    it("keeps the inherited layout and the other destination when saving or resetting one destination", async function () {
      const {
        readReadingTemplate,
        hasDestinationReadingTemplate,
        saveDestinationReadingTemplate,
        destinationReadingStyles,
      } = await import("../src/utils/readingTemplate");
      const include = getDefaultExtractOptions(null);
      const shared = {
        order: ["notes", "abstract", "annotations"] as const,
        include,
      };
      try {
        setMockPref("readingTemplate", JSON.stringify(shared));
        const inherited = readReadingTemplate("wps")!;
        saveDestinationReadingTemplate("craft", {
          ...inherited,
          order: ["abstract", "notes", "annotations"],
          include: { ...include, includeAnnotations: false },
          styles: destinationReadingStyles("craft"),
        });
        expect(hasDestinationReadingTemplate("craft")).to.equal(true);
        expect(readReadingTemplate("wps")).to.deep.equal(inherited);
        saveDestinationReadingTemplate("wps", {
          ...inherited,
          styles: destinationReadingStyles("wps"),
        });
        expect(
          getDefaultExtractOptions(readReadingTemplate("craft"))
            .includeAnnotations,
        ).to.equal(false);
        saveDestinationReadingTemplate("craft");
        expect(readReadingTemplate("craft")).to.deep.equal(inherited);
        expect(readReadingTemplate("wps")?.styles?.annotations).to.equal(
          "color",
        );
      } finally {
        setMockPref("readingTemplate", undefined);
      }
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
    let consumeSelfSaveEvent: typeof import("../src/utils/selfSave").consumeSelfSaveEvent;

    before(async function () {
      const mod = await import("../src/utils/selfSave");
      markSelfSave = mod.markSelfSave;
      consumeSelfSaveEvent = mod.consumeSelfSaveEvent;
    });

    it("token 匹配才判定为自我写入，过期 token 失效", function () {
      const realNow = Date.now;
      try {
        let offset = 0;
        Date.now = () => realNow.call(Date) + offset;
        const marker = markSelfSave("EXTRACT-SELF-A");
        expect(consumeSelfSaveEvent("EXTRACT-SELF-A", marker)).to.equal(true);
        expect(consumeSelfSaveEvent("EXTRACT-OTHER", marker)).to.equal(false);
        const stale = markSelfSave("EXTRACT-SELF-B");
        offset = 11_000;
        expect(consumeSelfSaveEvent("EXTRACT-SELF-B", stale)).to.equal(false);
      } finally {
        Date.now = realNow;
      }
    });

    it("容量超限时淘汰最早条目且不会卡死", function () {
      const markers = new Map<string, any>();
      for (let i = 0; i < 1005; i++) {
        const key = `EXTRACT-CAP${i}`;
        markers.set(key, markSelfSave(key));
      }
      expect(
        consumeSelfSaveEvent("EXTRACT-CAP0", markers.get("EXTRACT-CAP0")),
      ).to.equal(false);
      expect(
        consumeSelfSaveEvent("EXTRACT-CAP1004", markers.get("EXTRACT-CAP1004")),
      ).to.equal(true);
    });
  });
});
