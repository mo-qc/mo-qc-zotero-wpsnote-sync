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
  let setCraftLibraryState: typeof import("../src/modules/syncMapping").setCraftLibraryState;
  let removeMappedNote: typeof import("../src/modules/syncMapping").removeMappedNote;
  let getNoteProfile: typeof import("../src/utils/noteProfile").getNoteProfile;
  let listNoteProfiles: typeof import("../src/utils/noteProfile").listNoteProfiles;
  let isNoteGenerated: typeof import("../src/utils/noteProfile").isNoteGenerated;

  before(async function () {
    const mapping = await import("../src/modules/syncMapping");
    recordSyncResult = mapping.recordSyncResult;
    setCraftLibraryState = mapping.setCraftLibraryState;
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
    expect(p!.status).to.equal("pending");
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

  it("retains the WPS failure after Craft succeeds", function () {
    recordSyncResult("BOTH", {
      target: "wps",
      success: false,
      outcome: "unknown",
      error: "WPS readback unavailable",
    });
    recordSyncResult("BOTH", {
      target: "craft",
      success: true,
      craftDocId: "CRAFT",
      craftContentHash: "VERIFIED",
    });

    const profile = getNoteProfile("BOTH")!;
    expect(profile.status).to.equal("failed");
    expect(profile.wps.attempt?.outcome).to.equal("unknown");
    expect(profile.wps.attempt?.error).to.equal("WPS readback unavailable");
    expect(profile.craft.attempt?.outcome).to.equal("success");
    expect(profile.craft.id).to.equal("CRAFT");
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

  async function setLibraryAt(
    ...args: Parameters<typeof setCraftLibraryState>
  ) {
    const now = Date.now;
    Date.now = () => args[3].lastIndexSync!;
    try {
      await setCraftLibraryState(...args);
    } finally {
      Date.now = now;
    }
  }

  it("投影最近失败或未知的 Collection 索引，不掩盖正文成功", async function () {
    recordSyncResult("LIBRARY", {
      success: true,
      title: "Indexed paper",
      craftDocId: "DETAIL",
      craftNoteUrl: "https://craft/DETAIL",
    });
    await setLibraryAt("LIBRARY", "older", "OLD", {
      collectionItemId: "OLD-ROW",
      lastIndexSync: 100,
      outcome: "success",
    });
    await setLibraryAt("LIBRARY", "latest", "LATEST", {
      collectionItemId: "ROW",
      lastIndexSync: 200,
      lastIndexError: "index failed",
      outcome: "failed",
    });
    const profile = getNoteProfile("LIBRARY")!;
    expect(profile.status).to.equal("success");
    expect(profile.craft.id).to.equal("DETAIL");
    expect(profile.craftLibrary?.collectionItemId).to.equal("ROW");
    expect(profile.craftLibrary?.lastIndexError).to.equal("index failed");
    await setLibraryAt("LIBRARY", "older", "UNKNOWN", {
      lastIndexSync: 300,
      outcome: "unknown",
      lastIndexError: "read back first",
    });
    expect(listNoteProfiles()[0].craftLibrary?.outcome).to.equal("unknown");
    expect(listNoteProfiles()[0].craftLibrary?.collectionId).to.equal(
      "UNKNOWN",
    );
  });

  it("只有 Collection 行时不视作已生成正文", async function () {
    recordSyncResult("ROWONLY", { success: false, title: "No detail" });
    await setLibraryAt("ROWONLY", "library", "COLLECTION", {
      collectionItemId: "ROW",
      lastIndexSync: 100,
      outcome: "unknown",
    });
    expect(isNoteGenerated(getNoteProfile("ROWONLY")!)).to.equal(false);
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
