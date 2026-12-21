import { expect } from "chai";
import { installFakeLocale } from "./localeHelper";
import type {
  mergeSyncResults as MergeSyncResults,
  SyncResult,
} from "../src/modules/syncEngine";
import type { getCraftNoteUrl as GetCraftNoteUrl } from "../src/modules/syncMapping";

const storage: Record<string, any> = {};
(globalThis as any).Zotero = {
  Prefs: {
    get: (key: string) => storage[key],
    set: (key: string, value: any) => {
      storage[key] = value;
    },
  },
  log: () => {},
};
(globalThis as any).ztoolkit = { log: () => {} };

function result(over: Partial<SyncResult> = {}): SyncResult {
  return {
    success: true,
    itemKey: "KEY1",
    title: "Paper",
    ...over,
  };
}

describe("dual-target result aggregation", function () {
  let mergeSyncResults: typeof MergeSyncResults;
  let getCraftNoteUrl: typeof GetCraftNoteUrl;

  before(async function () {
    // mergeSyncResults 的错误文案走 ftl，装假 locale 才能做插值断言
    installFakeLocale();
    mergeSyncResults = (await import("../src/modules/syncEngine"))
      .mergeSyncResults;
    getCraftNoteUrl = (await import("../src/modules/syncMapping"))
      .getCraftNoteUrl;
  });

  it("keeps both targets when everything succeeds", function () {
    const wps = result({ noteId: "NOTE1", noteUrl: "https://wps/1" });
    const craft = result({ noteId: "DOC1", noteUrl: "https://craft/1" });
    const merged = mergeSyncResults([wps, craft], ["wps", "craft"]);
    expect(merged.success).to.equal(true);
    // 兼容字段仍指向 WPS
    expect(merged.noteId).to.equal("NOTE1");
    expect(merged.noteUrl).to.equal("https://wps/1");
    expect(merged.targetResults).to.have.lengthOf(2);
    expect(merged.targetResults?.[1]).to.deep.include({
      target: "craft",
      success: true,
      noteId: "DOC1",
      noteUrl: "https://craft/1",
    });
  });

  it("retains index uncertainty without replacing successful detail results", function () {
    const library = {
      collectionId: "COL1",
      outcome: "unknown" as const,
      pendingCreate: true,
      lastIndexError: "Readback unavailable",
    };
    const merged = mergeSyncResults(
      [
        result({ noteId: "NOTE1", noteUrl: "https://wps/1" }),
        result({
          noteId: "DOC1",
          noteUrl: "https://craft/1",
          craftLibrary: library,
          partialWarning: library.lastIndexError,
        }),
      ],
      ["wps", "craft"],
    );
    expect(merged.success).to.equal(true);
    expect(merged.noteId).to.equal("NOTE1");
    expect(merged.targetResults?.[1]).to.deep.include({
      success: true,
      partial: true,
      noteId: "DOC1",
      craftLibrary: library,
    });
    expect(merged.targetResults?.[0].craftLibrary).to.equal(undefined);
  });

  it("works when Craft is the first target", function () {
    const craft = result({ noteId: "DOC1", noteUrl: "https://craft/1" });
    const wps = result({ noteId: "NOTE1", noteUrl: "https://wps/1" });
    const merged = mergeSyncResults([craft, wps], ["craft", "wps"]);
    expect(merged.noteId).to.equal("NOTE1");
    expect(merged.targetResults?.[0].target).to.equal("craft");
  });

  it("reports the failing target and still retains both outcomes", function () {
    const wps = result({ noteId: "NOTE1" });
    const craft = result({ success: false, error: "429 too many requests" });
    const merged = mergeSyncResults([wps, craft], ["wps", "craft"]);
    expect(merged.success).to.equal(false);
    expect(merged.error).to.include("Craft");
    expect(merged.error).to.include("429");
    expect(merged.targetResults?.[0].success).to.equal(true);
    expect(merged.targetResults?.[1].success).to.equal(false);
  });

  it("does not flatten an unknown outcome or a target that was not attempted", function () {
    const merged = mergeSyncResults(
      [
        result({ success: false, outcome: "unknown", readback: "reachable" }),
        result({ success: false, outcome: "not-attempted" }),
      ],
      ["craft", "wps"],
    );
    expect(merged.success).to.equal(false);
    expect(merged.targetResults?.[0].readback).to.equal("reachable");
    expect(merged.targetResults?.map(({ outcome }) => outcome)).to.deep.equal([
      "unknown",
      "not-attempted",
    ]);
  });

  it("resolves Craft URL from the dedicated field", function () {
    expect(
      getCraftNoteUrl({
        lastSync: 1,
        noteId: "NOTE1",
        noteUrl: "https://wps/1",
        craftDocId: "DOC1",
        craftNoteUrl: "https://craft/1",
      }),
    ).to.equal("https://craft/1");
  });

  it("falls back to the legacy noteUrl only for craft-only entries", function () {
    expect(
      getCraftNoteUrl({
        lastSync: 1,
        craftDocId: "DOC1",
        noteUrl: "https://craft/legacy",
      }),
    ).to.equal("https://craft/legacy");
    // 双目标条目绝不把 WPS 链接误当 Craft 链接
    expect(
      getCraftNoteUrl({
        lastSync: 1,
        noteId: "NOTE1",
        noteUrl: "https://wps/1",
        craftDocId: "DOC1",
      }),
    ).to.equal("");
  });
});
