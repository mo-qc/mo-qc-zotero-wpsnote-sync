import { expect } from "chai";
import {
  getCraftConfigurationRevision,
  setPref,
  startCraftConfigurationTracking,
  stopCraftConfigurationTracking,
} from "../src/utils/prefs";
import { installTestGlobals, type TestGlobals } from "./testGlobals";

describe("Craft committed configuration revision", function () {
  let globals: TestGlobals;
  const observers = new Map<symbol, { name: string; handler: () => void }>();

  beforeEach(function () {
    globals = installTestGlobals({ prefs: { craftLibraryEnabled: true } });
    observers.clear();
    globals.zotero.Prefs.registerObserver = (
      name: string,
      handler: () => void,
    ) => {
      const id = Symbol();
      observers.set(id, { name, handler });
      return id;
    };
    globals.zotero.Prefs.unregisterObserver = (id: symbol) =>
      observers.delete(id);
    const originalSet = globals.zotero.Prefs.set;
    globals.zotero.Prefs.set = (name: string, value: unknown) => {
      const previous = globals.zotero.Prefs.get(name);
      originalSet(name, value);
      if (previous !== value)
        for (const observer of observers.values())
          if (observer.name === name) observer.handler();
      return true;
    };
  });

  afterEach(function () {
    stopCraftConfigurationTracking();
    globals.restore();
  });

  it("invalidates a reviewed configuration even when toggled back through native prefs", function () {
    startCraftConfigurationTracking();
    const before = getCraftConfigurationRevision();
    globals.zotero.Prefs.set(
      "extensions.zotero.zoterowpsnotesync.craftLibraryEnabled",
      false,
    );
    globals.zotero.Prefs.set(
      "extensions.zotero.zoterowpsnotesync.craftLibraryEnabled",
      true,
    );
    expect(getCraftConfigurationRevision()).to.equal(before + 2);
  });

  it("does not revoke for unchanged values or capability-cache writes", function () {
    startCraftConfigurationTracking();
    const before = getCraftConfigurationRevision();
    setPref("craftLibraryEnabled", true);
    setPref("craftCapability", "probe result");
    expect(getCraftConfigurationRevision()).to.equal(before);
    setPref("craftLibraryCollectionId", "new-target");
    expect(getCraftConfigurationRevision()).to.equal(before + 1);
  });

  it("tracks wrapper changes without observers and unregisters on shutdown", function () {
    const before = getCraftConfigurationRevision();
    setPref("craftLibraryEnabled", false);
    expect(getCraftConfigurationRevision()).to.equal(before + 1);
    startCraftConfigurationTracking();
    expect(observers.size).to.be.greaterThan(0);
    startCraftConfigurationTracking();
    expect(observers.size).to.equal(10);
    stopCraftConfigurationTracking();
    expect(observers.size).to.equal(0);
  });
});
