import { expect } from "chai";
import { installTestGlobals } from "../testGlobals";
import {
  isQuietNow,
  trackQuietPreview,
  shouldStayQuiet,
} from "../../src/modules/ui/quietMode";

describe("Background notification quiet mode", function () {
  it("suppresses reminders for each independent busy context", function () {
    expect(shouldStayQuiet(true, true, false, false)).to.equal(true);
    expect(shouldStayQuiet(true, false, true, false)).to.equal(true);
    expect(shouldStayQuiet(true, false, false, true)).to.equal(true);
    expect(shouldStayQuiet(true, false, false, false)).to.equal(false);
    expect(shouldStayQuiet(false, true, true, true)).to.equal(false);
  });

  it("keeps fullscreen suppression when the editor probe throws", function () {
    const globals = installTestGlobals({
      prefs: { quietMode: true },
      zotero: {
        getMainWindow: () => ({
          document: { fullscreenElement: {} },
          ZoteroPane: {
            getSelectedItems: () => [{ id: 1, isNote: () => true }],
          },
        }),
        BetterNotes: {
          data: { alive: true, initialized: true },
          api: {
            editor: {
              getEditorInstance: () => {
                throw new Error("Unavailable");
              },
            },
          },
        },
      },
    });
    try {
      expect(isQuietNow()).to.equal(true);
    } finally {
      globals.restore();
    }
  });

  for (const [windowType, expectedSelector] of [
    ["BetterNotes-workspaceWindow", "bn-workspace"],
    ["zotero:note", "#zotero-note-editor"],
  ]) {

    it(`detects a live ${windowType} editor without a main-window selection`, function () {
      const globals = installTestGlobals({
        prefs: { quietMode: true },
        zotero: {
          getMainWindow: () => undefined,
          BetterNotes: {
            data: { alive: true, initialized: true },
            api: {
              editor: {
                getEditorInstance: (id: number) => (id === 7 ? {} : undefined),
              },
            },
          },
        },
      });
      const scope = globalThis as any;
      const previous = scope.Services;
      const win = {
        closed: false,
        document: {
          querySelector: (selector: string) =>
            selector === expectedSelector
              ? { item: { id: 7, isNote: () => true } }
              : undefined,
        },
      };
      scope.Services = {
        wm: {
          getEnumerator: (type: string) => {
            let pending = type === windowType;
            return {
              hasMoreElements: () => pending,
              getNext: () => {
                pending = false;
                return win;
              },
            };
          },
        },
      };
      try {
        expect(isQuietNow()).to.equal(true);
        win.closed = true;
        expect(isQuietNow()).to.equal(false);
      } finally {
        scope.Services = previous;
        globals.restore();
      }
    });
  }

  it("keeps quiet until the final preview closes without double tracking", function () {
    const globals = installTestGlobals({
      prefs: { quietMode: true },
      zotero: { getMainWindow: () => undefined },
    });
    const a = new EventTarget();
    const b = new EventTarget();
    try {
      trackQuietPreview(a as unknown as Window);
      trackQuietPreview(a as unknown as Window);
      trackQuietPreview(b as unknown as Window);
      a.dispatchEvent(new Event("unload"));
      expect(isQuietNow()).to.equal(true);
      b.dispatchEvent(new Event("unload"));
      expect(isQuietNow()).to.equal(false);
    } finally {
      a.dispatchEvent(new Event("unload"));
      b.dispatchEvent(new Event("unload"));
      globals.restore();
    }
  });
});
