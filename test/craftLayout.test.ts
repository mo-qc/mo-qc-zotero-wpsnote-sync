import { expect } from "chai";
import { normalizeCraftMarkdownForWrite } from "../src/utils/craftMarkdown";
import {
  renderCraftBody,
  renderCraftLayout,
  parseCraftTemplates,
  createCraftTemplate,
} from "../src/utils/craftLayout";
import { identifyBuiltInBody, TEMPLATE_PRESETS } from "../src/utils/template";

import type { ZoteroItemData } from "../src/utils/xmlBuilder";

const item: ZoteroItemData = {
  key: "QATEST01",
  title: "A < B",
  itemType: "journalArticle",
  creators: ["QA"],
  abstract: "An abstract",
  tags: ["a/b (c)", "a/b (c)"],
  notes: [],
  attachments: [],
  annotations: [],
};

describe("Craft layout and templates", function () {
  it("converts rich-text scripts while preserving literal code and formulas", function () {
    const source = [
      "H<sub>2</sub>O, 10<sup>−2</sup>, reference<sup>13</sup>, x<sup>n</sup>.",
      "Formula $E=mc^2$.",
      "Inline `<sup>3</sup>`.",
      "```html",
      "H<sub>2</sub>O",
      "```",
    ].join("\n");
    expect(normalizeCraftMarkdownForWrite(source)).to.equal(
      source
        .replace("H<sub>2</sub>O,", "H₂O,")
        .replace("10<sup>−2</sup>", "10⁻²")
        .replace("reference<sup>13</sup>", "reference¹³")
        .replace("x<sup>n</sup>", "xⁿ"),
    );
  });

  describe("custom templates", function () {
    it("preserves legacy rendering until explicitly enabled", function () {
      const config = parseCraftTemplates("");
      expect(config.enabled).to.equal(false);
      expect(config.templates.map((t) => t.id)).to.deep.equal([
        "full",
        "quick",
        "evidence",
      ]);
      expect(
        renderCraftBody(item, "", "quick", JSON.stringify(config)),
      ).to.deep.equal(renderCraftBody(item, "", "quick"));
    });

    it("persists and renders module choices, order, headings and Craft styles", function () {
      const config = parseCraftTemplates("");
      config.enabled = true;
      const t = config.templates[0];
      t.accent = "forest";
      t.abstractStyle = "quote";
      t.detailsStyle = "list";
      t.separator = "strong";
      const abstract = t.modules.find((m) => m.id === "abstract")!;
      abstract.heading = "研究 <核心>";
      t.modules = [abstract, ...t.modules.filter((m) => m !== abstract)];
      t.modules.find((m) => m.id === "tags")!.enabled = false;
      const raw = JSON.stringify(config);
      expect(parseCraftTemplates(raw)).to.deep.equal(config);
      const md = renderCraftBody(item, "", "quick", raw).markdown;
      expect(md.indexOf("研究 &lt;核心&gt;")).to.be.lessThan(
        md.search(/^# <highlight/m),
      );
      expect(md).to.include('color="#d6f5f0" colorDark="#134e4a"');
      expect(md).to.include("> An abstract").and.include("******");
      expect(md)
        .not.to.include("<callout>")
        .and.not.to.include("#a_b_c")
        .and.not.to.include("| 字段 |");
      t.modules.find((m) => m.id === "abstract")!.enabled = false;
      expect(
        renderCraftBody(item, "", "full", JSON.stringify(config)).markdown,
      ).not.to.include("An abstract");
    });

    it("offers a plain, separator-free quick template without leaking hidden content", function () {
      const t = createCraftTemplate("quick");
      t.abstractStyle = "plain";
      t.separator = "none";
      const md = renderCraftLayout(item, "full", t);
      expect(md).to.include("An abstract");
      expect(md)
        .not.to.include("<callout>")
        .and.not.to.include("***")
        .and.not.to.include("文献详情");
    });

    it("rejects damaged preferences instead of silently changing synchronization content", function () {
      expect(() => parseCraftTemplates("{")).to.throw();
      const config = parseCraftTemplates("");
      config.templates[0].modules[0].id = "tags";
      expect(() => parseCraftTemplates(JSON.stringify(config))).to.throw(
        "Craft 模板配置无效",
      );
      const invalid = parseCraftTemplates("");
      invalid.activeId = "missing";
      expect(() => parseCraftTemplates(JSON.stringify(invalid))).to.throw();
      const empty = parseCraftTemplates("");
      empty.templates[0].modules.forEach((m) => {
        m.enabled = false;
      });
      expect(() => parseCraftTemplates(JSON.stringify(empty))).to.throw();
    });
  });

  it("preserves group routes from Zotero links or legacy groupID data", function () {
    const attachment = {
      key: "PDFKEY01",
      title: "Group PDF",
      isPDF: true,
    };
    expect(
      renderCraftLayout({
        ...item,
        zoteroLink: "zotero://open-pdf/groups/23/items/OLDPDF01",
        attachments: [attachment],
      }),
    ).to.include("zotero://open-pdf/groups/23/items/PDFKEY01");
    expect(
      renderCraftLayout({
        ...item,
        libraryID: 101,
        groupID: 23,
        attachments: [attachment],
      }),
    ).to.include("zotero://open-pdf/groups/23/items/PDFKEY01");
    expect(
      renderCraftLayout({
        ...item,
        libraryID: 101,
        attachments: [attachment],
      }),
    ).not.to.include("zotero://open-pdf");
  });
  it("renders a valid Zotero URI as a link in Craft document details", function () {
    const md = renderCraftLayout({
      ...item,
      zoteroLink: "zotero://select/groups/23/items/QATEST01",
    });
    expect(md).to.include(
      "| **Zotero** | [QATEST01](zotero://select/groups/23/items/QATEST01) |",
    );
    expect(
      renderCraftLayout({ ...item, zoteroLink: "javascript:alert(1)" }),
    ).not.to.include("javascript:");
  });

  it("keeps one title and emits normalized tags and ordered sections", function () {
    const md = renderCraftLayout(item);
    expect(md.match(/^# /gm)).to.have.length(1);
    expect(md).to.include('colorDark="#bfdbfe">A &lt; B');
    expect(md.match(/#a_b_c/g)).to.have.length(1);
    expect(md.indexOf("摘要")).to.be.lessThan(md.indexOf("文献详情"));
    expect(md).to.include("<callout>An abstract</callout>");
  });

  it("keeps long annotation text and separates the comment", function () {
    const md = renderCraftLayout({
      ...item,
      annotations: [
        {
          key: "ANN",
          type: "highlight",
          text: "甲".repeat(1500) + "乙",
          comment: "QA comment",
          color: "#ffd400",
          pageLabel: "2",
          sortIndex: "1",
          tags: [],
          authorName: "",
          dateAdded: "",
          dateModified: "",
        },
      ],
    });
    expect(md).to.include('(2/2) <highlight color="yellow">乙</highlight>');
    expect(md).to.include("<caption>💬 QA comment</caption>");
    expect(md).to.include("文献批注 · 1 条");
  });

  it("keeps bibliography as a table without letting a value add cells", function () {
    const md = renderCraftLayout({ ...item, citeKey: "a|b\nc" });
    expect(md).to.include("| 字段 | 内容 |\n| --- | --- |");
    expect(md).to.include("| **引用键** | a&#124;b c |");
    expect(renderCraftLayout(item, "minimal")).not.to.include("| 字段 |");
  });

  it("keeps quick and archive reading modes distinct", function () {
    const quick = renderCraftBody(item, "", "quick");
    expect(quick.native).to.equal(true);
    expect(quick.markdown).not.to.include("An abstract");
    expect(quick.markdown).not.to.include("文献详情");
    expect(renderCraftBody(item, "", "archive").markdown).to.include(
      "An abstract",
    );
  });

  it("routes all built-in bodies without claiming edited XML", function () {
    for (const preset of TEMPLATE_PRESETS) {
      const output = renderCraftBody(item, preset.bodyTemplate, "archive");
      expect(output.native).to.equal(true);
      expect(output.markdown.match(/^# /gm)).to.have.length(1);
      expect(output.markdown).to.include("<callout>An abstract</callout>");
      expect(output.markdown).not.to.include("Research Core");
      expect(
        identifyBuiltInBody(preset.bodyTemplate + "\n<p>Custom</p>"),
      ).to.equal(undefined);
    }
  });
});
