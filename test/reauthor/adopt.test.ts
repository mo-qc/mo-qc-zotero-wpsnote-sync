import { expect } from "chai";
import {
  applyCandidateDecisions,
  archiveVersion,
  restoreDraftVersion,
} from "../../src/modules/pko/reauthor";
import { PkoStore } from "../../src/modules/pko/store";
import { assemblePaper } from "../../src/modules/pko/ingest";
import { resolveSections } from "../../src/modules/pko/structure";
import { hashPkoText } from "../../src/modules/pko/ingest";
import type { ComposeTree, PaperKnowledgeObject } from "../../src/types/pko";

/**
 * Task 4.2 验收：adopt 与 new-version 语义隔离——
 * adopt 只写目标 slot 的 override、不改源块、不动当前 Compose；
 * new-version 归档快照、不改当前 Compose；
 * 批次决策全有或全无；来源必须显式，不自动采纳、不推断。
 */

const item = {
  libraryID: 1,
  id: 2,
  key: "TESTITEM",
  getField: () => "Test",
} as unknown as Zotero.Item;

function memoryStore() {
  const disk = new Map<string, string>();
  return {
    disk,
    store: new PkoStore({
      read: async (name) => disk.get(name),
      writeAtomic: async (name, text) => {
        disk.set(name, text);
      },
    }),
  };
}

/** 带一个受管块、一个候选的 PKO */
async function seedWithCandidate() {
  const pko = (await assemblePaper(item, {
    ...resolveSections("# Methods\nOriginal text here", undefined),
    source: { kind: "abstract", attachmentId: 0 },
    sourceFingerprint: "fp",
    markdown: "# Methods\nOriginal text here",
    totalPages: undefined,
    parseQueued: false,
  })) as PaperKnowledgeObject;

  const blockId = pko.blockOrder[0];
  const blockText = pko.blocks[blockId].md ?? pko.blocks[blockId].text ?? "";
  const tree: ComposeTree = {
    pkoId: pko.pkoId,
    specId: "spec",
    payloadDigest: "tree-digest",
    slots: [
      {
        slotId: "slot-1",
        blockIds: [blockId],
        digest: "slot-digest-1",
        owner: "source",
      },
    ],
    quoteCitations: [],
    findingStates: {},
  } as unknown as ComposeTree;

  const beforeHash = await hashPkoText(blockText);
  const afterText = "Edited by someone in Craft";
  const afterHash = await hashPkoText(afterText);

  pko.composeTree = tree;
  pko.candidates.push({
    id: "rc-1",
    pkoId: pko.pkoId,
    blockId,
    surface: "craft",
    beforeHash,
    beforeText: blockText,
    afterText,
    afterHash,
    decision: "pending",
  });
  return { pko, blockId, blockText, beforeHash, afterText, afterHash };
}

