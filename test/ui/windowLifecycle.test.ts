import { expect } from "chai";
import { showResults } from "../../src/modules/ui/dialogs";
import { showOperationStatus } from "../../src/modules/ui/operationNotice";
import type { SyncResult } from "../../src/modules/syncTypes";
import {
  closeSyncHistoryWindow,
  openSyncHistory,
} from "../../src/modules/ui/history";

class FakeHistoryWindow {
  closed = false;
  focusCalls = 0;
  document = {
    readyState: "complete",
    getElementById: () => {
      historyDocumentReads++;
      return null;
    },
    querySelector: () => null,
    createElementNS: () => ({ style: {}, contentDocument: null }),
  };

  focus() {
    this.focusCalls++;
  }
  close() {
    this.closed = true;
  }
}

class FakeDialog {
  static instances = 0;
  window?: FakeHistoryWindow;
  data: Record<string, () => void> = {};

  constructor() {
    FakeDialog.instances++;
  }
  setDialogData(data: Record<string, () => void>) {
    this.data = data;
    return this;
  }
  addCell() {
    return this;
  }
  open() {
    this.window = new FakeHistoryWindow();
    queueMicrotask(() => this.data.loadCallback?.());
  }
}

let historyDocumentReads = 0;
class NoticeElement {
  private text = "";
  get textContent() {
    return this.text;
  }
  set textContent(value: string) {
    this.text = value;
    this.children = [];
  }
  hidden = false;
  style = {};
  children: NoticeElement[] = [];
  click?: () => void;

  setAttribute() {}
  addEventListener(_event: string, listener: () => void) {
    this.click = listener;
  }
  append(...children: (string | NoticeElement)[]) {
    this.children.push(
      ...children.filter(
        (child): child is NoticeElement => typeof child !== "string",
      ),
    );
  }
  remove() {
    this.textContent = "";
    this.children = [];
  }
  get details() {
    return [
      this.textContent,
      ...this.children.map((child) => child.textContent),
    ].join(" ");
  }
}

let statusRow: NoticeElement;
let noticeWindow: Window;
let dismissTimer: (() => void) | undefined;

