import { expect } from "chai";
import { parseBlocks } from "../../src/modules/pko/structure";
import { assemblePaper } from "../../src/modules/pko/ingest";

const source = [
  "# 标题",
  "普通段落",
  "| A |",
  "| --- |",
  "| 1 |",
  "$$x+1$$",
  "```ts",
  "const x = 1;",
  "```",
  "> 引用",
  "- 列表",
  "- [x] 复选框",
  "[^1]: 引用定义",
  '<annotation id="a1">',
  "原文全量",
  "评论",
  "</annotation>",
  "> [!note] 提示",
  "Figure 1. 图注",
  "---",
  "[链接卡片](https://example.com)",
  "![图片](asset.png)",
].join("\n");

describe("PKO block assembly", function () {
  it("recognizes every markdown block kind except manifest figures", function () {
    const blocks = parseBlocks(source);
    expect(new Set(blocks.map((block) => block.kind))).to.deep.equal(
      new Set([
        "heading",
        "paragraph",
        "table",
        "formula",
        "code",
        "quote",
        "list",
        "checkbox",
        "citation",
        "annotation",
        "callout",
        "caption",
        "separator",
        "linkcard",
        "image",
      ]),
    );
    expect(blocks.find((block) => block.kind === "annotation")?.md).to.equal(
      '<annotation id="a1">\n原文全量\n评论\n</annotation>',
    );
  });

  it("adds manifest figure blocks without changing source block ownership", async function () {
    const item = {
      libraryID: 1,
      id: 2,
      key: "BLOCKTEST",
      getField: () => "Block test",
    } as unknown as Zotero.Item;
    const pko = await assemblePaper(item, {
      sourceMode: "mineru",
      sections: [
        {
          sectionId: "s0",
          heading: "标题",
          path: "标题",
          level: 1,
          charStart: 0,
          charEnd: source.length,
          figures: [
            {
              label: "Figure 1",
              caption: "图注",
              path: "figures/1.png",
            },
          ],
          tables: [],
          equationCount: 1,
        },
      ],
      source: { kind: "mineru-cache", attachmentId: 9, cacheDir: "/cache" },
      sourceFingerprint: "fingerprint",
      markdown: source,
      parseQueued: false,
      totalPages: undefined,
      cacheFingerprint: undefined,
    });
    expect(pko.blocks[pko.blockOrder.at(-1)!].kind).to.equal("figure");
    expect(pko.blocks[pko.blockOrder.at(-1)!].owner).to.equal("source");
    expect(pko.sections[0].equationCount).to.equal(1);
  });
});
