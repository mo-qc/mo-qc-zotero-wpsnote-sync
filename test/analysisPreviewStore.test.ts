import { expect } from "chai";
import {
  assertCommit,
  clearPreviews,
  consumePreview,
  PREVIEW_TTL_MS,
  releasePreview,
  savePreview,
} from "../src/modules/analysis/previewStore";

describe("analysis/previewStore", function () {
  const g = globalThis as any;
  let oldCrypto: Crypto | undefined;
  let hadCrypto = false;
  let oldNow: typeof Date.now;

  beforeEach(async function () {
    hadCrypto = "crypto" in g;
    oldCrypto = g.crypto;
    oldNow = Date.now;
    if (!g.crypto?.subtle) {
      const { webcrypto } = await import("node:crypto");
      Object.defineProperty(g, "crypto", {
        configurable: true,
        value: webcrypto,
      });
    }
    clearPreviews();
  });

  afterEach(function () {
    clearPreviews();
    Date.now = oldNow;
    if (hadCrypto)
      Object.defineProperty(g, "crypto", {
        configurable: true,
        value: oldCrypto,
      });
    else delete g.crypto;
  });

  it("binds preview to target and skill version and consumes it once", async function () {
    const preview = await savePreview({
      libraryID: 1,
      itemIds: [12],
      markdown: "reviewed content",
      quotes: [],
      skillId: "literature-review",
      skillVersion: "1.2",
    });
    expect(preview.id).to.match(/^pv_[a-f0-9]{32}$/);
    expect(
      (
        await assertCommit(preview.id, {
          libraryID: 1,
          itemIds: [12],
          skillId: "literature-review",
          skillVersion: "1.2",
        })
      ).markdown,
    ).to.equal("reviewed content");
    consumePreview(preview.id);
    let error = "";
    try {
      await assertCommit(preview.id);
    } catch (caught) {
      error = String(caught);
    }
    expect(error).to.include("E001");
  });

  it("rejects target or skill drift without consuming a valid preview", async function () {
    const preview = await savePreview({
      libraryID: 1,
      itemIds: [12],
      markdown: "reviewed content",
      quotes: [],
      skillId: "skill-a",
      skillVersion: "1",
    });
    for (const expected of [
      { libraryID: 2, itemIds: [12], skillId: "skill-a", skillVersion: "1" },
      { libraryID: 1, itemIds: [12], skillId: "skill-a", skillVersion: "2" },
    ]) {
      let error = "";
      try {
        await assertCommit(preview.id, expected);
      } catch (caught) {
        error = String(caught);
      }
      expect(error).to.include("E004");
    }
    expect((await assertCommit(preview.id)).markdown).to.equal(
      "reviewed content",
    );
    releasePreview(preview.id);
  });

  it("expires previews and rejects duplicate in-flight commits", async function () {
    const preview = await savePreview({
      libraryID: 1,
      itemIds: [12],
      markdown: "reviewed content",
      quotes: [],
    });
    const first = await assertCommit(preview.id);
    let duplicate = "";
    try {
      await assertCommit(preview.id);
    } catch (caught) {
      duplicate = String(caught);
    }
    expect(duplicate).to.include("E003");
    releasePreview(first.id);
    Date.now = () => oldNow() + PREVIEW_TTL_MS + 1;
    let expired = "";
    try {
      await assertCommit(preview.id);
    } catch (caught) {
      expired = String(caught);
    }
    expect(expired).to.include("E001");
  });
});
