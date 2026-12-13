import { expect } from "chai";
import {
  closeAnalysisWorkbench,
  openAnalysisWorkbench,
} from "../../src/modules/analysis/workbench";
import {
  closeSyncHistoryWindow,
  openSyncHistory,
} from "../../src/modules/ui/history";

class FakeWindow {
  closed = false;
  focusCalls = 0;
  readonly listeners = new Map<string, Array<() => void>>();
  readonly document = {
    readyState: "loading",
    location: { href: "about:blank" },
    documentElement: { appendChild: () => undefined },
    getElementById: () => null,
    createElementNS: () => ({ id: "", textContent: "" }),
  };

  addEventListener(type: string, listener: () => void) {
    this.listeners.set(type, [...(this.listeners.get(type) || []), listener]);
  }
  removeEventListener(type: string, listener: () => void) {
    this.listeners.set(
      type,
      (this.listeners.get(type) || []).filter((entry) => entry !== listener),
    );
  }
  dispatch(type: string) {
    for (const listener of [...(this.listeners.get(type) || [])]) listener();
  }
  focus() {
    this.focusCalls++;
  }
  close() {
    if (this.closed) return;
    this.closed = true;
    this.dispatch("unload");
  }
  navigateToWorkbench() {
    this.dispatch("unload");
    this.document.location.href =
      "chrome://zoterowpsnotesync/content/analysis-workbench.xhtml";
    this.document.readyState = "complete";
    this.dispatch("load");
  }
}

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

describe("window lifecycle", function () {
  const g = globalThis as any;
  let original: Record<string, unknown>;
  let win: FakeWindow;
  let opened: number;

  beforeEach(function () {
    original = Object.fromEntries(
      ["addon", "ztoolkit", "Zotero"].map((key) => [key, g[key]]),
    );
    win = new FakeWindow();
    opened = 0;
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
    g.Zotero = {
      getMainWindow: () => ({
        openDialog: () => {
          opened++;
          return win;
        },
      }),
    };
  });

  afterEach(function () {
    closeAnalysisWorkbench();
    closeSyncHistoryWindow();
    g.addon = original.addon;
    g.ztoolkit = original.ztoolkit;
    g.Zotero = original.Zotero;
  });

  it("keeps the workbench registered across its initial about:blank navigation", async function () {
    const pending = openAnalysisWorkbench();
    await Promise.resolve();
    win.navigateToWorkbench();
    await pending;
    expect(g.addon.data.ui.analysisWorkbench).to.equal(win);
    expect(win.closed).to.equal(false);
  });

  it("focuses the registered workbench instead of opening another", async function () {
    const pending = openAnalysisWorkbench();
    await Promise.resolve();
    win.navigateToWorkbench();
    await pending;
    await openAnalysisWorkbench();
    expect(opened).to.equal(1);
    expect(win.focusCalls).to.equal(1);
  });

  it("closes and unregisters the workbench during loading", async function () {
    const pending = openAnalysisWorkbench();
    await Promise.resolve();
    closeAnalysisWorkbench();
    await pending;
    expect(win.closed).to.equal(true);
    expect(g.addon.data.ui.analysisWorkbench).to.equal(undefined);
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
