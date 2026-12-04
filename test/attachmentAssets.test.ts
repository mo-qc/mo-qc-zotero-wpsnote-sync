import { expect } from "chai";

const storage: Record<string, any> = {};
const g = globalThis as any;

// 各套件共享 globalThis.Zotero：只在缺少时创建，避免顶掉别人的 mock
if (!g.Zotero?.Prefs) {
  g.Zotero = {
    Prefs: {
      get: (key: string) => storage[key],
      set: (key: string, value: any) => {
        storage[key] = value;
      },
    },
    log: () => {},
  };
}
g.ztoolkit = g.ztoolkit || { log: () => {} };

interface ItemMockOptions {
  getByKey?: (key: string, libraryID: number) => any;
  getById?: (id: number) => any;
}

/** 真实 Zotero API：Items.get 只接收数值 ID；key 查询走 library scope。 */
function resetItemMock(options: ItemMockOptions = {}) {
  const calls = {
    byId: [] as number[],
    byKey: [] as Array<{ libraryID: number; key: string }>,
  };
  g.Zotero.Items = {
    get: (id: number) => {
      calls.byId.push(id);
      return options.getById?.(id);
    },
    getByLibraryAndKey: (libraryID: number, key: string) => {
      calls.byKey.push({ libraryID, key });
      return options.getByKey?.(key, libraryID);
    },
  };
  g.Zotero.File = {
    generateDataURI: (path: string, contentType: string) =>
      `data:${contentType};base64,${path}`,
  };
  return calls;
}

function makeImageAttachment(overrides: Record<string, any> = {}) {
  return {
    isAttachment: () => true,
    isImageAttachment: () => true,
    attachmentContentType: "image/png",
    getFilePath: () => "",
    getFilePathAsync: async () => "",
    ...overrides,
  };
}

