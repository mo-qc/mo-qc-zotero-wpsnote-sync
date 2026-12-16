import { expect } from "chai";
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

describe("window lifecycle", function () {
  const g = globalThis as any;
  let original: Record<string, unknown>;

  beforeEach(function () {
    original = Object.fromEntries(
      ["addon", "ztoolkit"].map((key) => [key, g[key]]),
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
  });

  afterEach(function () {
    closeSyncHistoryWindow();
    g.addon = original.addon;
    g.ztoolkit = original.ztoolkit;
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
