import { expect } from "chai";
import {
  bindCraftTemplateEditor,
  getCraftTemplateDraft,
  refreshCraftTemplatePreview,
  renderCraftTemplateMarkdown,
} from "../../src/modules/ui/craftTemplateEditor";
import { parseCraftTemplates } from "../../src/utils/craftLayout";

class PreviewNode {
  readonly children: PreviewNode[] = [];
  readonly attributes = new Map<string, string>();
  readonly commands = new Map<string, () => void>();
  readonly classList = { add() {} };
  textContent = "";
  id = "";
  checked = false;

  constructor(readonly localName: string) {}

  get firstChild() {
    return this.children[0];
  }

  get text(): string {
    return this.textContent + this.children.map((child) => child.text).join("");
  }

  append(...nodes: PreviewNode[]) {
    this.children.push(...nodes);
  }

  replaceChildren(...nodes: PreviewNode[]) {
    this.children.splice(0, this.children.length, ...nodes);
  }

  addEventListener(event: string, callback: () => void) {
    this.commands.set(event, callback);
  }

  byId(id: string): PreviewNode | undefined {
    return this.id === id
      ? this
      : this.children.map((child) => child.byId(id)).find(Boolean);
  }

  setAttribute(name: string, value: string) {
    this.attributes.set(name, value);
  }

  nodes(tag: string): PreviewNode[] {
    return [
      ...(this.localName === tag ? [this] : []),
      ...this.children.flatMap((child) => child.nodes(tag)),
    ];
  }
}

const documentStub = {
  createElementNS(namespace: string, tag: string): PreviewNode {
    expect(namespace).to.equal("http://www.w3.org/1999/xhtml");
    return new PreviewNode(tag);
  },
  createTextNode(text: string): PreviewNode {
    const node = new PreviewNode("#text");
    node.textContent = text;
    return node;
  },
};

function render(markdown: string) {
  const root = new PreviewNode("div", documentStub);
  renderCraftTemplateMarkdown(
    documentStub as unknown as Document,
    root as unknown as HTMLElement,
    markdown,
  );
  return root;
}

