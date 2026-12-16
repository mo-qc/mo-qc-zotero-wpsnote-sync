import { expect } from "chai";
import { renderCraftBody, renderCraftLayout } from "../src/utils/craftLayout";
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

describe("Craft default layout v3", function () {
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
