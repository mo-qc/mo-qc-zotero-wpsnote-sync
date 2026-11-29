import { expect } from "chai";

const storage: Record<string, any> = {};

interface MockItemOpts {
  key: string;
  title?: string;
  doi?: string;
  itemType?: string;
  regular?: boolean;
  pdfs?: { key: string; path?: string; annotations?: any[] }[];
  tags?: string[];
  notes?: string[];
}

let nextId = 1;

function makeItem(opts: MockItemOpts) {
  const pdfs = opts.pdfs || [];
  return {
    key: opts.key,
    id: nextId++,
    itemType: opts.itemType || "journalArticle",
    isRegularItem: () => opts.regular !== false,
    isPDFAttachment: () => false,
    getField: (n: string) => {
      if (n === "title") return opts.title || "";
      if (n === "DOI") return opts.doi || "";
      if (n === "publicationTitle") return "Test Journal";
      if (n === "date") return "2024-01-01";
      return "";
    },
    getCreators: () => [],
    getTags: () => (opts.tags || []).map((t) => ({ tag: t })),
    getNotes: () => (opts.notes || []).map((_, i) => 9000 + i),
    getAttachments: () => pdfs.map((p, i) => 500 + i),
    _pdfs: pdfs,
    _notes: opts.notes || [],
  };
}

type MockItem = ReturnType<typeof makeItem>;

const itemRegistry: Record<string, MockItem> = {};
const attachmentRegistry: Record<number, any> = {};
let collectionList: any[] = [];

function resetWorld() {
  for (const k of Object.keys(itemRegistry)) delete itemRegistry[k];
  for (const k of Object.keys(attachmentRegistry)) delete attachmentRegistry[k];
  collectionList = [];
}

function registerItem(item: MockItem) {
  itemRegistry[item.key] = item;
  item._pdfs.forEach((p, i) => {
    attachmentRegistry[500 + i] = {
      key: p.key,
      id: 500 + i,
      isPDFAttachment: () => true,
      getFilePath: () => p.path || `/storage/${p.key}/x.pdf`,
      getAnnotations: () => p.annotations || [],
      getField: (n: string) => (n === "contentType" ? "application/pdf" : ""),
      attachmentContentType: "application/pdf",
    };
  });
  item._notes.forEach((content, i) => {
    attachmentRegistry[9000 + i] = {
      id: 9000 + i,
      isNote: () => true,
      getNote: () => content,
      getField: (n: string) => (n === "title" ? "子笔记" : ""),
    };
  });
  return item;
}

(globalThis as any).IOUtils = { exists: async () => true };

// 仅含本用例必需的字段；不覆盖 Prefs/log——其他测试文件依赖各自的 Prefs storage
const myZoteroFields = {
  Libraries: { userLibraryID: 1 },
  ItemTypes: { getName: () => "journalArticle" },
  Items: {
    getByLibraryAndKey: (_lib: number, key: string) =>
      itemRegistry[key] || null,
    get: (x: any) =>
      Array.isArray(x)
        ? x.map((id) => itemRegistryById[id] || attachmentRegistry[id] || null)
        : itemRegistryById[x] || attachmentRegistry[x] || null,
    getAll: async () => Object.values(itemRegistry),
  },
  Search: class {
    libraryID = 1;
    conditions: Array<[string, string, string]> = [];
    addCondition(field: string, op: string, value: string) {
      this.conditions.push([field, op, value]);
    }
    async search() {
      const [field, , value] = this.conditions[0] || [];
      return Object.values(itemRegistry)
        .filter((it) => {
          if (field === "DOI")
            return (
              String(it.getField("DOI")).toLowerCase() ===
              String(value).toLowerCase()
            );
          if (field === "title")
            return String(it.getField("title"))
              .toLowerCase()
              .includes(String(value).toLowerCase());
          return false;
        })
        .map((it) => it.id);
    }
  },
  Collections: {
    getByLibrary: () => collectionList,
    get: (id: number) => collectionList.find((c) => c.id === id) || null,
  },
};

(globalThis as any).Zotero = {
  Prefs: {
    get: (key: string) => storage[key],
    set: (key: string, value: any) => {
      storage[key] = value;
    },
  },
  log: () => {},
  ...myZoteroFields,
};