describe("reauthor/adopt · 采纳与新版本语义隔离", function () {
  it("leaves disk unchanged when candidate review is cancelled", async function () {
    const { store, disk } = memoryStore();
    const { pko } = await seedWithCandidate();
    await store.save(pko);
    const before = [...disk];
    const controller = new AbortController();
    controller.abort();
    const result = await applyCandidateDecisions(
      pko.pkoId,
      1,
      [{ id: "rc-1", decision: "skip" }],
      store,
      controller.signal,
    );
    expect(result.candidates[0].decision).to.equal("pending");
    expect([...disk]).to.deep.equal(before);
  });

  it("adopt 只写目标 slot 的 override，不改源块文本", async function () {
    const { store } = memoryStore();
    const { pko, blockId, blockText } = await seedWithCandidate();
    await store.save(pko);

    await applyCandidateDecisions(
      pko.pkoId,
      1,
      [{ id: "rc-1", decision: "adopt", origin: "craft-ai" }],
      store,
    );

    const after = (await store.readOnly(pko.pkoId))!;
    expect(after.reauthoringOverrides).to.have.length(1);
    const override = after.reauthoringOverrides[0];
    expect(override.blockId).to.equal(blockId);
    expect(override.slotId).to.equal("slot-1");
    expect(override.origin).to.equal("craft-ai");
    expect(override.text).to.equal("Edited by someone in Craft");
    // 源块一个字节都不能动
    const sourceText = after.blocks[blockId].md ?? after.blocks[blockId].text;
    expect(sourceText).to.equal(blockText);
    expect(after.candidates[0].decision).to.equal("adopt");
  });

  it("new-version 归档快照，不改当前 Compose、不写 override", async function () {
    const { store } = memoryStore();
    const { pko, blockText } = await seedWithCandidate();
    await store.save(pko);

    await applyCandidateDecisions(
      pko.pkoId,
      1,
      [{ id: "rc-1", decision: "new-version", origin: "craft-ai" }],
      store,
    );

    const after = (await store.readOnly(pko.pkoId))!;
    expect(after.reauthoringOverrides).to.have.length(0);
    expect(after.versions).to.have.length(1);
    expect(after.versions[0].reason).to.equal("craft-ai");
    expect(after.versions[0].snapshot).to.be.ok;
    // 当前 Compose/源块不变
    const sourceText =
      after.blocks[pko.blockOrder[0]].md ??
      after.blocks[pko.blockOrder[0]].text;
    expect(sourceText).to.equal(blockText);
    expect(after.composeTree?.payloadDigest).to.equal("tree-digest");
    expect(after.candidates[0].decision).to.equal("new-version");
  });

  it("来源未显式选择时拒绝，不自动推断", async function () {
    const { store } = memoryStore();
    const { pko } = await seedWithCandidate();
    await store.save(pko);
    let error: Error | undefined;
    try {
      await applyCandidateDecisions(
        pko.pkoId,
        1,
        [
          { id: "rc-1", decision: "adopt" }, // 缺 origin
        ],
        store,
      );
    } catch (e) {
      error = e as Error;
    }
    expect(error?.message).to.match(/source explicitly/i);
  });

  it("候选 beforeText/hash 不精确匹配时拒绝，不做 substring 猜测", async function () {
    const { store } = memoryStore();
    const { pko, blockId, blockText, afterText, afterHash } =
      await seedWithCandidate();
    // 篡改候选的 beforeText（模拟陈旧快照）
    pko.candidates[0].beforeText = blockText.slice(0, 5);
    await store.save(pko);
    let error: Error | undefined;
    try {
      await applyCandidateDecisions(
        pko.pkoId,
        1,
        [{ id: "rc-1", decision: "adopt", origin: "manual" }],
        store,
      );
    } catch (e) {
      error = e as Error;
    }
    expect(error?.message).to.match(/invalid|match|exact/i);
    void afterText;
    void afterHash;
  });

  it("批次决策全有或全无：一条失败则整体不落盘", async function () {
    const { store } = memoryStore();
    const { pko } = await seedWithCandidate();
    await store.save(pko);

    let error: Error | undefined;
    try {
      await applyCandidateDecisions(
        pko.pkoId,
        1,
        [
          { id: "rc-1", decision: "adopt", origin: "manual" },
          { id: "rc-does-not-exist", decision: "skip" },
        ],
        store,
      );
    } catch (e) {
      error = e as Error;
    }
    expect(error).to.be.ok;
    const after = (await store.readOnly(pko.pkoId))!;
    // 整体回滚：没有半截决策
    expect(after.reauthoringOverrides).to.have.length(0);
    expect(after.candidates[0].decision).to.equal("pending");
  });

  it("userZone 保护块不可被 adopt", async function () {
    const { store } = memoryStore();
    const { pko, blockId } = await seedWithCandidate();
    pko.userZoneBlockIds.push(blockId);
    await store.save(pko);
    let error: Error | undefined;
    try {
      await applyCandidateDecisions(
        pko.pkoId,
        1,
        [{ id: "rc-1", decision: "adopt", origin: "manual" }],
        store,
      );
    } catch (e) {
      error = e as Error;
    }
    expect(error?.message).to.match(/editable|unprotected|no editable/i);
  });

  it("已定稿的 PKO 不接受候选修改", async function () {
    const { store } = memoryStore();
    const { pko } = await seedWithCandidate();
    pko.final = {
      pkoId: pko.pkoId,
      version: 1,
      composeDigest: "tree-digest",
      finalizedFrom: "craft",
      originSurface: "manual",
      finalizedAt: Date.now(),
      slotDigests: [],
      locked: true,
    };
    await store.save(pko);
    let error: Error | undefined;
    try {
      await applyCandidateDecisions(
        pko.pkoId,
        1,
        [{ id: "rc-1", decision: "keep" }],
        store,
      );
    } catch (e) {
      error = e as Error;
    }
    expect(error?.message).to.match(/finalized/i);
  });

  it("同一 block+slot 不接受重复 adopt", async function () {
    const { store } = memoryStore();
    const { pko } = await seedWithCandidate();
    await store.save(pko);
    await applyCandidateDecisions(
      pko.pkoId,
      1,
      [{ id: "rc-1", decision: "adopt", origin: "manual" }],
      store,
    );
    // 再造一个指向同一 block+slot 的候选
    // 候选写入必须走 update（save 会保留 before.candidates）
    await store.update(pko.pkoId, (draft) => {
      const blockId = draft.candidates[0].blockId!;
      draft.candidates.push({
        id: "rc-2",
        pkoId: draft.pkoId,
        blockId,
        surface: "craft",
        beforeHash: "whatever",
        afterText: "another",
        afterHash: "hash",
        decision: "pending",
      });
    });
    const current = (await store.readOnly(pko.pkoId))!;
    let error: Error | undefined;
    try {
      await applyCandidateDecisions(
        current.pkoId,
        current.revision ?? 1,
        [{ id: "rc-2", decision: "adopt", origin: "manual" }],
        store,
      );
    } catch (e) {
      error = e as Error;
    }
    expect(error?.message).to.match(
      /already has an adopted override|invalid|match/i,
    );
  });

  describe("restore an approved version as a local draft", function () {
    it("archives the outgoing tree and preserves live decisions and targets without restoring approval", async function () {
      const { store } = memoryStore();
      const { pko } = await seedWithCandidate();
      pko.composeTree!.slots[0].rendered = "Approved historical text";
      pko.composeTree!.commitDigest = "old-approval";
      pko.composeTree!.approvedAt = 123;
      const version = archiveVersion(pko, "finalized");
      pko.composeTree!.slots[0].rendered = "Current text";
      pko.candidates[0].decision = "keep";
      pko.views.craft = { surface: "craft", target: "current-target" };
      await store.save(pko);
      const current = (await store.readOnly(pko.pkoId))!;
      const restored = await restoreDraftVersion(
        pko.pkoId,
        current.revision!,
        version,
        store,
      );
      expect(restored.composeTree!.slots[0].rendered).to.equal(
        "Approved historical text",
      );
      expect(restored.composeTree!.approvedAt).to.equal(undefined);
      expect(restored.composeTree!.commitDigest).to.equal(undefined);
      expect(
        restored.versions.at(-1)?.snapshot?.composeTree?.slots[0].rendered,
      ).to.equal("Current text");
      expect(restored.candidates).to.deep.equal(current.candidates);
      expect(restored.views).to.deep.equal(current.views);
    });

    for (const invalid of [
      "legacy",
      "wrong source",
      "protected",
      "stale revision",
      "branch",
    ] as const) {
      it(`refuses ${invalid} without writing`, async function () {
        const { store, disk } = memoryStore();
        const { pko } = await seedWithCandidate();
        const version = archiveVersion(
          pko,
          invalid === "branch" ? "new-version" : "finalized",
        );
        if (invalid === "legacy")
          delete pko.versions[0].snapshot!.sourceFingerprint;
        if (invalid === "wrong source") pko.sourceFingerprint = "changed";
        if (invalid === "protected") {
          pko.userZoneBlockIds.push(pko.blockOrder[0]);
          pko.composeTree!.slots[0].rendered = "Handwritten change";
        }
        await store.save(pko);
        const before = [...disk];
        const current = (await store.readOnly(pko.pkoId))!;
        let rejected = false;
        try {
          await restoreDraftVersion(
            pko.pkoId,
            invalid === "stale revision" ? 0 : current.revision!,
            version,
            store,
          );
        } catch {
          rejected = true;
        }
        expect(rejected).to.equal(true);
        expect([...disk]).to.deep.equal(before);
      });
    }
  });
});
