import { expect } from "chai";
import { renderCraftTemplateMarkdown } from "../../src/modules/ui/craftTemplatePreview";

class PreviewNode {
  readonly children: PreviewNode[] = [];
  readonly attributes = new Map<string, string>();
  textContent = "";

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
  const root = new PreviewNode("div");
  renderCraftTemplateMarkdown(
    documentStub as unknown as Document,
    root as unknown as HTMLElement,
    markdown,
  );
  return root;
}

describe("Craft template card preview", function () {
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
