import { expect } from "chai";
import { PkoStore } from "../../src/modules/pko/store";
import { assemblePaper } from "../../src/modules/pko/ingest";
import { resolveSections } from "../../src/modules/pko/structure";

const item = {
  libraryID: 1,
  id: 2,
  key: "TESTITEM",
  getField: () => "Test",
} as unknown as Zotero.Item;

async function paper(markdown: string) {
  return assemblePaper(item, {
    ...resolveSections(markdown, undefined),
    source: { kind: "abstract", attachmentId: 0 },
    sourceFingerprint: "test",
    markdown,
    totalPages: undefined,
    parseQueued: false,
  });
}

describe("PKO storage", function () {
  it("preserves the last committed record after a failed write and restores it from backup", async function () {
    const disk = new Map<string, string>();
    let failPrimary = false;
    const store = new PkoStore({
      read: async (name) => disk.get(name),
      writeAtomic: async (name, text) => {
        if (failPrimary && name === "1-TESTITEM.json")
          throw new Error("write failed");
        disk.set(name, text);
      },
    });
    const original = await paper("First");
    await store.save(original);
    failPrimary = true;
    const failure = await store
      .save(await paper("Second"))
      .catch((error) => error);
    expect(String(failure)).to.include("write failed");
    expect(
      (await store.load(original.pkoId))?.blocks[original.blockOrder[0]].text,
    ).to.equal("First");
    disk.set("1-TESTITEM.json", "broken JSON");
    failPrimary = false;
    const recovered = await store.load(original.pkoId);
    expect(recovered?.blocks[original.blockOrder[0]].text).to.equal("First");
    expect(disk.get("1-TESTITEM.json.corrupt")).to.equal("broken JSON");
  });
});
