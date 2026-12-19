import { expect } from "chai";
import { renderItemTemplate, TEMPLATE_PRESETS } from "../src/utils/template";
import { buildNoteXml } from "../src/utils/xmlBuilder";
import type { ZoteroItemData } from "../src/utils/xmlBuilder";

function makeItem(overrides: Partial<ZoteroItemData> = {}): ZoteroItemData {
  return {
    key: "TESTKEY",
    title: "Example Title",
    itemType: "journalArticle",
    creators: ["Alice", "Bob"],
    date: "2025-07-27",
    year: "2025",
    abstract: "This is the abstract.",
    url: "https://example.com",
    DOI: "10.1000/example",
    publicationTitle: "Journal of Examples",
    tags: ["tag1", "tag2"],
    notes: [],
    attachments: [],
    annotations: [],
    citeKey: "example2025",
    ...overrides,
  };
}

describe("renderItemTemplate", function () {
  it("renders simple variables", function () {
    const item = makeItem();
    const result = renderItemTemplate("{{title}}", item);
    expect(result).to.equal("Example Title");
  });

  it("escapes XML by default", function () {
    const item = makeItem({ title: "<script>alert(1)</script>" });
    const result = renderItemTemplate("{{title}}", item);
    expect(result).to.equal("&lt;script&gt;alert(1)&lt;/script&gt;");
  });

  it("outputs raw XML with triple braces", function () {
    const item = makeItem({ title: "<b>bold</b>" });
    const result = renderItemTemplate("{{{title}}}", item);
    expect(result).to.equal("<b>bold</b>");
  });

  it("supports if blocks", function () {
    const item = makeItem({ abstract: "Some abstract" });
    const result = renderItemTemplate(
      "{{#if hasAbstract}}Yes{{else}}No{{/if}}",
      item,
    );
    expect(result).to.equal("Yes");
  });

  it("supports unless blocks", function () {
    const item = makeItem({ abstract: "" });
    const result = renderItemTemplate(
      "{{#unless hasAbstract}}Missing{{/unless}}",
      item,
    );
    expect(result).to.equal("Missing");
  });

  it("supports each blocks", function () {
    const item = makeItem({ tags: ["a", "b"] });
    const result = renderItemTemplate("{{#each tags}}{{.}} {{/each}}", item);
    expect(result.trim()).to.equal("a b");
  });

  it("renders the default body template without throwing", function () {
    const item = makeItem();
    const result = buildNoteXml(item);
    expect(result).to.include("Example Title");
  });

  it("keeps native columns short and the abstract in a separate highlight block", function () {
    const xml = buildNoteXml(makeItem());
    expect(xml).to.match(
      /<columns><column columnBackgroundColor="#EBF2FF">[\s\S]*Alice; Bob[\s\S]*<column columnBackgroundColor="#F2F2F2">[\s\S]*0 annotations · 0 notes[\s\S]*<\/columns>/,
    );
    expect(xml.indexOf("This is the abstract.")).to.be.greaterThan(
      xml.indexOf("</columns>"),
    );
    expect(xml).to.include(
      'highlightBlockBackgroundColor="#E6EEFA" highlightBlockBorderColor="#98C1FF"',
    );
    expect(buildNoteXml(makeItem(), "<p>{{title}}</p>")).to.equal(
      "<p>Example Title</p>",
    );
  });

  it("includes an LLM analysis child note in the WPS payload", function () {
    const item = makeItem({
      notes: [
        {
          title: "LLM analysis",
          content: "LLM_RESULT_SENTINEL",
          images: [],
        },
      ],
    });
    const result = buildNoteXml(item);
    expect(result).to.include("LLM_RESULT_SENTINEL");
  });

  it("renders the PaperNote preset with meta table and sections", function () {
    const preset = TEMPLATE_PRESETS.find((p) => p.id === "papernote");
    expect(preset, "papernote preset exists").to.exist;
    const item = makeItem({
      zoteroLink: "zotero://open-pdf/library/items/K1",
    });
    const result = renderItemTemplate(preset!.bodyTemplate, item);
    // 元数据表格：作者行、期刊红字、Local Link、DOI、摘要、标签
    expect(result).to.include("<table>");
    expect(result).to.include("Author:");
    expect(result).to.include('fontColor="#FF0000">Journal of Examples');
    expect(result).to.include('href="zotero://open-pdf/library/items/K1"');
    expect(result).to.include("DOI:");
    expect(result).to.include("Abstract:");
    expect(result).to.include("#tag1");
    // 三分区阅读骨架
    expect(result).to.include("Research Core");
    expect(result).to.include("Research Content");
    expect(result).to.include("Personal Summary");
    expect(result).to.include("Thought Inspiration");
    // 交替行底色
    expect(result).to.include('fontHighlightColor="#DBEEDD"');
    expect(result).to.include('fontHighlightColor="#F3FAF4"');
  });

  it("builds attachment links with the group ID and keeps user-library fixtures", function () {
    const item = makeItem({
      libraryID: 42,
      groupID: 7,
      zoteroLink: "zotero://select/groups/7/items/TESTKEY",
      attachments: [
        {
          key: "PDFKEY01",
          title: "Group PDF",
          isPDF: true,
        },
      ],
    });
    const result = renderItemTemplate(
      "{{#each attachments}}{{{zoteroOpenLink}}}{{/each}}",
      item,
    );
    expect(result).to.include("zotero://open-pdf/groups/7/items/PDFKEY01");
    expect(
      renderItemTemplate(
        "{{#each attachments}}{{{zoteroOpenLink}}}{{/each}}",
        makeItem({
          attachments: [{ key: "PDFKEY02", title: "Legacy PDF", isPDF: true }],
        }),
      ),
    ).to.include("zotero://open-pdf/library/items/PDFKEY02");
  });

  it("supports hyphenated variable names", function () {
    const item = makeItem({
      // @ts-expect-error - testing custom hyphenated field
      "custom-field": "custom-value",
    });
    const result = renderItemTemplate("{{custom-field}}", item);
    expect(result).to.equal("custom-value");
  });

  it("exposes annotation boolean flags", function () {
    const item = makeItem({
      annotations: [
        {
          key: "ANN1",
          type: "highlight",
          text: "highlighted text",
          comment: "my comment",
          color: "#ffd400",
          pageLabel: "1",
          sortIndex: "00001",
          authorName: "Alice",
          dateAdded: "2025-07-27",
          dateModified: "2025-07-27",
          tags: ["important"],
          position: { pageIndex: 0 },
        },
      ],
    });
    const result = renderItemTemplate(
      "{{#each annotations}}{{typeLabel}}|{{hasText}}|{{hasComment}}|{{hasImage}}|{{pageIndex}}|{{/each}}",
      item,
    );
    expect(result).to.equal("Highlight|true|true|false|1|");
  });

  it("groups annotations by color", function () {
    const item = makeItem({
      annotations: [
        {
          key: "ANN1",
          type: "highlight",
          text: "a",
          comment: "",
          color: "#ff6666",
          pageLabel: "1",
          sortIndex: "00001",
          authorName: "Alice",
          dateAdded: "2025-07-27",
          dateModified: "2025-07-27",
          tags: [],
        },
        {
          key: "ANN2",
          type: "highlight",
          text: "b",
          comment: "",
          color: "#5fb236",
          pageLabel: "2",
          sortIndex: "00002",
          authorName: "Alice",
          dateAdded: "2025-07-27",
          dateModified: "2025-07-27",
          tags: [],
        },
      ],
    });
    const result = renderItemTemplate(
      "{{#each annotationGroupsByColor}}{{colorName}}:{{items.length}};{{/each}}",
      item,
    );
    expect(result).to.include("Red:1");
    expect(result).to.include("Green:1");
  });

  describe("tag XML sanitization", function () {
    it("escapes XML metacharacters coming from Zotero tag names", function () {
      const item = makeItem({ tags: ["a&b"] });
      const result = renderItemTemplate("{{{tagsXmlDoc}}}", item);
      expect(result).to.equal("<tag>#a&amp;b</tag>");
    });

    it("replaces characters forbidden by WPS tag rules", function () {
      const item = makeItem({ tags: ["x<y", 'a:b*c"d'] });
      const result = renderItemTemplate("{{{tagsXmlDoc}}}", item);
      expect(result).to.equal("<tag>#x_y</tag> <tag>#a_b_c_d</tag>");
    });

    it("strips emoji and keeps multi-level tags readable", function () {
      const item = makeItem({ tags: ["笔记📚", "reading list"] });
      const result = renderItemTemplate("{{{tagsXmlDoc}}}", item);
      expect(result).to.equal("<tag>#笔记</tag> <tag>#reading/list</tag>");
    });
  });

  describe("lazy derived context", function () {
    function instrumentedItem() {
      const counters = { annotations: 0, notes: 0 };
      const wrap = (target: any, key: "annotations" | "notes") =>
        new Proxy(target, {
          get(t, prop, receiver) {
            counters[key]++;
            return Reflect.get(t, prop, receiver);
          },
        });
      const item = makeItem({
        annotations: [
          wrap(
            {
              text: "highlight",
              comment: "note",
              color: "#ffd400",
              pageLabel: "3",
              type: "highlight",
              tags: [],
            },
            "annotations",
          ),
        ],
        notes: [
          wrap({ title: "n1", content: "<p>hello</p>", images: [] }, "notes"),
        ],
      });
      return { item, counters };
    }

    it("does not touch annotations or notes for a title-only template", function () {
      const { item, counters } = instrumentedItem();
      const title = renderItemTemplate("[Zotero] {{title}}", item);
      expect(title).to.equal("[Zotero] Example Title");
      // 旧实现即使只渲染标题也会转换所有批注与子笔记
      expect(counters.annotations).to.equal(0);
      expect(counters.notes).to.equal(0);
    });

    it("still computes derivatives when the template uses them", function () {
      const { item, counters } = instrumentedItem();
      const out = renderItemTemplate(
        "{{#each annotations}}{{seq}}:{{text}}{{/each}}",
        item,
      );
      expect(out).to.equal("1:highlight");
      expect(counters.annotations).to.be.greaterThan(0);
    });

    it("computes each derived list only once per render", function () {
      const { item } = instrumentedItem();
      const out = renderItemTemplate(
        "{{#each annotations}}{{text}}{{/each}}{{#each annotations}}{{text}}{{/each}}",
        item,
      );
      expect(out).to.equal("highlighthighlight");
    });
  });
});