describe("Craft template card preview", function () {
  it("uses the existing JSON opt-in for the hint and preserves its save behavior", function () {
    const mount = new PreviewNode("div");
    mount.id = "zws-craft-template-editor";
    const document = {
      ...documentStub,
      createXULElement: (tag: string) => new PreviewNode(tag),
      getElementById: (id: string) => mount.byId(id),
    } as unknown as Document;
    const prefs = new Map<string, unknown>([
      ["craftTemplatesJson", JSON.stringify(parseCraftTemplates(""))],
    ]);
    const writes: string[] = [];
    const prefName = (key: string) => key.split(".").pop()!;
    const global = globalThis as unknown as { Zotero?: unknown };
    const original = global.Zotero;
    global.Zotero = {
      Prefs: {
        get: (key: string) => prefs.get(prefName(key)),
        set: (key: string, value: string) => {
          writes.push(prefName(key));
          prefs.set(prefName(key), value);
        },
      },
    };
    try {
      const markdown = "# 文献标题\n\n<callout>摘要</callout>";
      bindCraftTemplateEditor(document, () =>
        refreshCraftTemplatePreview(document, markdown, "示例文献"),
      );
      const checkbox = mount.byId("zws-craft-template-enabled")!;
      expect(checkbox.checked).to.be.false;
      expect(mount.text).to.include("示例文献 · 模板草稿");
      expect(mount.nodes("aside")).to.have.length(1);
      expect(mount.nodes("details")).to.be.empty;
      const sourceToggle = mount
        .nodes("button")
        .find((node) => node.attributes.has("aria-controls"))!;
      const sourceRegion = mount.byId(
        sourceToggle.attributes.get("aria-controls")!,
      )!;
      const source = mount.byId("zws-craft-template-markdown")!;
      expect(sourceToggle.type).to.equal("button");
      expect(sourceToggle.attributes.get("aria-expanded")).to.equal("false");
      expect(sourceRegion.hidden).to.be.true;
      expect(sourceRegion.children).to.include(source);
      expect(source.value).to.equal(markdown);
      sourceToggle.commands.get("click")!();
      expect(sourceToggle.attributes.get("aria-expanded")).to.equal("true");
      expect(sourceRegion.hidden).to.be.false;
      expect(source.value).to.equal(markdown);
      sourceToggle.commands.get("click")!();
      expect(sourceToggle.attributes.get("aria-expanded")).to.equal("false");
      expect(sourceRegion.hidden).to.be.true;
      expect(source.value).to.equal(markdown);
      expect(writes).to.be.empty;
      checkbox.checked = true;
      checkbox.commands.get("command")!();
      expect(writes).to.be.empty;
      expect(mount.text).to.include("实际显示以 Craft 为准");
      expect(mount.nodes("aside")).to.have.length(1);
      const draft = getCraftTemplateDraft(document)!;
      expect(draft.enabled).to.be.true;
      mount.byId("zws-craft-template-save")!.commands.get("command")!();
      expect(writes).to.deep.equal(["craftTemplatesJson"]);
      expect(JSON.parse(String(prefs.get("craftTemplatesJson")))).to.deep.equal(
        draft,
      );
    } finally {
      if (original === undefined) delete global.Zotero;
      else global.Zotero = original;
    }
  });

  it("renders the document's sections and native Markdown blocks in order", function () {
    const root = render(
      [
        '# <highlight color="#bfdbfe" colorDark="#1e3a5f">文献标题</highlight>',
        "> **作者** 陈某",
        "> 期刊 · 2026",
        "",
        "******",
        "## 自定义摘要标题",
        "<callout>",
        "第一行",
        "第二行</callout>",
        "### 我的笔记",
        "<caption>补充说明</caption>",
        "- 第一项",
        "  1. 嵌套项",
        "- [x] 完成项",
        "",
        "## 文献详情",
        "| 字段 | 内容 |",
        "| --- | :--- |",
        "| DOI | a&#124;b\\|c |",
        "",
        "```html",
        '<iframe src="test">',
        "## 代码里的标题",
        "```",
      ].join("\n"),
    );
    expect(root.children.map((node) => node.localName)).to.deep.equal([
      "section",
      "hr",
      "section",
      "section",
    ]);
    expect(root.nodes("h1")[0].text).to.equal("文献标题");
    expect(root.nodes("h2").map((node) => node.text)).to.deep.equal([
      "自定义摘要标题",
      "文献详情",
    ]);
    expect(root.nodes("h3")[0].text).to.equal("我的笔记");
    expect(root.nodes("mark")[0].attributes.get("style")).to.include("#bfdbfe");
    expect(root.nodes("blockquote")[0].text).to.equal("作者 陈某\n期刊 · 2026");
    expect(root.nodes("strong")[0].text).to.equal("作者");
    expect(root.nodes("aside")[0].text).to.equal("第一行\n第二行");
    expect(root.nodes("p")[0].text).to.equal("补充说明");
    expect(root.nodes("ul")[0].children).to.have.length(2);
    expect(root.nodes("ol")[0].text).to.equal("嵌套项");
    expect(root.nodes("ul")[0].children[1].text).to.equal("☑ 完成项");
    expect(root.nodes("th").map((node) => node.text)).to.deep.equal([
      "字段",
      "内容",
    ]);
    expect(root.nodes("td")[1].text).to.equal("a|b|c");
    expect(root.nodes("code")[0].text).to.include("## 代码里的标题");
    expect(root.nodes("iframe")).to.be.empty;
  });

  it("treats document HTML and unsafe colors as inert text", function () {
    const root = render(
      [
        "# &lt;script&gt;文献标题&lt;/script&gt; &amp; \\*字面量\\*",
        '<highlight color="yellow; background-image:url(evil)">注释</highlight>',
        '<highlight color="yellow" colorDark="rebeccapurple">注释</highlight>',
        '<highlight color="YELLOW">&lt;img&gt;</highlight>',
        '<callout><img src="evil" onerror="bad()"></callout>',
        "[查看](javascript:bad()) ![缩略图](https://example.com/image.png)",
      ].join("\n"),
    );
    expect(root.nodes("h1")[0].text).to.equal(
      "<script>文献标题</script> & *字面量*",
    );
    expect(root.nodes("script")).to.be.empty;
    expect(root.nodes("img")).to.be.empty;
    expect(root.nodes("a")).to.be.empty;
    expect(root.nodes("aside")[0].text).to.equal(
      '<img src="evil" onerror="bad()">',
    );
    expect(root.nodes("mark")).to.have.length(1);
    expect(root.nodes("mark")[0].text).to.equal("<img>");
    expect(root.nodes("mark")[0].attributes.get("style")).to.include("#fef3c7");
    expect(root.text).to.include('color="yellow; background-image:url(evil)"');
    expect(root.text).to.include('colorDark="rebeccapurple"');
    expect(root.text).to.include("查看 缩略图");
  });
});