const itemRegistryById: Record<number, MockItem> = {};
const origRegister = registerItem;
function register(item: MockItem) {
  origRegister(item);
  itemRegistryById[item.id] = item;
  return item;
}

(globalThis as any).ztoolkit = { log: () => {} };

describe("agentTools paper-deconstruction bridge", function () {
  let executeTool: (
    name: string,
    args: Record<string, unknown>,
  ) => Promise<{
    content: [{ type: "text"; text: string }];
    isError?: boolean;
  }>;
  let TOOL_DEFS: any[];

  before(async function () {
    const mod = await import("../src/modules/agentTools");
    executeTool = mod.executeTool;
    TOOL_DEFS = mod.TOOL_DEFS;
  });

  beforeEach(function () {
    resetWorld();
    for (const k of Object.keys(itemRegistryById)) delete itemRegistryById[k];
    // 其他测试文件会整体替换 globalThis.Zotero——按字段合并回本用例所需 mock
    const z = ((globalThis as any).Zotero ||= {});
    const prevLib = z.Libraries || {};
    Object.assign(z, myZoteroFields);
    // Libraries 合并而非覆盖：syncScope 等用例依赖其 get，本用例依赖 userLibraryID
    z.Libraries = { ...myZoteroFields.Libraries, ...prevLib };
    (globalThis as any).ztoolkit ||= { log: () => {} };
    (globalThis as any).IOUtils ||= { exists: async () => true };
  });

  it("注册了两个数据桥工具且均为只读", function () {
    const names = TOOL_DEFS.map((t) => t.spec.name);
    expect(names).to.include("zotero_find_papers");
    expect(names).to.include("zotero_get_paper_context");
    for (const n of ["zotero_find_papers", "zotero_get_paper_context"]) {
      const def = TOOL_DEFS.find((t) => t.spec.name === n);
      expect(def.spec.executionClass).to.equal("read");
      expect(def.needsConfirmation).to.not.be.true;
    }
  });

  describe("zotero_find_papers validate", function () {
    it("三种模式都缺时拒绝", async function () {
      const r = await executeTool("zotero_find_papers", {});
      expect(r.isError).to.be.true;
      expect(r.content[0].text).to.match(/selector/);
    });

    it("limit 越界拒绝", async function () {
      const r = await executeTool("zotero_find_papers", {
        all: true,
        limit: 500,
      });
      expect(r.isError).to.be.true;
    });
  });

  describe("selector 解析", function () {
    it("zotero://open-pdf 链接提取 key", async function () {
      const it = register(
        makeItem({ key: "ABCD1234", title: "Fuel Cell Paper" }),
      );
      const r = await executeTool("zotero_find_papers", {
        selector: "zotero://open-pdf/library/items/ABCD1234?page=2",
      });
      expect(r.isError).to.not.be.true;
      const out = JSON.parse(r.content[0].text);
      expect(out.matchCount).to.equal(1);
      expect(out.items[0].key).to.equal(it.key);
    });

    it("DOI 精确匹配（含前缀归一化）", async function () {
      register(
        makeItem({ key: "DOI00001", title: "X", doi: "10.1000/xyz123" }),
      );
      const r = await executeTool("zotero_find_papers", {
        selector: "https://doi.org/10.1000/xyz123",
      });
      const out = JSON.parse(r.content[0].text);
      expect(out.matchCount).to.equal(1);
      expect(out.items[0].key).to.equal("DOI00001");
    });

    it("题名包含匹配", async function () {
      register(makeItem({ key: "TITLE001", title: "Bipolar Plate Review" }));
      register(makeItem({ key: "TITLE002", title: "Unrelated Topic" }));
      const r = await executeTool("zotero_find_papers", {
        selector: "bipolar plate",
      });
      const out = JSON.parse(r.content[0].text);
      expect(out.matchCount).to.equal(1);
      expect(out.items[0].key).to.equal("TITLE001");
    });

    it("非论文类型且无 PDF 被排除", async function () {
      register(makeItem({ key: "FILM0001", itemType: "film", regular: true }));
      const r = await executeTool("zotero_find_papers", { all: true });
      const out = JSON.parse(r.content[0].text);
      expect(out.matchCount).to.equal(0);
    });

    it("返回 PDF 状态/批注计数/回链", async function () {
      register(
        makeItem({
          key: "STAT0001",
          title: "With PDF",
          pdfs: [
            {
              key: "ATT00001",
              path: "/storage/ATT00001/a.pdf",
              annotations: [{}, {}],
            },
          ],
        }),
      );
      const r = await executeTool("zotero_find_papers", { all: true });
      const out = JSON.parse(r.content[0].text);
      expect(out.items[0].status).to.equal("ok");
      expect(out.items[0].pdfCount).to.equal(1);
      expect(out.items[0].annotationCount).to.equal(2);
      expect(out.items[0].zoteroLink).to.match(/^zotero:\/\/open-pdf\//);
    });
  });

  describe("collection 模式", function () {
    it("层级路径匹配 + 子集合递归 + 跨集合去重", async function () {
      const parent = {
        id: 10,
        name: "多智能体",
        parentID: null,
        key: "PAR00001",
        getChildItems: () => [itemRegistry["COLL0001"]],
        getChildCollections: () => [child],
      };
      const child = {
        id: 11,
        name: "医疗",
        parentID: 10,
        key: "CHL00001",
        getChildItems: () => [
          itemRegistry["COLL0001"],
          itemRegistry["COLL0002"],
        ],
        getChildCollections: () => [],
      };
      collectionList = [parent, child];
      register(makeItem({ key: "COLL0001", title: "A" }));
      register(makeItem({ key: "COLL0002", title: "B" }));

      const r = await executeTool("zotero_find_papers", {
        collection: "多智能体/医疗",
      });
      const out = JSON.parse(r.content[0].text);
      expect(out.matchCount).to.equal(2);
      const keys = out.items.map((i: any) => i.key).sort();
      expect(keys).to.deep.equal(["COLL0001", "COLL0002"]);
    });

    it("同名集合返回歧义提示", async function () {
      const a = {
        id: 20,
        name: "综述",
        parentID: null,
        key: "DUP00001",
        getChildItems: () => [],
        getChildCollections: () => [],
      };
      const b = {
        id: 21,
        name: "综述",
        parentID: null,
        key: "DUP00002",
        getChildItems: () => [],
        getChildCollections: () => [],
      };
      collectionList = [a, b];
      const r = await executeTool("zotero_find_papers", {
        collection: "综述",
      });
      const out = JSON.parse(r.content[0].text);
      expect(out.ambiguity).to.have.length(2);
    });
  });

  describe("zotero_get_paper_context", function () {
    it("key 不存在返回 found:false", async function () {
      const r = await executeTool("zotero_get_paper_context", {
        key: "NOPE0000",
      });
      const out = JSON.parse(r.content[0].text);
      expect(out.found).to.be.false;
    });

    it("返回元数据 + 批注 + PDF 路径", async function () {
      register(
        makeItem({
          key: "CTX00001",
          title: "Context Paper",
          doi: "10.1/ctx",
          tags: ["PEMFC"],
          notes: ["my note"],
          pdfs: [
            {
              key: "ATTCTX1",
              path: "/storage/ATTCTX1/p.pdf",
              annotations: [
                {
                  annotationText: "highlighted",
                  annotationComment: "my thought",
                  annotationColor: "#5fb236",
                  annotationPageLabel: "3",
                },
              ],
            },
          ],
        }),
      );
      const r = await executeTool("zotero_get_paper_context", {
        key: "CTX00001",
      });
      const out = JSON.parse(r.content[0].text);
      expect(out.found).to.be.true;
      expect(out.title).to.equal("Context Paper");
      expect(out.pdfPaths).to.deep.equal(["/storage/ATTCTX1/p.pdf"]);
      expect(out.annotations).to.have.length(1);
      expect(out.annotations[0].comment).to.equal("my thought");
      expect(out.tags).to.deep.equal(["PEMFC"]);
      expect(out.notes).to.have.length(1);
      expect(out.pdfStatus).to.equal("ok");
    });

    it("key 缺失时 validate 拒绝", async function () {
      const r = await executeTool("zotero_get_paper_context", {});
      expect(r.isError).to.be.true;
    });
  });
});
