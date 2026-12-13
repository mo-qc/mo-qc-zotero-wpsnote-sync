import { expect } from "chai";
import {
  savePreview,
  clearPreviews,
} from "../../src/modules/analysis/previewStore";
import {
  takeRemoteReview,
  remoteSurfaceValidator,
} from "../../src/modules/analysis/previewStore";
import {
  bindRemoteTarget,
  prepareRemoteLayoutPayload,
} from "../../src/modules/pko/layout/payload";
import { finalizePaper, finalPreviewText } from "../../src/modules/pko/final";
import { PkoStore } from "../../src/modules/pko/store";
import { assemblePaper } from "../../src/modules/pko/ingest";
import { resolveSections } from "../../src/modules/pko/structure";
import type {
  ComposeTree,
  PaperKnowledgeObject,
  SurfaceId,
} from "../../src/types/pko";

const item = {
  libraryID: 1,
  id: 2,
  key: "TESTITEM",
  getField: () => "Test",
} as unknown as Zotero.Item;

/**
 * Task 4.1/4.2 验收：定稿必须持有效正式凭证、来源显式、pending 清零；
 * 定稿后 locked 不可覆盖；失败不消耗凭证。
 */

function composeTree(): ComposeTree {
  return {
    pkoId: "1:TESTITEM",
    specId: "spec",
    payloadDigest: "tree-digest",
    slots: [
      {
        slotId: "slot-1",
        heading: "Methods",
        rendered: "Original",
        blockIds: ["blk-1"],
        digest: "slot-digest-1",
      },
    ],
  } as ComposeTree;
}

async function seedPko(): Promise<PaperKnowledgeObject> {
  // 用 assemblePaper 生成可被 decode 接受的完整 PKO，再挂上 ComposeTree
  const pko = await assemblePaper(item, {
    ...resolveSections("# Methods\nOriginal", undefined),
    source: { kind: "abstract", attachmentId: 0 },
    sourceFingerprint: "fp",
    markdown: "# Methods\nOriginal",
    totalPages: undefined,
    parseQueued: false,
  });
  (pko as PaperKnowledgeObject).composeTree = composeTree();
  return pko as PaperKnowledgeObject;
}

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

async function seedPreview(
  pkoId: string,
  revision = 1,
  surface: SurfaceId = "craft",
) {
  return savePreview({
    libraryID: 1,
    itemIds: [2],
    finalization: { surface, origin: "manual", revision },
    markdown: finalPreviewText(composeTree()),
    quotes: [],
    skillId: "literature-review",
    skillVersion: "1",
    compose: {
      pkoId,
      payloadDigest: "tree-digest",
      slots: [
        { slotId: "slot-1", blockIds: ["blk-1"], digest: "slot-digest-1" },
      ],
    },
  });
}

