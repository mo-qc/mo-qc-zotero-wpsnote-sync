import { expect } from "chai";
import {
  markdownToHtml,
  bodyKindLabel,
  ANALYSIS_NOTE_MARK,
} from "../src/modules/analysis/notes";

describe("analysis/notes", function () {
  describe("markdownToHtml", function () {
    it("标题、段落与强调", function () {
      const html = markdownToHtml(
        "# 标题一\n\n这是**加粗**和*斜体*与 `代码`。\n\n## 标题二",
      );
      expect(html).to.contain("<h1>标题一</h1>");
      expect(html).to.contain("<h2>标题二</h2>");
      expect(html).to.contain("<strong>加粗</strong>");
      expect(html).to.contain("<em>斜体</em>");
      expect(html).to.contain("<code>代码</code>");
    });

    it("无序与有序列表分组正确", function () {
      const html = markdownToHtml("- 一\n- 二\n\n1. 甲\n2. 乙");
      expect(html).to.contain("<ul>");
      expect(html).to.contain("<li>一</li>");
      expect(html).to.contain("<ol>");
      expect(html).to.contain("<li>甲</li>");
    });

    it("代码块内容原样保留并转义", function () {
      const html = markdownToHtml("```\n<tag>&\n```");
      expect(html).to.contain("<pre>");
      // 代码块内容必须转义，否则嵌进 Zotero 笔记会被当成 HTML 执行
      expect(html).to.not.contain("<tag>");
      expect(html).to.contain("lt;tag");
      expect(html).to.contain("amp;");
    });

    it("表格行压成 | 分隔的段落，不吞单元格", function () {
      const html = markdownToHtml("| a | b |\n| c | d |");
      expect(html).to.contain("a | b");
      expect(html).to.contain("c | d");
    });

    it("链接保留 href 与文字", function () {
      const html = markdownToHtml("[官网](https://example.com)");
      expect(html).to.contain('<a href="https://example.com">官网</a>');
    });

    it("水平线与引用", function () {
      const html = markdownToHtml("---\n\n> 引用一句");
      expect(html).to.contain("<hr/>");
      expect(html).to.contain("<blockquote>引用一句</blockquote>");
    });
  });

  describe("bodyKindLabel", function () {
    it("映射正文来源的显示名", function () {
      expect(bodyKindLabel("mineru-cache")).to.contain("MinerU");
      expect(bodyKindLabel("mineru-package")).to.contain("MinerU");
      expect(bodyKindLabel("pdf-text")).to.contain("PDF");
      expect(bodyKindLabel("abstract")).to.contain("摘要");
    });
  });

  it("隐藏标记稳定，供幂等更新识别", function () {
    expect(ANALYSIS_NOTE_MARK).to.contain("zotero-wps-sync-analysis-note");
  });
});
