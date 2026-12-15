import { expect } from "chai";
import { PkoStore } from "../../src/modules/pko/store";
import { assemblePaper, sectionSourceHash } from "../../src/modules/pko/ingest";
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
  it("counts only pending candidates without repairing a damaged record", async function () {
    const disk = new Map<string, string>();
    const store = new PkoStore({
      read: async (name) => disk.get(name),
      writeAtomic: async (name, text) => {
        disk.set(name, text);
      },
    });
    const pko = await paper("Candidate source");
    expect(await store.pendingCandidateCount(pko.pkoId)).to.equal(0);
    const candidate = {
      id: "pending",
      pkoId: pko.pkoId,
      surface: "zotero" as const,
      beforeHash: "before",
      afterHash: "after",
      afterText: "Candidate",
    };
    pko.candidates = [
      { ...candidate, decision: "pending" },
      { ...candidate, id: "resolved", decision: "adopt" },
    ];
    await store.save(pko);
    expect(await store.pendingCandidateCount(pko.pkoId)).to.equal(1);
    await store.save(pko);
    disk.set("1-TESTITEM.json", "broken JSON");
    const before = [...disk];
    expect(await store.pendingCandidateCount(pko.pkoId)).to.equal(0);
    expect([...disk]).to.deep.equal(before);
  });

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

  it("keeps the previous committed version in backup after updating", async function () {
    const disk = new Map<string, string>();
    const store = new PkoStore({
      read: async (name) => disk.get(name),
      writeAtomic: async (name, text) => {
        disk.set(name, text);
      },
    });
    const original = await paper("Before update");
    await store.save(original);
    await store.save(await paper("After update"));
    disk.set("1-TESTITEM.json", "broken JSON");
    const recovered = await store.load(original.pkoId);
    expect(recovered?.blocks[recovered.blockOrder[0]].text).to.equal(
      "Before update",
    );
  });

  it("preserves a concurrently indexed finding and rejects an obsolete section binding", async function () {
    const disk = new Map<string, string>();
    const store = new PkoStore({
      read: async (name) => disk.get(name),
      writeAtomic: async (name, text) => {
        disk.set(name, text);
      },
    });
    const original = await paper("# Methods\nOriginal");
    await store.save(original);
    const section = original.sections[0];
    const finding = {
      id: "finding",
      sectionId: section.sectionId,
      claim: "Host result",
      quoteIds: [],
      citeState: "unverified" as const,
      webAnchorIds: [],
      sourceHash: (await sectionSourceHash(original, section.sectionId))!,
      createdAt: 1,
      stale: false,
    };
    const appended = store.appendFinding(original.pkoId, "test", finding);
    await store.save(original);
    expect(await appended).to.be.true;
    expect(
      (await store.readOnly(original.pkoId))?.findings.finding,
    ).to.deep.equal(finding);
    expect(
      (await store.readOnly(original.pkoId))?.coveredSectionIds,
    ).to.deep.equal([section.sectionId]);
    await store.save(await paper("# Methods\nModified"));
    expect((await store.readOnly(original.pkoId))?.findings.finding.stale).to.be
      .true;
    expect(await store.appendFinding(original.pkoId, "test", finding)).to.be
      .false;
  });
});
