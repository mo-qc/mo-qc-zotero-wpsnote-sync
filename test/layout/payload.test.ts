import { PARTITION_PHRASE } from "../../src/utils/partition";
import { strict as assert } from "node:assert";
import { prepareRemoteLayoutPayload } from "../../src/modules/pko/layout/payload";
import type { layout } from "../../src/modules/pko/layout";

describe("remote layout payload", function () {
  it("renders each target from its own surface without performing secondary writes", async function () {
    const block = {
      layer: "L2" as const,
      role: "title",
      idempotencyKey: "title",
      markdown: "# Paper",
    };
    const plan: ReturnType<typeof layout> = {
      pkoId: "1:ITEMKEY1",
      composeDigest: "compose",
      profileId: "native-v1",
      surfaces: {
        craft: {
          surface: "craft",
          diagnostics: [],
          blocks: [{ ...block, needsSecondRequest: true }],
        },
        wps: { surface: "wps", diagnostics: [], blocks: [block] },
        zotero: { surface: "zotero", diagnostics: [], blocks: [] },
      },
    };
    const craft = await prepareRemoteLayoutPayload(plan, "craft");
    const wps = await prepareRemoteLayoutPayload(plan, "wps");
    assert.equal(craft.body, "# Paper");
    assert.equal(wps.body, "<h1>Paper</h1>");
    assert.notEqual(craft.digest, wps.digest);
    assert.deepEqual(craft.binding, {
      pkoId: "1:ITEMKEY1",
      composeDigest: "compose",
      profileId: "native-v1",
    });
    assert.equal(craft.blocks?.length, 1);
    assert.equal(craft.blocks?.[0].idempotencyKey, "title");
    // 块快照冻结：写后回读绑定期内不可被篡改
    assert.ok(Object.isFrozen(craft.blocks?.[0]));
    plan.surfaces.craft.blocks[0].markdown = PARTITION_PHRASE;
    await assert.rejects(
      prepareRemoteLayoutPayload(plan, "craft"),
      /partition/,
    );
  });
});
