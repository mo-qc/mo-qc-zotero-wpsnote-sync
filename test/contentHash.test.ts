import { expect } from "chai";
import {
  computeContentHash,
  classifySyncChange,
} from "../src/utils/contentHash";
import type {
  getWpsContentHash as GetWpsContentHash,
  getCraftContentHash as GetCraftContentHash,
} from "../src/modules/syncMapping";

const HASH = computeContentHash("body-v1");

describe("contentHash / three-way change detection", function () {
  let getWpsContentHash: typeof GetWpsContentHash;
  let getCraftContentHash: typeof GetCraftContentHash;

  before(async function () {
    const mod = await import("../src/modules/syncMapping");
    getWpsContentHash = mod.getWpsContentHash;
    getCraftContentHash = mod.getCraftContentHash;
  });

  it("is stable, content-sensitive and 64-bit hex", function () {
    expect(computeContentHash("hello world")).to.match(/^[0-9a-f]{16}$/);
    expect(computeContentHash("hello world")).to.equal(
      computeContentHash("hello world"),
    );
    expect(computeContentHash("hello world")).to.not.equal(
      computeContentHash("hello world!"),
    );
  });

  it("reports no change when local and remote both match the baseline", function () {
    const v = classifySyncChange({
      baseHash: HASH,
      localHash: HASH,
      remoteChanged: false,
    });
    expect(v).to.deep.equal({
      hasBaseline: true,
      localChanged: false,
      remoteChanged: false,
      kind: "none",
    });
  });

  it("allows a safe overwrite when only Zotero changed", function () {
    expect(
      classifySyncChange({
        baseHash: HASH,
        localHash: computeContentHash("body-v2"),
        remoteChanged: false,
      }).kind,
    ).to.equal("local");
  });

  it("flags remote-only edits", function () {
    expect(
      classifySyncChange({
        baseHash: HASH,
        localHash: HASH,
        remoteChanged: true,
      }).kind,
    ).to.equal("remote");
  });

  it("flags both-sided edits so auto-sync cannot silently overwrite", function () {
    const v = classifySyncChange({
      baseHash: HASH,
      localHash: computeContentHash("body-v2"),
      remoteChanged: true,
    });
    expect(v.kind).to.equal("both");
    expect(v.localChanged).to.equal(true);
    expect(v.remoteChanged).to.equal(true);
  });

  it("treats a missing baseline as a forced full sync", function () {
    const v = classifySyncChange({
      baseHash: "",
      localHash: HASH,
      remoteChanged: false,
    });
    expect(v.hasBaseline).to.equal(false);
    expect(v.localChanged).to.equal(true);
    expect(v.kind).to.equal("local");
  });

  it("keeps WPS and Craft baselines independent", function () {
    const entry = {
      lastSync: 1,
      noteId: "NOTE1",
      craftDocId: "DOC1",
      wpsContentHash: "wps-aaa",
      craftContentHash: "craft-bbb",
      contentHash: "legacy-ccc",
    };
    expect(getWpsContentHash(entry)).to.equal("wps-aaa");
    expect(getCraftContentHash(entry)).to.equal("craft-bbb");
    // 旧映射没有专用字段时，只把 contentHash 回退给 Craft，绝不串到 WPS
    expect(
      getWpsContentHash({ lastSync: 1, contentHash: "legacy-ccc" }),
    ).to.equal("");
    expect(
      getCraftContentHash({ lastSync: 1, contentHash: "legacy-ccc" }),
    ).to.equal("legacy-ccc");
  });
});
