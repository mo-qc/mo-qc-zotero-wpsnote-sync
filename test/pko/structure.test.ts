import { expect } from "chai";
import { parseBlocks, resolveSections } from "../../src/modules/pko/structure";

const markdown = "# 方法\r\n😀数据\r\n## 结果\r\n结论";

function section(
  sectionId: string,
  heading: string,
  charStart: number,
  charEnd: number,
) {
  return {
    sectionId,
    heading,
    level: 1,
    path: heading,
    charStart,
    charEnd,
    figures: [],
    tables: [],
    equationCount: 0,
  };
}

describe("PKO structure", function () {
  it("preserves host UTF-16 offsets across CJK, emoji and CRLF", function () {
    const manifest = {
      totalChars: 21,
      structure: { version: 3 },
      sections: [section("s0", "方法", 0, 12), section("s1", "结果", 12, 21)],
    };
    const result = resolveSections(markdown, manifest);
    expect(result.sourceMode).to.equal("mineru");
    expect(
      result.sections.map(({ charStart, charEnd }) =>
        markdown.slice(charStart, charEnd),
      ),
    ).to.deep.equal(["# 方法\r\n😀数据\r\n", "## 结果\r\n结论"]);
  });

  it("rebuilds a legacy manifest with nested two-character CJK headings", function () {
    const result = resolveSections(markdown, { structure: { version: 2 } });
    expect(result.sourceMode).to.equal("synthetic");
    expect(
      result.sections.map(({ sectionId, path, parentIndex }) => [
        sectionId,
        path,
        parentIndex,
      ]),
    ).to.deep.equal([
      ["syn0", "方法", undefined],
      ["syn1", "方法 › 结果", 0],
    ]);
  });

  it("rebuilds when a current manifest cuts a surrogate pair in half", function () {
    const result = resolveSections(markdown, {
      totalChars: markdown.length,
      structure: { version: 3 },
      sections: [section("s0", "方法", 0, 7)],
    });
    expect(result.sourceMode).to.equal("synthetic");
  });

  it("keeps multiline formulas, tables and fenced code intact", function () {
    const source =
      "# 方法\r\n$$\r\nx+1\r\n$$\r\n| A |\r\n| --- |\r\n| 1 |\r\n```md\r\n# literal\r\n```";
    const blocks = parseBlocks(source, 12);
    expect(blocks.map(({ kind, md }) => [kind, md])).to.deep.equal([
      ["heading", "# 方法"],
      ["formula", "$$\r\nx+1\r\n$$"],
      ["table", "| A |\r\n| --- |\r\n| 1 |"],
      ["code", "```md\r\n# literal\r\n```"],
    ]);
    expect(blocks[1].charStart).to.equal(18);
    expect(blocks.at(-1)?.charEnd).to.equal(12 + source.length);
  });

  describe("synthetic section ranges", function () {
    it("ignores headings inside multiline blocks", function () {
      const source = [
        "# 方法",
        "<!-- annotation",
        "## 批注标题",
        "-->",
        "$$",
        "## 公式内容",
        "$$",
        "# 结果",
      ].join("\r\n");
      expect(
        resolveSections(source, undefined).sections.map(
          (section) => section.heading,
        ),
      ).to.deep.equal(["方法", "结果"]);
    });

    it("keeps closed annotations intact and preserves text after unclosed ones", function () {
      const source =
        "<!-- annotation: 引文 -->\r\n<annotation>\r\n原文\r\n</annotation>\r\n<annotation>\r\n# 结果";
      expect(
        parseBlocks(source).map(({ kind, md }) => [kind, md]),
      ).to.deep.equal([
        ["annotation", "<!-- annotation: 引文 -->"],
        ["annotation", "<annotation>\r\n原文\r\n</annotation>"],
        ["annotation", "<annotation>"],
        ["heading", "# 结果"],
      ]);
    });

    it("preserves hierarchy and partitions the source without overlap", function () {
      const source = "导言\n# 方法\n## 子节\n内容\n# 结果\n结论";
      const result = resolveSections(source, undefined);
      expect(
        result.sections.map(({ path, parentIndex, charStart, charEnd }) => [
          path,
          parentIndex,
          source.slice(charStart, charEnd),
        ]),
      ).to.deep.equal([
        ["方法", undefined, "导言\n# 方法\n"],
        ["方法 › 子节", 0, "## 子节\n内容\n"],
        ["结果", undefined, "# 结果\n结论"],
      ]);
    });
  });
});