describe("window lifecycle", function () {
  const g = globalThis as any;
  let original: Record<string, unknown>;

  beforeEach(function () {
    original = Object.fromEntries(
      ["addon", "ztoolkit", "Zotero"].map((key) => [key, g[key]]),
    );
    historyDocumentReads = 0;
    FakeDialog.instances = 0;
    g.addon = {
      data: {
        alive: true,
        config: { addonRef: "zoterowpsnotesync", addonName: "Notes" },
        ui: {},
        locale: {
          current: {
            formatMessagesSync: (messages: Array<{ id: string }>) =>
              messages.map(({ id }) => ({ value: id, attributes: null })),
          },
        },
      },
    };
    g.ztoolkit = { log: () => undefined, Dialog: FakeDialog };
    statusRow = new NoticeElement();
    dismissTimer = undefined;
    noticeWindow = {
      closed: false,
      document: {
        getElementById: () => statusRow,
        createElementNS: () => new NoticeElement(),
      },
      setTimeout: (callback: () => void) => {
        dismissTimer = callback;
        return 1;
      },
      clearTimeout: () => {
        dismissTimer = undefined;
      },
    } as unknown as Window;
    g.Zotero = {
      Prefs: { get: () => "{}", set: () => undefined },
      getMainWindow: () => noticeWindow,
    };
  });

  afterEach(function () {
    closeSyncHistoryWindow();
    g.addon = original.addon;
    g.ztoolkit = original.ztoolkit;
    g.Zotero = original.Zotero;
  });

  function renderResults(result: SyncResult): string {
    showResults([result]);
    return statusRow.details;
  }

  it("只展示摘要，未知结果可展开详情并关闭", function () {
    const result = craftResult();
    result.targetResults![0] = {
      target: "craft",
      success: false,
      outcome: "unknown",
    };
    result.craftLibrary = { collectionId: "COLLECTION", outcome: "success" };
    showResults([result], noticeWindow, false, "Craft");
    expect(statusRow.textContent).to.contain("operation-sync-unconfirmed");
    expect(statusRow.textContent).not.to.contain("COLLECTION");
    const [toggle, close, panel] = statusRow.children;
    expect(panel.hidden).to.equal(true);
    toggle.click?.();
    expect(panel.hidden).to.equal(false);
    expect(panel.textContent).to.contain("COLLECTION");
    expect(dismissTimer).to.equal(undefined);
    close.click?.();
    expect(statusRow.textContent).to.equal("");
  });

  it("新操作取消旧通知的计时，取消状态自动收起", function () {
    showOperationStatus(noticeWindow, "done");
    expect(dismissTimer).to.be.a("function");
    showOperationStatus(noticeWindow, "pending", [], "等待确认");
    expect(dismissTimer).to.equal(undefined);
    expect(statusRow.textContent).to.equal("等待确认");
    showOperationStatus(noticeWindow, "cancelled", [], "已取消");
    dismissTimer?.();
    expect(statusRow.textContent).to.equal("");
  });

  function craftResult(): SyncResult {
    return {
      item: {} as Zotero.Item,
      success: true,
      targetResults: [{ target: "craft", success: true, unchanged: true }],
    };
  }

  it("Collection 索引失败保持正文成功，但结果为部分完成", function () {
    const result = craftResult();
    result.craftLibrary = {
      collectionId: "COLLECTION",
      collectionItemId: "ROW",
      outcome: "failed",
    };
    const text = renderResults(result);
    expect(result.success).to.equal(true);
    expect(text).to.contain("索引: 失败（不影响正文同步结果）");
    expect(text).to.contain("Collection ID: COLLECTION");
    expect(text).to.contain("行 ID: ROW");
    expect(text).to.contain("失败");
    expect(text).not.to.contain("sync-status-no-writes");
    expect(text).not.to.contain("analysis-operation-done");
  });

  it("目标上的 unknown 索引明确提示只读核对而不是完全成功", function () {
    const result = craftResult();
    result.targetResults![0].craftLibrary = {
      collectionId: "COLLECTION",
      outcome: "unknown",
    };
    const text = renderResults(result);
    expect(text).to.contain(
      "索引: 结果未知，请先只读核对，不要直接重试 (unknown)",
    );
    expect(text).to.contain("结果未知");
    expect(text).to.contain("只读核对");
    expect(text).to.contain("sync-status-unconfirmed");
    expect(text).not.to.contain("sync-status-no-writes");
  });

  it("正文未变化但 Collection 写入过时不显示零写入", function () {
    const result = craftResult();
    result.craftLibrary = {
      collectionId: "COLLECTION",
      outcome: "success",
    };
    const text = renderResults(result);
    expect(text).to.contain("analysis-operation-done");
    expect(text).not.to.contain("sync-status-no-writes");
    result.craftLibrary.unchanged = true;
    expect(renderResults(result)).to.contain("sync-status-no-writes");
  });

  it("历史独立展示索引失败与正文成功，行 ID 不作链接", async function () {
    const mapping = await import("../../src/modules/syncMapping");
    const key = "1:HISTORYLIBRARY";
    const originalPrefs = g.Zotero.Prefs;
    g.Zotero.Prefs = {
      get: () => "{}",
      set: () => undefined,
    };
    try {
      mapping.removeMappedNote(key);
      mapping.recordSyncResult(key, {
        success: true,
        title: "Detail success",
        craftDocId: "DETAIL-ID",
        craftNoteUrl: "https://docs.craft.do/DETAIL-ID",
      });
      await mapping.setCraftLibraryState(key, "scope", "COLLECTION-ID", {
        collectionItemId: "ROW-ID",
        outcome: "failed",
        lastIndexError: "index <failed>",
      });
      openSyncHistory();
      const iframe = {
        style: {},
        contentDocument: null,
        isConnected: false,
        srcdoc: "",
      };
      const doc = g.addon.data.ui.syncHistory.document;
      doc.getElementById = () => ({ appendChild: () => undefined });
      doc.createElementNS = () => iframe;
      showResults([
        {
          success: true,
          targetResults: [{ target: "craft", success: true }],
          craftLibrary: {
            collectionId: "COLLECTION-ID",
            collectionItemId: "ROW-ID",
            outcome: "failed",
            lastIndexError: "index <failed>",
          },
        },
      ]);
      expect(statusRow.details).to.contain("Collection ID: COLLECTION-ID");
      expect(statusRow.details).to.contain("行 ID: ROW-ID");
      expect(statusRow.details).to.contain("不影响正文同步结果");
    } finally {
      mapping.removeMappedNote(key);
      g.Zotero.Prefs = originalPrefs;
    }
  });

  it("focuses the registered history window instead of opening another", async function () {
    openSyncHistory();
    await Promise.resolve();
    openSyncHistory();
    expect(FakeDialog.instances).to.equal(1);
    expect(g.addon.data.ui.syncHistory.focusCalls).to.equal(1);
    expect(historyDocumentReads).to.equal(1);
  });

  it("does not revive a history window closed before its load callback", async function () {
    openSyncHistory();
    const win = g.addon.data.ui.syncHistory;
    closeSyncHistoryWindow();
    await Promise.resolve();
    expect(win.closed).to.equal(true);
    expect(g.addon.data.ui.syncHistory).to.equal(undefined);
    expect(historyDocumentReads).to.equal(0);
  });
});
