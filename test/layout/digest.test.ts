import { strict as assert } from "node:assert";
import { digestLayoutSurface } from "../../src/modules/pko/layout/digest";
import type { layout } from "../../src/modules/pko/layout";

describe("layout surface digest", function () {
  it("changes with target, content and subsequent write intent", async function () {
    const plan: ReturnType<typeof layout> = {
      pkoId: "1:ITEMKEY1",
      composeDigest: "compose",
      surfaces: {
        craft: {
          surface: "craft",
          diagnostics: [],
          blocks: [
            {
              role: "title",
              layer: "L2",
              markdown: "# Title",
              idempotencyKey: "title:craft",
            },
          ],
        },
        zotero: { surface: "zotero", diagnostics: [], blocks: [] },
        wps: { surface: "wps", diagnostics: [], blocks: [] },
      },
    };
    assert.notEqual(
      await digestLayoutSurface(plan, "wps"),
      await digestLayoutSurface(plan, "zotero"),
    );
    const original = await digestLayoutSurface(plan, "craft");
    assert.notEqual(
      await digestLayoutSurface(plan, "craft", "# Approved body"),
      await digestLayoutSurface(plan, "craft", "# Other body"),
    );
    plan.surfaces.craft.documentStyling = { font: "serif" };
    assert.notEqual(await digestLayoutSurface(plan, "craft"), original);
    delete plan.surfaces.craft.documentStyling;
    const block = plan.surfaces.craft.blocks[0];
    block.markdown = "# Changed";
    assert.notEqual(await digestLayoutSurface(plan, "craft"), original);
    block.markdown = "# Title";
    block.postWrite = [
      { op: "put", payload: { tableFormatting: { headerRow: true } } },
    ];
    assert.notEqual(await digestLayoutSurface(plan, "craft"), original);
  });
});