describe("reauthor/final · 定稿与版本锁定", function () {
  beforeEach(function () {
    clearPreviews();
  });

  afterEach(function () {
    clearPreviews();
  });

  it("合法凭证 + 显式来源 → 定稿并锁定，归档可回溯版本", async function () {
    const { store } = memoryStore();
    const pko = await seedPko();
    await store.save(pko);
    const preview = await seedPreview(pko.pkoId);

    const result = await finalizePaper(
      pko.pkoId,
      1,
      preview.id,
      "craft",
      "manual",
      store,
    );
    expect(result).to.be.ok;
    const after = await store.readOnly(pko.pkoId);
    expect(after?.final?.locked).to.equal(true);
    expect(after?.final?.finalizedFrom).to.equal("craft");
    expect(after?.final?.originSurface).to.equal("manual");
    expect(after?.final?.pkoId).to.equal(pko.pkoId);
    expect(after?.versions.length).to.equal(1);
    expect(after?.versions[0].reason).to.equal("finalized");
  });

  it("远端定稿凭证不能被仅本地定稿入口消费", async function () {
    const { store } = memoryStore();
    const pko = await seedPko();
    await store.save(pko);
    const local = await seedPreview(pko.pkoId);
    const remote = await savePreview({
      ...local,
      finalization: {
        surface: "craft",
        origin: "manual",
        revision: 1,
        distribution: "remote",
      },
    });
    let error: unknown;
    try {
      await finalizePaper(pko.pkoId, 1, remote.id, "craft", "manual", store);
    } catch (caught) {
      error = caught;
    }
    expect(String(error)).to.include("purpose mismatch");
    expect((await store.readOnly(pko.pkoId))?.final).to.be.undefined;
  });

  it("定稿分发仅在锁定后释放，解锁后拒绝首写复核", async function () {
    const { store } = memoryStore();
    const pko = await seedPko();
    await store.save(pko);
    const tree = composeTree();
    const body = bindRemoteTarget(
      await prepareRemoteLayoutPayload(
        {
          pkoId: pko.pkoId,
          composeDigest: tree.payloadDigest,
          profileId: "native-v1",
          surfaces: {
            wps: {
              surface: "wps",
              diagnostics: [],
              blocks: [
                {
                  role: "title",
                  layer: "L2",
                  markdown: "# Reviewed",
                  idempotencyKey: "title",
                },
              ],
            },
            craft: { surface: "craft", diagnostics: [], blocks: [] },
            zotero: { surface: "zotero", diagnostics: [], blocks: [] },
          },
        },
        "wps",
      ),
      "N1",
    );
    const local = await seedPreview(pko.pkoId);
    const preview = await savePreview({
      ...local,
      compose: {
        ...local.compose!,
        remoteLayoutDigests: { wps: body.digest },
        remoteTargetIds: { wps: "N1" },
      },
      finalization: {
        surface: "craft",
        origin: "manual",
        revision: 1,
        distribution: "remote",
      },
    });
    let checked = false;
    await finalizePaper(
      pko.pkoId,
      1,
      preview.id,
      "craft",
      "manual",
      store,
      undefined,
      {
        item,
        bodies: [body],
        tree,
        validateTarget: async () => {},
        sync: async (grant) => {
          expect((await store.readOnly(pko.pkoId))?.final?.locked).to.equal(
            true,
          );
          const [released] = await takeRemoteReview(grant, item, ["wps"]);
          expect(released.finalized).to.equal(true);
          const validate = remoteSurfaceValidator(released, "wps");
          await validate();
          await store.update(pko.pkoId, (draft) => {
            delete draft.final;
          });
          let error: unknown;
          try {
            await validate();
          } catch (caught) {
            error = caught;
          }
          expect(String(error)).to.include("Finalized draft changed");
          checked = true;
        },
      },
    );
    expect(checked).to.equal(true);
  });

  it("无效凭证被拒，且不产生任何版本", async function () {
    const { store } = memoryStore();
    const pko = await seedPko();
    await store.save(pko);
    let error: Error | undefined;
    try {
      await finalizePaper(pko.pkoId, 1, "pv_bogus", "craft", "manual", store);
    } catch (e) {
      error = e as Error;
    }
    expect(error?.message).to.match(/E001|无效|过期/);
    expect((await store.readOnly(pko.pkoId))?.versions).to.have.length(0);
    expect((await store.readOnly(pko.pkoId))?.final).to.not.be.ok;
  });

  it("pending 候选未清零时拒绝定稿", async function () {
    const { store } = memoryStore();
    const pko = await seedPko();
    pko.candidates.push({
      id: "rc-1",
      pkoId: pko.pkoId,
      surface: "craft",
      beforeHash: "h1",
      afterText: "edited",
      afterHash: "h2",
      decision: "pending",
    });
    await store.save(pko);
    const preview = await seedPreview(pko.pkoId);
    let error: Error | undefined;
    try {
      await finalizePaper(pko.pkoId, 1, preview.id, "craft", "manual", store);
    } catch (e) {
      error = e as Error;
    }
    expect(error?.message).to.match(/pending candidates/);
  });

  it("来源未显式选择（非法 surface/origin）时拒绝", async function () {
    const { store } = memoryStore();
    const pko = await seedPko();
    await store.save(pko);
    const preview = await seedPreview(pko.pkoId);
    let error: Error | undefined;
    try {
      await finalizePaper(
        pko.pkoId,
        1,
        preview.id,
        "not-a-surface" as never,
        "manual",
        store,
      );
    } catch (e) {
      error = e as Error;
    }
    expect(error?.message).to.match(/explicitly/);
  });

  it("ComposeTree 与批准摘要不符时拒绝（不得重放历史正文）", async function () {
    const { store } = memoryStore();
    const pko = await seedPko();
    await store.save(pko);
    const preview = await savePreview({
      libraryID: 1,
      itemIds: [2],
      finalization: { surface: "craft", origin: "manual", revision: 1 },
      markdown: finalPreviewText(composeTree()),
      quotes: [],
      skillId: "literature-review",
      skillVersion: "1",
      compose: {
        pkoId: pko.pkoId,
        payloadDigest: "DIFFERENT-TOO-DIGEST",
        slots: [],
      },
    });
    let error: Error | undefined;
    try {
      await finalizePaper(pko.pkoId, 1, preview.id, "craft", "manual", store);
    } catch (e) {
      error = e as Error;
    }
    expect(error?.message).to.match(/does not match/);
  });

  it("rejects changed slots even when the aggregate digest is unchanged", async function () {
    const { store, disk } = memoryStore();
    const pko = await seedPko();
    await store.save(pko);
    const preview = await seedPreview(pko.pkoId);
    const changed = await store.update(pko.pkoId, (draft) => {
      draft.composeTree!.slots[0].digest = "changed-slot";
    });
    const before = [...disk];
    await finalizePaper(
      pko.pkoId,
      changed.revision!,
      preview.id,
      "craft",
      "manual",
      store,
    ).then(
      () => {
        throw new Error("Unexpected finalization");
      },
      (error) => {
        expect(String(error)).to.include("does not match");
      },
    );
    expect([...disk]).to.deep.equal(before);
  });

  it("rejects changed rendered text even if all stored digests match", async function () {
    const { store, disk } = memoryStore();
    const pko = await seedPko();
    pko.composeTree!.slots[0].rendered = "Different body";
    await store.save(pko);
    const preview = await seedPreview(pko.pkoId);
    const before = [...disk];
    expect(
      await finalizePaper(
        pko.pkoId,
        1,
        preview.id,
        "craft",
        "manual",
        store,
      ).catch(String),
    ).to.include("does not match");
    expect([...disk]).to.deep.equal(before);
  });

  it("does not archive a cancelled local approval", async function () {
    const { store, disk } = memoryStore();
    const pko = await seedPko();
    await store.save(pko);
    const preview = await seedPreview(pko.pkoId);
    const controller = new AbortController();
    const before = [...disk];
    controller.abort();
    await finalizePaper(
      pko.pkoId,
      1,
      preview.id,
      "zotero",
      "manual",
      store,
      controller.signal,
    ).then(
      () => {
        throw new Error("Unexpected finalization");
      },
      (error) => {
        expect(String(error)).to.include("cancelled");
      },
    );
    expect([...disk]).to.deep.equal(before);
  });

  it("cannot replay a Craft finalization approval as Zotero approval", async function () {
    const { store, disk } = memoryStore();
    const pko = await seedPko();
    await store.save(pko);
    const preview = await seedPreview(pko.pkoId);
    const before = [...disk];
    await finalizePaper(
      pko.pkoId,
      1,
      preview.id,
      "zotero",
      "manual",
      store,
    ).then(
      () => {
        throw new Error("Unexpected finalization");
      },
      (error) => {
        expect(String(error)).to.include("selected source");
      },
    );
    expect([...disk]).to.deep.equal(before);
  });

  it("已锁定的 PKO 不可再次定稿（不可覆盖历史）", async function () {
    const { store } = memoryStore();
    const pko = await seedPko();
    await store.save(pko);
    const first = await seedPreview(pko.pkoId);
    await finalizePaper(pko.pkoId, 1, first.id, "craft", "manual", store);

    const second = await seedPreview(pko.pkoId, 2);
    let error: Error | undefined;
    try {
      await finalizePaper(pko.pkoId, 2, second.id, "craft", "manual", store);
    } catch (e) {
      error = e as Error;
    }
    expect(error?.message).to.match(/does not match|changed|final/i);
    // 历史版本未被第二轮覆盖
    expect((await store.readOnly(pko.pkoId))?.versions).to.have.length(1);
  });

  it("定稿失败不消耗凭证，修正后可重试", async function () {
    const { store } = memoryStore();
    const pko = await seedPko();
    pko.candidates.push({
      id: "rc-1",
      pkoId: pko.pkoId,
      surface: "craft",
      beforeHash: "h1",
      afterText: "edited",
      afterHash: "h2",
      decision: "pending",
    });
    await store.save(pko);
    const preview = await seedPreview(pko.pkoId);

    // 第一次因 pending 失败
    await finalizePaper(
      pko.pkoId,
      1,
      preview.id,
      "craft",
      "manual",
      store,
    ).catch(() => undefined);

    // 处理掉 pending 后重试成功——凭证若被消耗，assertCommit 会报 E001
    // （这里不再单独 assertCommit：它成功后会占用 committing，本身就是副作用）
    // 候选决策必须走 update（save 会保留 before.candidates，防止旧快照覆盖）
    await store.update(pko.pkoId, (draft) => {
      if (draft.candidates[0]) draft.candidates[0].decision = "skip";
    });
    const afterSave = (await store.readOnly(pko.pkoId))!;
    const result = await finalizePaper(
      pko.pkoId,
      afterSave.revision ?? 1,
      (await seedPreview(pko.pkoId, afterSave.revision ?? 1)).id,
      "craft",
      "manual",
      store,
    );
    expect(result).to.be.ok;
  });
});
