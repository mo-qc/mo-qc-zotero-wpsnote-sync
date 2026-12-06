import { expect } from "chai";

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

(globalThis as any).ztoolkit = {
  log: () => {},
};

describe("noteProfile", function () {
  let recordSyncResult: typeof import("../src/modules/syncMapping").recordSyncResult;
  let removeMappedNote: typeof import("../src/modules/syncMapping").removeMappedNote;
  let getNoteProfile: typeof import("../src/utils/noteProfile").getNoteProfile;
  let listNoteProfiles: typeof import("../src/utils/noteProfile").listNoteProfiles;
  let isNoteGenerated: typeof import("../src/utils/noteProfile").isNoteGenerated;

  before(async function () {
    const mapping = await import("../src/modules/syncMapping");
    recordSyncResult = mapping.recordSyncResult;
    removeMappedNote = mapping.removeMappedNote;
    const profile = await import("../src/utils/noteProfile");
    getNoteProfile = profile.getNoteProfile;
    listNoteProfiles = profile.listNoteProfiles;
    isNoteGenerated = profile.isNoteGenerated;
  });

  const clearAll = () => {
    for (const p of listNoteProfiles()) removeMappedNote(p.itemKey);
  };

  beforeEach(clearAll);
  // 同步映射缓存是模块级单例，文件跑完必须清干净，避免污染后续文件
  afterEach(clearAll);

  it("无映射返回 null", function () {
    expect(getNoteProfile("NOPE")).to.equal(null);
    expect(listNoteProfiles()).to.have.lengthOf(0);
  });

  it("聚合双目标字段（WPS / Craft 分列，hash 独立）", function () {
    recordSyncResult("ITEM1", {
      success: true,
      title: "Paper One",
      noteId: "NOTE1",
      noteUrl: "https://wps/1",
      wpsContentHash: "HASHWPS",
      craftDocId: "DOC1",
      craftNoteUrl: "https://craft/1",
      craftContentHash: "HASHCRAFT",
      itemModified: "2026-01-01T00:00:00.000Z",
    });
    const p = getNoteProfile("ITEM1");
    expect(p).to.not.equal(null);
    expect(p!.status).to.equal("success");
    expect(p!.title).to.equal("Paper One");
    expect(p!.wps).to.deep.include({
      id: "NOTE1",
      url: "https://wps/1",
      contentHash: "HASHWPS",
    });
    expect(p!.craft).to.deep.include({
      id: "DOC1",
      url: "https://craft/1",
      contentHash: "HASHCRAFT",
    });
    expect(isNoteGenerated(p!)).to.equal(true);
    expect(p!.itemModified).to.equal("2026-01-01T00:00:00.000Z");
  });

  it("状态：失败与未生成", function () {
    recordSyncResult("ITEM2", {
      success: false,
      title: "Paper Two",
      error: "boom",
      errorType: "network",
      errorCode: 500,
    });
    const failed = getNoteProfile("ITEM2");
    expect(failed!.status).to.equal("failed");
    expect(failed!.lastError).to.equal("boom");
    expect(failed!.lastErrorType).to.equal("network");
    expect(isNoteGenerated(failed!)).to.equal(false);

    recordSyncResult("ITEM3", {
      success: true,
      title: "Paper Three",
    });
    expect(getNoteProfile("ITEM3")!.status).to.equal("success");
  });

  it("listNoteProfiles 按最近同步倒序", function () {
    const realNow = Date.now;
    try {
      let offset = 0;
      Date.now = () => realNow.call(Date) + offset;
      recordSyncResult("OLDER", {
        success: true,
        title: "Older",
        noteId: "N1",
      });
      offset = 1000;
      recordSyncResult("NEWER", {
        success: true,
        title: "Newer",
        noteId: "N2",
      });
    } finally {
      Date.now = realNow;
    }
    const keys = listNoteProfiles().map((p) => p.itemKey);
    expect(keys.indexOf("1:NEWER")).to.be.lessThan(keys.indexOf("1:OLDER"));
  });
});
