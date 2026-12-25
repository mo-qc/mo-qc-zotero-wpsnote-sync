import { expect } from "chai";
import { pollOnce, resolvePollTargets } from "../src/modules/changePoller";
import {
  getAllMappings,
  recordSyncResult,
  removeMappedNote,
} from "../src/modules/syncMapping";
import { installTestGlobals, type TestGlobals } from "./testGlobals";

describe("changePoller read-only detection", function () {
  let globals: TestGlobals;

  afterEach(function () {
    globals?.restore();
  });

  it("preserves each remote target for dual-end and cross-library changes", async function () {
    globals = installTestGlobals({
      zotero: {
        Items: {
          getByLibraryAndKey: (libraryID: number, key: string) => ({
            id: libraryID + 10,
            key,
            getField: () => "Fixture",
          }),
        },
      },
    });
    const result = await resolvePollTargets([
      { key: "1:SAMEKEY1", target: "wps", wpsTime: "2" },
      { key: "1:SAMEKEY1", target: "craft", wpsTime: "3" },
      { key: "2:SAMEKEY1", target: "wps", wpsTime: "4" },
    ]);
    expect(result.wpsItems.map((item) => item.id)).to.deep.equal([11, 12]);
    expect(result.craftItems.map((item) => item.id)).to.deep.equal([11]);
  });

  it("excludes unavailable items from the changes represented by the reminder", async function () {
    globals = installTestGlobals({
      zotero: {
        Items: {
          getByLibraryAndKey: (_libraryID: number, key: string) =>
            key === "VISIBLE1"
              ? { id: 51, getField: () => "Visible" }
              : undefined,
        },
      },
    });
    const visible = { key: "1:VISIBLE1", target: "wps" as const, wpsTime: "2" };
    const result = await resolvePollTargets([
      visible,
      { key: "1:MISSING1", target: "craft", wpsTime: "3" },
    ]);
    expect(result.resolved).to.deep.equal([visible]);
  });

  it("rechecks quiet mode after item resolution and retries the reminder later", async function () {
    const doc = { fullscreenElement: null as object | null };
    const item = { id: 41, getField: () => "Fixture" };
    let lookups = 0;
    let opened = 0;
    let reachedReminder!: () => void;
    let finishLookup!: (value: typeof item) => void;
    const reminderStarted = new Promise<void>((resolve) => {
      reachedReminder = resolve;
    });
    const reminderLookup = new Promise<typeof item>((resolve) => {
      finishLookup = resolve;
    });
    globals = installTestGlobals({
      prefs: {
        quietMode: true,
        craftApiLink: "https://poll-race.invalid/api/v1",
        craftApiToken: "fixture-token",
      },
      zotero: {
        getMainWindow: () => ({ document: doc }),
        Utilities: { htmlSpecialChars: (value: string) => value },
        Items: {
          getByLibraryAndKey: () => {
            if (++lookups !== 2) return item;
            reachedReminder();
            return reminderLookup;
          },
        },
      },
    });
    recordSyncResult("1:RACEKEY1", {
      success: true,
      craftDocId: "race-doc",
      craftNoteModified: "2026-01-01T00:00:00Z",
    });
    const originalAddon = Object.getOwnPropertyDescriptor(globalThis, "addon");
    Object.assign(globalThis, { addon: { data: {} } });
    class Dialog {
      dialogData = { unloadLock: { promise: Promise.resolve() } };
      addCell() {
        return this;
      }
      addButton() {
        return this;
      }
      setDialogData(data: object) {
        Object.assign(data, this.dialogData);
        return this;
      }
      open() {
        opened++;
      }
    }
    Object.assign(ztoolkit, { Dialog });
    const originalFetch = globalThis.fetch;
    globalThis.fetch = async () =>
      Response.json({
        items: [{ id: "race-doc", lastModifiedAt: "2026-01-02T00:00:00Z" }],
      });
    try {
      const firstPoll = pollOnce();
      await Promise.race([reminderStarted, firstPoll]);
      expect(lookups).to.equal(2);
      doc.fullscreenElement = {};
      finishLookup(item);
      expect(await firstPoll).to.deep.equal(["1:RACEKEY1"]);
      expect(opened).to.equal(0);
      doc.fullscreenElement = null;
      expect(await pollOnce()).to.deep.equal(["1:RACEKEY1"]);
      expect(opened).to.equal(1);
      expect(await pollOnce()).to.deep.equal([]);
      expect(opened).to.equal(1);
    } finally {
      finishLookup(item);
      globalThis.fetch = originalFetch;
      removeMappedNote("1:RACEKEY1");
      if (originalAddon)
        Object.defineProperty(globalThis, "addon", originalAddon);
      else Reflect.deleteProperty(globalThis, "addon");
    }
  });

  it("keeps orphan mappings untouched in both external and scheduled polls", async function () {
    const originalFetch = globalThis.fetch;
    globalThis.fetch = async () => new Response(null, { status: 403 });
    globals = installTestGlobals({
      prefs: {
        mcpInterfaceType: "cloud",
        wpsMcpEndpoint: "http://127.0.0.1:0/mcp",
        // 非 Base64 字符，走明文回退，避开混淆解码
        wpsMcpApiKey: "test-key",
      },
      zotero: {
        // A missing item must not trigger cleanup during polling.
        Items: { getByLibraryAndKey: () => undefined },
        HTTP: {
          request: async () => {
            throw new Error("offline in test");
          },
        },
      },
    });

    recordSyncResult("1:GONEKEY1", {
      success: true,
      noteId: "note-1",
      noteModified: "1700000000000",
    });
    try {
      await pollOnce({ interactive: false });
      expect(Object.keys(getAllMappings())).to.include("1:GONEKEY1");

      await pollOnce();
      expect(Object.keys(getAllMappings())).to.include("1:GONEKEY1");
    } finally {
      globalThis.fetch = originalFetch;
      removeMappedNote("1:GONEKEY1");
    }
  });
});
