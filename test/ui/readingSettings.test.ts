import { expect } from "chai";
import { bindReadingSettings } from "../../src/modules/ui/readingSettings";

class Control extends EventTarget {
  value = "";
  disabled = false;
  textContent = "";
  attributes = new Map<string, string>();
  setAttribute(key: string, value: string) {
    this.attributes.set(key, value);
  }
  removeAttribute(key: string) {
    this.attributes.delete(key);
  }
  fire(type: string) {
    this.dispatchEvent(new Event(type));
  }
}

describe("reading settings binding", function () {
  it("stages input and reset, applies only changes, and discards invalid edits", function () {
    const globals = globalThis as any;
    const previous = {
      Zotero: globals.Zotero,
      addon: globals.addon,
      Services: globals.Services,
    };
    const stored = new Map<string, unknown>([["pkoDraftMode", "direct"]]);
    const writes: [string, unknown][] = [];
    const name = (key: string) => key.split(".").pop()!;
    globals.Zotero = {
      Prefs: {
        get: (key: string) => stored.get(name(key)),
        set: (key: string, value: unknown) => {
          writes.push([name(key), value]);
          stored.set(name(key), value);
        },
      },
    };
    globals.addon = { data: {} };
    let closeCount = 0;
    let promptCount = 0;
    let choice = 1;
    const win = Object.assign(new EventTarget(), { close: () => closeCount++ });
    const body = new Control();
    const command = new Control();
    globals.Services = {
      prompt: {
        confirmEx: () => {
          promptCount++;
          return choice;
        },
      },
    };
    try {
      const [apply, discard, reset, mode, sections, threshold, poll, quiet] =
        Array.from({ length: 8 }, () => new Control());
      const [contentMarker, syncMarker, exportMarker] = Array.from(
        { length: 3 },
        () => new Control(),
      );
      const resetLayout = new Control();
      const resetNotifications = new Control();
      Object.assign(quiet, { checked: false });
      const ids = new Map([
        ["zws-pref-apply", apply],
        ["key_close", command],
        ["zws-pref-preview-body", body],
        ["zws-pref-discard", discard],
        ["zws-reset-content-group", reset],
        ["zws-reset-sync-layout", resetLayout],
        ["zws-reset-notifications", resetNotifications],
      ]);
      const selectors = new Map(
        [
          ["pkoDraftMode", mode],
          ["pkoSectionDefault", sections],
          ["craftSubpageThreshold", threshold],
          ["reauthorPollSeconds", poll],
          ["quietMode", quiet],
        ].map(([key, control]) => [`[data-zws-pref="${key}"]`, control]),
      );
      selectors.set('[data-zws-dirty="content"]', contentMarker);
      selectors.set('[data-zws-dirty="sync"]', syncMarker);
      selectors.set('[data-zws-dirty="export-notify"]', exportMarker);
      const doc = {
        getElementById: (id: string) => ids.get(id),
        querySelector: (selector: string) => selectors.get(selector),
        querySelectorAll: () => [contentMarker, syncMarker, exportMarker],
        defaultView: win,
      } as unknown as Document;
      bindReadingSettings(doc);
      expect(body.textContent).to.include("sample-extract");
      sections.value = "evidence-only";
      sections.fire("input");
      bindReadingSettings(doc);
      expect(sections.value).to.equal("evidence-only");
      expect(writes).to.deep.equal([]);
      expect(body.textContent).not.to.include("sample-extract");
      apply.fire("click");
      expect(writes).to.deep.equal([["pkoSectionDefault", "evidence-only"]]);
      reset.fire("click");
      expect(mode.value).to.equal("enhanced");
      expect(stored.get("pkoDraftMode")).to.equal("direct");
      threshold.value = "49";
      threshold.fire("input");
      expect(apply.disabled).to.equal(true);
      apply.fire("click");
      expect(writes).to.have.length(1);
      discard.fire("click");
      expect([mode.value, sections.value, threshold.value]).to.deep.equal([
        "direct",
        "evidence-only",
        "200",
      ]);
      expect(threshold.attributes.has("aria-invalid")).to.equal(false);
      expect(
        win.dispatchEvent(new Event("close", { cancelable: true })),
      ).to.equal(true);
      mode.value = "skeleton";
      mode.fire("input");
      expect(body.textContent)
        .to.include("sample-unprocessed")
        .and.not.include("sample-evidence");
      expect(
        win.dispatchEvent(new Event("close", { cancelable: true })),
      ).to.equal(false);
      expect([promptCount, closeCount, writes.length]).to.deep.equal([1, 1, 1]);
      expect(mode.value).to.equal("direct");
      choice = 0;
      mode.value = "skeleton";
      mode.fire("input");
      expect(
        command.dispatchEvent(new Event("command", { cancelable: true })),
      ).to.equal(false);
      expect([promptCount, closeCount]).to.deep.equal([2, 2]);
      expect(writes[1]).to.deep.equal(["pkoDraftMode", "skeleton"]);
      threshold.value = "49";
      threshold.fire("input");
      win.dispatchEvent(new Event("close", { cancelable: true }));
      expect([promptCount, closeCount, writes.length]).to.deep.equal([3, 2, 2]);
      choice = 1;
      win.dispatchEvent(new Event("close", { cancelable: true }));
      expect([promptCount, closeCount, writes.length]).to.deep.equal([4, 3, 2]);

      const visibleMarkers = () =>
        [contentMarker, syncMarker, exportMarker].map(
          (marker) => !marker.attributes.has("hidden"),
        );
      mode.value = "direct";
      mode.fire("input");
      expect(visibleMarkers()).to.deep.equal([true, false, false]);
      poll.value = "45";
      poll.fire("input");
      threshold.value = "49";
      threshold.fire("input");
      expect(visibleMarkers()).to.deep.equal([true, true, false]);
      resetLayout.fire("click");
      expect([threshold.value, poll.value]).to.deep.equal(["200", "45"]);
      expect(visibleMarkers()).to.deep.equal([true, true, false]);
      Object.assign(quiet, { checked: false });
      quiet.fire("command");
      expect(visibleMarkers()).to.deep.equal([true, true, true]);
      resetNotifications.fire("click");
      expect(visibleMarkers()).to.deep.equal([true, true, false]);
      discard.fire("click");
      expect(visibleMarkers()).to.deep.equal([false, false, false]);
      expect(writes).to.have.length(2);
    } finally {
      Object.assign(globals, previous);
    }
  });
});