describe("attachmentAssets（附件异步资源）", function () {
  let getAttachmentDataUrlAsync: typeof import("../src/modules/zoteroItem").getAttachmentDataUrlAsync;
  let hydrateAttachmentPaths: typeof import("../src/modules/zoteroItem").hydrateAttachmentPaths;

  before(async function () {
    const mod = await import("../src/modules/zoteroItem");
    getAttachmentDataUrlAsync = mod.getAttachmentDataUrlAsync;
    hydrateAttachmentPaths = mod.hydrateAttachmentPaths;
  });

  describe("getAttachmentDataUrlAsync", function () {
    it("本地图片附件：按 library + key 命中并生成 dataUrl", async function () {
      const calls = resetItemMock({
        getByKey: () =>
          makeImageAttachment({
            getFilePathAsync: async () => "/local/a.png",
          }),
      });
      expect(await getAttachmentDataUrlAsync("K1", 1)).to.equal(
        "data:image/png;base64,/local/a.png",
      );
      expect(calls.byKey).to.deep.equal([{ libraryID: 1, key: "K1" }]);
      expect(calls.byId).to.deep.equal([]);
    });

    it("同一 key 在不同 library 中只命中指定 library", async function () {
      resetItemMock({
        getByKey: (_key, libraryID) =>
          libraryID === 2
            ? makeImageAttachment({
                getFilePathAsync: async () => "/group/b.png",
              })
            : undefined,
      });
      expect(await getAttachmentDataUrlAsync("K2", 1)).to.equal(undefined);
      expect(await getAttachmentDataUrlAsync("K2", 2)).to.equal(
        "data:image/png;base64,/group/b.png",
      );
    });

    it("LINKED_URL / 未下载附件没有本地 path，不伪造 dataUrl", async function () {
      resetItemMock({
        getByKey: () =>
          makeImageAttachment({
            getFilePath: () => "",
            getFilePathAsync: async () => false,
          }),
      });
      expect(await getAttachmentDataUrlAsync("K3", 1)).to.equal(undefined);
    });

    it("getFilePathAsync 抛错时回退同步路径，不向外抛出", async function () {
      resetItemMock({
        getByKey: () =>
          makeImageAttachment({
            getFilePath: () => "/fallback/c.png",
            getFilePathAsync: async () => {
              throw new Error("remote unavailable");
            },
          }),
      });
      expect(await getAttachmentDataUrlAsync("K4", 1)).to.equal(
        "data:image/png;base64,/fallback/c.png",
      );
    });

    it("非图片附件返回 undefined", async function () {
      resetItemMock({
        getByKey: () => makeImageAttachment({ isImageAttachment: () => false }),
      });
      expect(await getAttachmentDataUrlAsync("K5", 1)).to.equal(undefined);
    });

    it("附件不存在返回 undefined", async function () {
      resetItemMock();
      expect(await getAttachmentDataUrlAsync("K6", 1)).to.equal(undefined);
    });

    it("两条路径都为空返回 undefined，不调用 generateDataURI", async function () {
      resetItemMock({ getByKey: () => makeImageAttachment() });
      let called = false;
      g.Zotero.File.generateDataURI = () => {
        called = true;
        return "data:image/png;base64,x";
      };
      expect(await getAttachmentDataUrlAsync("K7", 1)).to.equal(undefined);
      expect(called).to.equal(false);
    });

    it("generateDataURI 抛错时返回 undefined，不向外抛出", async function () {
      resetItemMock({
        getByKey: () =>
          makeImageAttachment({
            getFilePathAsync: async () => "/broken.png",
          }),
      });
      g.Zotero.File.generateDataURI = () => {
        throw new Error("read failed");
      };
      expect(await getAttachmentDataUrlAsync("K8", 1)).to.equal(undefined);
    });
  });

  describe("hydrateAttachmentPaths", function () {
    function makeData(attachments: any[], libraryID = 1) {
      return { attachments, libraryID } as any;
    }

    it("path 空缺时经 getFilePathAsync 回填", async function () {
      resetItemMock({
        getByKey: () =>
          makeImageAttachment({
            getFilePathAsync: async () => "/resolved/d.pdf",
          }),
      });
      const data = makeData([
        { key: "A1", title: "d", path: undefined },
        { key: "A2", title: "e", path: "" },
      ]);
      await hydrateAttachmentPaths(data);
      expect(data.attachments[0].path).to.equal("/resolved/d.pdf");
      expect(data.attachments[1].path).to.equal("/resolved/d.pdf");
    });

    it("异步确认文件不存在时清除同步 API 返回的失效 path", async function () {
      resetItemMock({
        getByKey: () =>
          makeImageAttachment({
            getFilePath: () => "/stale/missing.pdf",
            getFilePathAsync: async () => false,
          }),
      });
      const data = makeData([
        { key: "A3", title: "missing", path: "/stale/missing.pdf" },
      ]);
      await hydrateAttachmentPaths(data);
      expect(data.attachments[0].path).to.equal(undefined);
    });

    it("附件带数值 id 时优先按 id 查询", async function () {
      const calls = resetItemMock({
        getById: () =>
          makeImageAttachment({
            getFilePathAsync: async () => "/by/id.pdf",
          }),
      });
      const data = makeData([
        { id: 42, key: "A4", title: "id", path: undefined },
      ]);
      await hydrateAttachmentPaths(data);
      expect(data.attachments[0].path).to.equal("/by/id.pdf");
      expect(calls.byId).to.deep.equal([42]);
      expect(calls.byKey).to.deep.equal([]);
    });

    it("单个附件解析失败不阻塞其余附件，也不向外抛出", async function () {
      resetItemMock({
        getByKey: (key) =>
          key === "BAD"
            ? makeImageAttachment({
                getFilePathAsync: async () => {
                  throw new Error("boom");
                },
              })
            : makeImageAttachment({
                getFilePathAsync: async () => "/ok/f.pdf",
              }),
      });
      const data = makeData([
        { key: "BAD", title: "bad", path: undefined },
        { key: "GOOD", title: "good", path: undefined },
      ]);
      await hydrateAttachmentPaths(data);
      expect(data.attachments[0].path).to.equal(undefined);
      expect(data.attachments[1].path).to.equal("/ok/f.pdf");
    });

    it("附件已从库中删除时保持空缺", async function () {
      resetItemMock();
      const data = makeData([{ key: "GONE", title: "x", path: undefined }]);
      await hydrateAttachmentPaths(data);
      expect(data.attachments[0].path).to.equal(undefined);
    });
  });
});
