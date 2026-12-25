import { htmlToWpsXml } from "../src/utils/htmlToWps";
import { expect } from "chai";
import { recordSyncResult, removeMappedNote } from "../src/modules/syncMapping";
import { installTestGlobals } from "./testGlobals";

describe("htmlToWpsXml", function () {
  it("converts tables with colspan", function () {
    const html =
      '<table><tr><td>a</td><td colspan="2">b</td></tr><tr><td>c</td><td>d</td><td>e</td></tr></table>';
    const result = htmlToWpsXml(html);
    expect(result).to.include("<table>");
    expect(result).to.include("<p>a</p>");
    expect(result).to.include('colspan="2"');
    expect(result).to.include("<p>e</p>");
    expect(result).to.include("</table>");
    expect(result).to.not.include("&lt;table");
    expect(result).to.not.include("<p></td>");
  });

  it("converts paragraphs with inline styles", function () {
    const html = "<p>plain <strong>bold</strong> and <em>italic</em></p>";
    expect(htmlToWpsXml(html)).to.equal(
      "<p>plain <strong>bold</strong> and <em>italic</em></p>",
    );
  });

  it("keeps source headings below a note title while respecting target heading limits", function () {
    const source = "<h1>Finding</h1><p>Text</p><h2>Method</h2>";
    expect(htmlToWpsXml(source, { headingBase: 4 })).to.include(
      "<h5>Method</h5>",
    );
    expect(
      htmlToWpsXml(source, { headingBase: 4, craftCaptions: true }),
    ).to.include("<h4>Method</h4>");
    expect(htmlToWpsXml(source)).to.include("<h1>Finding</h1>");
  });

  it("converts headings and lists", function () {
    expect(htmlToWpsXml("<h2>Title</h2>")).to.equal("<h2>Title</h2>");
    const list = htmlToWpsXml("<ul><li>one</li><li>two</li></ul>");
    expect(list).to.equal("<ul><li><p>one</p></li><li><p>two</p></li></ul>");
  });

  it("converts links with nested text", function () {
    const html = '<p>see <a href="https://example.com">Example</a> site</p>';
    const result = htmlToWpsXml(html);
    expect(result).to.include('<a href="https://example.com">Example</a>');
    expect(result).to.include("see ");
    expect(result).to.include(" site");
  });

  it("decodes entities and re-escapes safely", function () {
    expect(htmlToWpsXml("<p>a &amp; b &lt; c&nbsp;d</p>")).to.equal(
      "<p>a &amp; b &lt; c d</p>",
    );
  });

  it("drops images (handled by separate image pipeline)", function () {
    expect(htmlToWpsXml('<p>before<img src="x.png"/>after</p>')).to.equal(
      "<p>beforeafter</p>",
    );
  });

  it("unwraps div wrappers and paragraphs bare text", function () {
    expect(htmlToWpsXml("<div>bare text</div>")).to.equal("<p>bare text</p>");
  });

  it("converts blockquote", function () {
    expect(htmlToWpsXml("<blockquote><p>quoted</p></blockquote>")).to.equal(
      "<blockquote>quoted</blockquote>",
    );
  });

  it("handles br inside paragraph", function () {
    expect(htmlToWpsXml("<p>line1<br/>line2</p>")).to.equal(
      "<p>line1<br/>line2</p>",
    );
  });

  it("converts pre/code to codeblock with language", function () {
    const html =
      '<pre><code class="language-python">print(1)\nprint(2)</code></pre>';
    expect(htmlToWpsXml(html)).to.equal(
      '<codeblock lang="python">print(1)\nprint(2)</codeblock>',
    );
  });

  it("keeps code newlines and escapes XML special chars via CDATA", function () {
    const html = '<pre><code class="language-js">if (a &lt; b) {}</code></pre>';
    expect(htmlToWpsXml(html)).to.equal(
      '<codeblock lang="js"><![CDATA[if (a < b) {}]]></codeblock>',
    );
  });

  it("converts plain pre without language", function () {
    expect(htmlToWpsXml("<pre>plain code</pre>")).to.equal(
      "<codeblock>plain code</codeblock>",
    );
  });

  it("resolves group note links against the parent library mapping", function () {
    const parent = { key: "PARENT01", libraryID: 42, getField: () => "Paper" };
    const globals = installTestGlobals({
      zotero: {
        BetterNotes: {
          api: {
            convert: {
              link2params: (href: string) =>
                href.includes("INVALID0")
                  ? { libraryID: -1 }
                  : { libraryID: 42, noteKey: "TESTNOTE" },
            },
          },
        },
        Items: {
          getByLibraryAndKey: (libraryID: number, key: string) =>
            libraryID === 42 && key === "TESTNOTE"
              ? { parentItem: parent }
              : null,
        },
      },
    });
    try {
      recordSyncResult("42:PARENT01", {
        success: true,
        noteId: "group-note",
        noteUrl: "https://www.kdocs.cn/l/test",
      });
      recordSyncResult("1:PARENT01", {
        success: true,
        noteId: "personal-note",
        noteUrl: "https://www.kdocs.cn/l/personal",
      });
      const href =
        "zotero://note/777/TESTNOTE/?line=0&amp;section=Results#A%20%26%20B";
      const output = htmlToWpsXml(`<p><a href="${href}">Group note</a></p>`);
      expect(output).to.equal(
        '<p><a href="https://www.kdocs.cn/l/test">Group note（行 0 · 章节 Results · 选区 A &amp; B）</a></p>',
      );
      expect(
        htmlToWpsXml(
          '<p><a href="zotero://note/777/INVALID0/">Unavailable</a></p>',
        ),
      ).to.equal("<p>Unavailable（未映射）</p>");
    } finally {
      removeMappedNote("42:PARENT01");
      removeMappedNote("1:PARENT01");
      globals.restore();
    }
  });
});
