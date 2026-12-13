import { strict as assert } from "node:assert";
import { renderWpsLayout } from "../../src/modules/pko/layout/wps";
import type { LayoutBlock } from "../../src/types/layout";

describe("WPS layout mappings", function () {
  it("renders same-source headings and native formulas without retaining Zotero URLs", function () {
    const entries = [
      [
        "title",
        '# <highlight color="#1e3a5f" colorDark="#bfdbfe">A &amp; B</highlight>',
      ],
      ["formula", "$$x_1$$"],
      ["linkcard", "[P.3](zotero://open-pdf/library/items/ABCDEFGH?page=3)"],
    ];
    const blocks: LayoutBlock[] = entries.map(([role, markdown]) => ({
      role,
      markdown,
      layer: "L2",
      idempotencyKey: role,
    }));
    const { xml, diagnostics } = renderWpsLayout(blocks);
    assert.equal(
      xml,
      '<h1><span fontColor="#1e3a5f">A &amp; B</span></h1><p><latex formula="x_1"/></p><p>P.3</p>',
    );
    assert.ok(diagnostics.includes("wps-zotero-link-text-only"));
  });

  it("adapts annotation roles without leaking Craft tags into WPS", function () {
    const blocks: LayoutBlock[] = [
      {
        role: "annotation_head",
        markdown: "#### 批注 · P.3",
        layer: "L2",
        idempotencyKey: "head",
      },
      {
        role: "annotation_text",
        markdown:
          '> <highlight color="#ede9fe" colorDark="#4c1d95">A &lt; B</highlight>',
        layer: "L2",
        idempotencyKey: "text",
      },
      {
        role: "annotation_comment",
        markdown: "<caption>💬 A &amp; B</caption>",
        layer: "L2",
        idempotencyKey: "comment",
      },
    ];
    assert.equal(
      renderWpsLayout(blocks).xml,
      '<h4>批注 · P.3</h4><blockquote><span fontHighlightColor="#ede9fe">A &lt; B</span></blockquote><p>💬 A &amp; B</p>',
    );
  });

  it("keeps the printed annotation page while dropping the Craft-only PDF URL", function () {
    const output = renderWpsLayout([
      {
        role: "annotation_caption",
        markdown:
          "<caption>📄 [P.iv](zotero://open-pdf/groups/17/items/PDF12345?page=7) · highlight</caption>",
        layer: "L2",
        idempotencyKey: "source",
      },
    ]);
    assert.equal(output.xml, "<p>📄 P.iv · highlight</p>");
    assert.deepEqual(output.diagnostics, ["wps-zotero-link-text-only"]);
  });

  it("renders the unavailable web-source state as native text", function () {
    const { xml } = renderWpsLayout([
      {
        role: "paragraph",
        markdown: "宿主未提供网页来源",
        layer: "L2",
        idempotencyKey: "web-empty",
      },
    ]);
    assert.equal(xml, "<p>宿主未提供网页来源</p>");
  });

  it("preserves standalone caption text without Craft markup", function () {
    const { xml } = renderWpsLayout([
      {
        role: "caption",
        markdown: "<caption>Figure &lt; 2</caption>",
        layer: "L2",
        idempotencyKey: "caption",
      },
    ]);
    assert.equal(xml, "<p>Figure &lt; 2</p>");
  });

  it("renders evidence as a native bullet using the dark status color", function () {
    const { xml } = renderWpsLayout(
      [
        {
          role: "evidence_item",
          markdown:
            '- <highlight color="#fee2e2" colorDark="#991b1b">保守</highlight> · A &lt; B',
          layer: "L2",
          idempotencyKey: "evidence",
        },
      ],
      "dark",
    );
    assert.equal(
      xml,
      '<p listType="bullet" listLevel="0"><span fontColor="#991b1b">保守</span> · A &lt; B</p>',
    );
  });

  it("selects dark heading and quote colors without altering layout blocks", function () {
    const blocks: LayoutBlock[] = [
      {
        role: "title",
        layer: "L2",
        idempotencyKey: "title",
        markdown:
          '# <highlight color="#1e3a5f" colorDark="#bfdbfe">Title</highlight>',
      },
      {
        role: "annotation_text",
        layer: "L2",
        idempotencyKey: "quote",
        markdown:
          '> <highlight color="#ede9fe" colorDark="#4c1d95">Quote</highlight>',
      },
    ];
    const snapshot = JSON.stringify(blocks);
    assert.match(
      renderWpsLayout(blocks, "dark").xml,
      /fontColor="#bfdbfe".*fontHighlightColor="#4c1d95"/,
    );
    assert.equal(JSON.stringify(blocks), snapshot);
  });
});
