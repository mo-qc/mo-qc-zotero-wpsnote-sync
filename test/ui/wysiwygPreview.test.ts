import { strict as assert } from "node:assert";
import { previewBatch as batch } from "../../src/modules/ui/wysiwyg";
import type { LayoutBlock } from "../../src/types/layout";

describe("layout preview batches", function () {
  it("keeps the threshold and isolates approximate blocks from expanded neighbors", function () {
    const blocks: LayoutBlock[] = Array.from({ length: 201 }, (_, i) => ({
      role: i === 51 ? "formula" : "paragraph",
      markdown: `${i}`,
      layer: "L2",
      idempotencyKey: `${i}`,
    }));
    assert.equal(batch(blocks.slice(0, 200), 0, 50).next, 200);
    assert.equal(batch(blocks, 0, 50).next, 50);
    const second = batch(blocks, 50, 50);
    assert.equal(second.next, 100);
    assert.deepEqual(
      second.runs.map(
        ({
          blocks,
          approximate,
        }: {
          blocks: LayoutBlock[];
          approximate: boolean;
        }) => [blocks.length, approximate],
      ),
      [
        [1, false],
        [1, true],
        [48, false],
      ],
    );
    assert.equal(batch(blocks, 200, 50).next, 201);
  });

  it("marks approximations where Craft native decorations are not rendered", function () {
    const block: LayoutBlock = {
      role: "callout",
      markdown: "<callout>Text</callout>",
      layer: "L2",
      idempotencyKey: "callout",
    };
    assert.equal(batch([block], 0, 50, "craft").runs[0].approximate, true);
    assert.equal(batch([block], 0, 50, "wps").runs[0].approximate, false);
  });

  it("preserves Craft header-row intent without applying it to WPS", function () {
    const table: LayoutBlock = {
      role: "table",
      idempotencyKey: "table",
      markdown: "| A | B |\n| --- | --- |\n| 1 | 2 |",
      layer: "L2",
      postWrite: [
        { op: "put", payload: { tableFormatting: { headerRow: true } } },
      ],
    };
    assert.equal(batch([table], 0, 50, "craft").runs[0].tableHeader, true);
    assert.equal(batch([table], 0, 50, "wps").runs[0].tableHeader, false);
  });
});
