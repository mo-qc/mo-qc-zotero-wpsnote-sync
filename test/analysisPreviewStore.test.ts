import { expect } from "chai";
import {
  assertCommit,
  authorizeRemoteReview,
  readReleasedBody,
  takeRemoteReview,
  remoteSurfaceValidator,
  remoteLibraryValidator,
  clearPreviews,
  consumePreview,
  PREVIEW_TTL_MS,
  releasePreview,
  savePreview,
} from "../src/modules/analysis/previewStore";

import {
  bindRemoteTarget,
  prepareRemoteLayoutPayload,
} from "../src/modules/pko/layout/payload";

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

  it("rejects a changed layout digest even if the Compose payload matches", async function () {
    const compose = {
      pkoId: "1:K",
      payloadDigest: "compose",
      layoutDigest: "original",
      slots: [],
    };
    const target = { libraryID: 1, itemIds: [1] };
    const preview = await savePreview({
      ...target,
      compose,
      markdown: "body",
      quotes: [],
    });
    const error = await assertCommit(preview.id, {
      ...target,
      compose: { ...compose, layoutDigest: "different" },
      commitDigest: preview.commitDigest,
    }).then(
      () => undefined,
      (reason: unknown) => reason,
    );
    expect(String(error)).to.include("E004");
  });

  it("rejects retargeting the same rendered body after approval", async function () {
    const compose = {
      pkoId: "1:ABCD",
      payloadDigest: "tree",
      slots: [],
      remoteLayoutDigests: { craft: "body" },
    };
    const target = { libraryID: 1, itemIds: [12] };
    const preview = await savePreview({
      ...target,
      compose,
      markdown: "review",
      quotes: [],
    });
    const error = await assertCommit(preview.id, {
      ...target,
      compose: { ...compose, remoteLayoutDigests: { wps: "body" } },
      commitDigest: preview.commitDigest,
    }).then(
      () => undefined,
      (reason: unknown) => reason,
    );
    expect(String(error)).to.include("E004");
  });

  it("rejects changed compose slots even when the markdown is unchanged", async function () {
    const compose = {
      pkoId: "1:ABCD",
      payloadDigest: "tree",
      slots: [{ slotId: "evidence", blockIds: ["a"], digest: "slot" }],
    };
    const target = { libraryID: 1, itemIds: [12] };
    const preview = await savePreview({
      ...target,
      markdown: "review",
      quotes: [],
      compose,
    });
    try {
      await assertCommit(preview.id, {
        ...target,
        compose: {
          ...compose,
          slots: [{ ...compose.slots[0], blockIds: ["b"] }],
        },
      });
      expect.fail("changed block binding was accepted");
    } catch (error) {
      expect(String(error)).to.include("E004");
    }
    expect(
      (
        await assertCommit(preview.id, {
          ...target,
          compose,
          commitDigest: preview.commitDigest,
        })
      ).compose,
    ).to.deep.equal(compose);
  });

  it("rejects a changed approval digest while allowing the original approval", async function () {
    const target = { libraryID: 1, itemIds: [12] };
    const preview = await savePreview({
      ...target,
      markdown: "reviewed content",
      quotes: [],
    });
    const invalid = { ...target, commitDigest: "0".repeat(64) };
    try {
      await assertCommit(preview.id, invalid);
      expect.fail("changed approval digest was accepted");
    } catch (error) {
      expect(String(error)).to.include("E002");
    }
    const approved = await assertCommit(preview.id, {
      ...target,
      commitDigest: preview.commitDigest,
    });
    expect(approved.markdown).to.equal(preview.markdown);
  });

  it("requires the approved digest for a matching Compose binding", async function () {
    const target = { libraryID: 1, itemIds: [12] };
    const compose = {
      pkoId: "1:ABCD",
      payloadDigest: "tree",
      slots: [{ slotId: "evidence", blockIds: ["a"], digest: "slot" }],
    };
    const preview = await savePreview({
      ...target,
      compose,
      markdown: "reviewed content",
      quotes: [],
    });
    const [missing] = await Promise.allSettled([
      assertCommit(preview.id, { ...target, compose }),
    ]);
    expect(missing.status).to.equal("rejected");
    if (missing.status === "rejected") {
      expect(String(missing.reason)).to.include("E002");
    }
    const approved = await assertCommit(preview.id, {
      ...target,
      compose,
      commitDigest: preview.commitDigest,
    });
    expect(approved.compose).to.deep.equal(compose);
  });

  it("allows only one concurrent commit to acquire a preview", async function () {
    const preview = await savePreview({
      libraryID: 1,
      itemIds: [12],
      markdown: "reviewed content",
      quotes: [],
    });
    const results = await Promise.allSettled([
      assertCommit(preview.id),
      assertCommit(preview.id),
    ]);
    expect(
      results.filter(({ status }) => status === "fulfilled"),
    ).to.have.length(1);
    const rejected = results.find(({ status }) => status === "rejected");
    expect(String(rejected?.reason)).to.include("E003");
  });

  it("does not certify copied or fabricated bodies when binding a target", function () {
    expect(() =>
      bindRemoteTarget({ surface: "wps", body: "unreviewed" }, "N1"),
    ).to.throw("Remote layout body was not prepared");
  });

  it("binds library intent and validates it independently after the body is consumed", async function () {
    const previousZotero = g.Zotero;
    const prefs = new Map<string, unknown>([
      ["craftLibraryEnabled", true],
      ["craftLibraryCollectionId", "LIBRARY"],
      ["craftLibraryFields", '{"identity":"identity"}'],
    ]);
    g.Zotero = {
      Prefs: { get: (key: string) => prefs.get(key.split(".").pop()!) },
    };
    try {
      const { prepareCraftLibraryIntent } =
        await import("../src/modules/craftLibrary");
      let title = "Paper";
      const item = {
        libraryID: 1,
        id: 21,
        key: "PAPER",
        getField: (field: string) => (field === "title" ? title : ""),
        getCreators: () => [],
        getTags: () => [],
      } as unknown as Zotero.Item;
      const intent = prepareCraftLibraryIntent(item)!;
      const prepared = await prepareRemoteLayoutPayload(
        {
          pkoId: "1:PAPER",
          composeDigest: "tree",
          profileId: "native-v1",
          surfaces: {
            craft: {
              surface: "craft",
              diagnostics: [],
              blocks: [
                {
                  layer: "L2",
                  role: "title",
                  idempotencyKey: "title",
                  markdown: "# Paper",
                },
              ],
            },
            wps: { surface: "wps", diagnostics: [], blocks: [] },
            zotero: { surface: "zotero", diagnostics: [], blocks: [] },
          },
        },
        "craft",
      );
      const body = bindRemoteTarget(prepared, "DOC", intent);
      intent.values.authors = "mutated outside approval";
      expect(body.craftLibrary?.values.authors).to.equal("");
      expect(Object.isFrozen(body.craftLibrary?.config.fields)).to.equal(true);
      const preview = await savePreview({
        libraryID: 1,
        itemIds: [21],
        markdown: "review",
        quotes: [],
        compose: {
          pkoId: "1:PAPER",
          payloadDigest: "tree",
          slots: [],
          remoteLayoutDigests: { craft: body.digest },
          remoteTargetIds: { craft: "DOC" },
          craftLibrary: body.craftLibrary,
        },
      });
      let mismatch = "";
      try {
        await assertCommit(preview.id, {
          ...preview,
          compose: {
            ...preview.compose!,
            craftLibrary: { ...body.craftLibrary!, title: "changed" },
          },
        });
      } catch (error) {
        mismatch = String(error);
      }
      expect(mismatch).to.include("E004");
      const approved = await assertCommit(preview.id, preview);
      let bodyChecks = 0;
      const grant = authorizeRemoteReview(
        approved,
        item,
        [body],
        async () => {
          bodyChecks++;
        },
        { craft: "DOC" },
      );
      const [released] = await takeRemoteReview(grant, item, ["craft"]);
      const validate = remoteLibraryValidator(released);
      await readReleasedBody(released, "craft");
      const checksBeforeLibrary = bodyChecks;
      await validate();
      expect(bodyChecks).to.equal(checksBeforeLibrary);
      title = "changed";
      let stale = "";
      try {
        await validate();
      } catch (error) {
        stale = String(error);
      }
      expect(stale).to.include("metadata changed");
      title = "Paper";
      prefs.set("craftLibraryCollectionId", "OTHER");
      stale = "";
      try {
        await validate();
      } catch (error) {
        stale = String(error);
      }
      expect(stale).to.include("metadata changed");
      prefs.set("craftLibraryCollectionId", "LIBRARY");
      consumePreview(preview.id);
      stale = "";
      try {
        await validate();
      } catch (error) {
        stale = String(error);
      }
      expect(stale).to.include("expired");
    } finally {
      if (previousZotero === undefined) delete g.Zotero;
      else g.Zotero = previousZotero;
    }
  });

  it("remoteSurfaceValidator re-checks approval and target after consumption", async function () {
    const body = await prepareRemoteLayoutPayload(
      {
        pkoId: "1:VALI",
        composeDigest: "tree",
        profileId: "native-v1",
        surfaces: {
          craft: {
            surface: "craft",
            diagnostics: [],
            blocks: [
              {
                layer: "L2",
                role: "title",
                idempotencyKey: "title",
                markdown: "# Paper",
              },
            ],
          },
          wps: { surface: "wps", diagnostics: [], blocks: [] },
          zotero: { surface: "zotero", diagnostics: [], blocks: [] },
        },
      },
      "craft",
    );
    const item = { libraryID: 1, id: 21 } as Zotero.Item;
    const targetBoundBody = bindRemoteTarget(body, "CRAFT-DOC-21");
    const preview = await savePreview({
      libraryID: 1,
      itemIds: [21],
      markdown: "review",
      quotes: [],
      compose: {
        pkoId: "1:VALI",
        payloadDigest: "tree",
        slots: [],
        remoteLayoutDigests: { craft: body.digest },
        remoteTargetIds: { craft: "CRAFT-DOC-21" },
      },
    });
    const approved = await assertCommit(preview.id, preview);
    const checked: Array<string | undefined> = [];
    let liveTarget = "CRAFT-DOC-21";
    let writeRequests = 0;
    let revokeDuringCheck = false;
    const validateDestination = async (surface?: "craft" | "wps") => {
      checked.push(surface);
      if (revokeDuringCheck) releasePreview(preview.id);
      if (surface === "craft" && liveTarget !== "CRAFT-DOC-21")
        throw new Error("Craft destination changed; review again");
    };
    const grant = authorizeRemoteReview(
      approved,
      item,
      [targetBoundBody],
      validateDestination,
      { craft: "CRAFT-DOC-21" },
    );
    const [released] = await takeRemoteReview(grant, item, ["craft"]);
    // 先取「首写前复核」闭包，再按真实链路消费正文
    const validator = remoteSurfaceValidator(released, "craft");
    expect(await readReleasedBody(released, "craft")).to.equal(body.body);
    await validator();
    expect(checked.filter((s) => s === "craft").length).to.be.at.least(2);
    // 模拟审批后单篇映射改变；写请求计数应保持为零。
    liveTarget = "CRAFT-DOC-CHANGED";
    await validator()
      .then(() => {
        writeRequests += 1;
      })
      .catch(() => undefined);
    expect(writeRequests).to.equal(0);
    // 审批可在异步目标复核期间撤销，而非仅在调用前撤销。
    liveTarget = "CRAFT-DOC-21";
    revokeDuringCheck = true;
    expect(await validator().catch(String)).to.include("approval expired");
    expect(await validator().catch(String)).to.include("approval expired");
    // 端别不匹配或未授权正文直接拒绝
    expect(() => remoteSurfaceValidator(released, "wps")).to.throw(
      "not authorized",
    );
    expect(() =>
      remoteSurfaceValidator({ ...body, surface: "wps" } as any, "wps"),
    ).to.throw("not authorized");
  });

  it("binds a legacy Extra Craft target into preview approval", async function () {
    const compose = {
      pkoId: "1:LEGACY-TARGET",
      payloadDigest: "tree-legacy",
      slots: [],
      remoteLayoutDigests: { craft: "body-digest" },
      remoteTargetIds: { craft: "LEGACY-CRAFT-DOC" },
    } as any;
    const preview = await savePreview({
      libraryID: 1,
      itemIds: [41],
      markdown: "review",
      quotes: [],
      compose,
    });
    expect(
      (await assertCommit(preview.id, preview)).compose?.remoteTargetIds,
    ).to.deep.equal({ craft: "LEGACY-CRAFT-DOC" });
  });

  it("rejects Craft target retargeting after the preview is approved", async function () {
    const target = { libraryID: 1, itemIds: [31] };
    const compose = {
      pkoId: "1:TARGET",
      payloadDigest: "tree-target",
      slots: [],
      remoteLayoutDigests: { craft: "body-digest" },
      remoteTargetIds: { craft: "CRAFT-DOC-APPROVED" },
    } as any;
    const preview = await savePreview({
      ...target,
      markdown: "review",
      quotes: [],
      compose,
    });
    const changed = await assertCommit(preview.id, {
      ...target,
      compose: {
        ...compose,
        remoteTargetIds: { craft: "CRAFT-DOC-CHANGED" },
      },
      commitDigest: preview.commitDigest,
    }).then(
      () => undefined,
      (reason: unknown) => reason,
    );

    expect(String(changed)).to.include("E004");
  });

  it("revokes released bodies and grants when the approval is closed", async function () {
    const body = await prepareRemoteLayoutPayload(
      {
        pkoId: "1:ABCD",
        composeDigest: "tree",
        profileId: "native-v1",
        surfaces: {
          craft: {
            surface: "craft",
            diagnostics: [],
            blocks: [
              {
                layer: "L2",
                role: "title",
                idempotencyKey: "title",
                markdown: "# Paper",
              },
            ],
          },
          wps: { surface: "wps", diagnostics: [], blocks: [] },
          zotero: { surface: "zotero", diagnostics: [], blocks: [] },
        },
      },
      "craft",
    );
    const item = { libraryID: 1, id: 12 } as Zotero.Item;
    const preview = await savePreview({
      libraryID: 1,
      itemIds: [12],
      markdown: "review",
      quotes: [],
      compose: {
        pkoId: "1:ABCD",
        payloadDigest: "tree",
        slots: [],
        remoteLayoutDigests: { craft: body.digest },
      },
    });
    const approved = await assertCommit(preview.id, preview);
    expect(() =>
      authorizeRemoteReview(approved, item, [{ ...body }]),
    ).to.throw();
    const grant = authorizeRemoteReview(approved, item, [body]);
    const [released] = await takeRemoteReview(grant, item, ["craft"]);
    expect(
      await takeRemoteReview(grant, item, ["craft"]).catch(String),
    ).to.include("target changed");
    releasePreview(preview.id);
    const nextApproval = await assertCommit(preview.id, preview);
    expect(await readReleasedBody(released, "craft").catch(String)).to.include(
      "not authorized",
    );
    const interruptedGrant = authorizeRemoteReview(
      nextApproval,
      item,
      [body],
      async () => releasePreview(preview.id),
    );
    expect(
      await takeRemoteReview(interruptedGrant, item, ["craft"]).catch(String),
    ).to.include("approval expired");
    const finalApproval = await assertCommit(preview.id, preview);
    const nextGrant = authorizeRemoteReview(finalApproval, item, [body]);
    consumePreview(preview.id);
    expect(
      await takeRemoteReview(nextGrant, item, ["craft"]).catch(String),
    ).to.include("target changed");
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
