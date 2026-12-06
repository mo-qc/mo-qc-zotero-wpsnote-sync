import { expect } from "chai";
import {
  escapeXml,
  link,
  normalizeForXml,
  paragraph,
  sanitizeHref,
} from "../src/utils/xmlHelpers";

describe("xmlHelpers", function () {
  describe("escapeXml", function () {
    it("escapes XML special characters", function () {
      expect(escapeXml("<>&\"'")).to.equal("&lt;&gt;&amp;&quot;&apos;");
    });
  });

  describe("link", function () {
    it("creates an anchor tag with escaped attributes", function () {
      expect(link("https://example.com?a=1&b=2", "A & B")).to.equal(
        '<a href="https://example.com?a=1&amp;b=2">A &amp; B</a>',
      );
    });

    it("degrades disallowed protocols to plain text", function () {
      expect(link("javascript:alert(1)", "click")).to.equal("click");
      expect(link("data:text/html,<b>x</b>", "click")).to.equal("click");
      expect(link("file:///etc/passwd", "click")).to.equal("click");
    });

    it("keeps zotero:// backlinks usable", function () {
      expect(link("zotero://select/library/items/ABCD2345", "open")).to.equal(
        '<a href="zotero://select/library/items/ABCD2345">open</a>',
      );
    });
  });

  describe("sanitizeHref", function () {
    it("allows http(s) and mailto", function () {
      expect(sanitizeHref("http://example.com")).to.equal("http://example.com");
      expect(sanitizeHref("https://example.com/a?b=c")).to.equal(
        "https://example.com/a?b=c",
      );
      expect(sanitizeHref("mailto:a@example.com")).to.equal(
        "mailto:a@example.com",
      );
    });

    it("normalizes doi: links to https", function () {
      expect(sanitizeHref("doi:10.1000/xyz")).to.equal(
        "https://doi.org/10.1000/xyz",
      );
      expect(sanitizeHref("DOI:10.1000/xyz")).to.equal(
        "https://doi.org/10.1000/xyz",
      );
    });

    it("rejects script-capable protocols, including obfuscated ones", function () {
      expect(sanitizeHref("javascript:alert(1)")).to.equal("");
      expect(sanitizeHref("JavaScript:alert(1)")).to.equal("");
      expect(sanitizeHref("java\nscript:alert(1)")).to.equal("");
      expect(sanitizeHref("  javascript:alert(1)")).to.equal("");
      expect(sanitizeHref("vbscript:msgbox(1)")).to.equal("");
    });

    it("keeps protocol-less values and rejects empty input", function () {
      expect(sanitizeHref("www.example.com")).to.equal("www.example.com");
      expect(sanitizeHref("#anchor")).to.equal("#anchor");
      expect(sanitizeHref("")).to.equal("");
      expect(sanitizeHref("   ")).to.equal("");
    });
  });

  describe("normalizeForXml", function () {
    it("removes control characters except tab/newline/cr", function () {
      expect(normalizeForXml("hello\x00world")).to.equal("helloworld");
      expect(normalizeForXml("a\tb")).to.equal("a\tb");
      expect(normalizeForXml("a\nb")).to.equal("a\nb");
    });

    it("normalizes line endings", function () {
      expect(normalizeForXml("a\r\nb\rc")).to.equal("a\nb\nc");
    });
  });

  describe("paragraph", function () {
    it("wraps text in paragraphs", function () {
      expect(paragraph("line1\nline2")).to.equal("<p>line1</p><p>line2</p>");
    });

    it("escapes content", function () {
      expect(paragraph("1 < 2")).to.equal("<p>1 &lt; 2</p>");
    });

    it("returns empty string for empty input", function () {
      expect(paragraph("")).to.equal("");
    });
  });
});
