import { expect } from "chai";
import {
  getMenuZoteroPane,
  menuRegistrations,
  registerMenus,
  unregisterMenus,
} from "../../src/modules/ui/menu";
import { pkoStore } from "../../src/modules/pko/store";

function reviewState(n: number, history = false) {
  return {
    candidates: Array.from({ length: n }, () => ({ decision: "pending" })),
    versions: history ? [{ reason: "finalized" }] : [],
  } as NonNullable<Awaited<ReturnType<typeof pkoStore.readOnly>>>;
}

class FakeElement {
  readonly attributes = new Map<string, string>();
  readonly children: FakeElement[] = [];
  readonly listeners = new Map<string, Array<(event: Event) => void>>();
  connected = true;
  get isConnected() {
    return this.connected;
  }

  constructor(
    readonly tag: string,
    id: string,
  ) {
    this.id = id;
  }

  id: string;

  setAttribute(name: string, value: string) {
    if (name === "id") this.id = String(value);
    this.attributes.set(name, String(value));
  }
  getAttribute(name: string) {
    return this.attributes.get(name) ?? null;
  }
  hasAttribute(name: string) {
    return this.attributes.has(name);
  }
  removeAttribute(name: string) {
    this.attributes.delete(name);
  }
  toggleAttribute(name: string, force?: boolean) {
    const enabled = force ?? !this.hasAttribute(name);
    if (enabled) this.setAttribute(name, "");
    else this.removeAttribute(name);
    return enabled;
  }
  appendChild(child: FakeElement) {
    child.parent = this;
    this.children.push(child);
    return child;
  }
  remove() {
    this.connected = false;
    this.parent?.children.splice(this.parent.children.indexOf(this), 1);
  }
  parent: FakeElement | null = null;
  addEventListener(type: string, listener: (event: Event) => void) {
    this.listeners.set(type, [...(this.listeners.get(type) || []), listener]);
  }
  removeEventListener(type: string, listener: (event: Event) => void) {
    this.listeners.set(
      type,
      (this.listeners.get(type) || []).filter((entry) => entry !== listener),
    );
  }
  dispatch(type: string) {
    const event = { type, target: this } as unknown as Event;
    for (const listener of this.listeners.get(type) || []) listener(event);
  }
}

class FakeDocument {
  readonly roots = new Map<string, FakeElement>();

  constructor(ids: string[]) {
    for (const id of ids) this.roots.set(id, new FakeElement("menupopup", id));
  }
  createXULElement(tag: string) {
    return new FakeElement(tag, "") as unknown as Element;
  }
  getElementById(id: string): FakeElement | null {
    if (this.roots.has(id)) return this.roots.get(id)!;
    const visit = (node: FakeElement): FakeElement | null => {
      for (const child of node.children) {
        if (child.id === id) return child;
        const found = visit(child);
        if (found) return found;
      }
      return null;
    };
    for (const root of this.roots.values()) {
      const found = visit(root);
      if (found) return found;
    }
    return null;
  }
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

async function settle() {
  for (let i = 0; i < 8; i++) await new Promise((done) => setImmediate(done));
}

describe("menu lifecycle", function () {
  const g = globalThis as any;
  let win: Window;
  let selected: Zotero.Item[];
  let original: Record<string, unknown>;
  let originalCount: typeof pkoStore.readOnly;

  beforeEach(function () {
    original = {
      addon: g.addon,
      ztoolkit: g.ztoolkit,
      Zotero: g.Zotero,
    };
    originalCount = pkoStore.readOnly;
    selected = [];
    const document = new FakeDocument([
      "zotero-itemmenu",
      "zotero-collectionmenu",
      "menu_ToolsPopup",
    ]);
    win = { document } as unknown as Window;
    g.addon = {
      data: {
        alive: true,
        config: { addonRef: "zoterowpsnotesync" },
        ui: {},
        locale: {
          current: {
            formatMessagesSync: (
              messages: Array<{ id: string; args?: unknown }>,
            ) =>
              messages.map(({ id, args }) => ({
                value: `${id}:${JSON.stringify(args || {})}`,
                attributes: null,
              })),
          },
        },
      },
    };
    g.ztoolkit = { log: () => undefined };
    g.Zotero = {
      Prefs: {
        get: (key: string) =>
          key.endsWith("syncTargetWps")
            ? true
            : key.endsWith("syncTargetCraft")
              ? false
              : undefined,
        set: () => true,
      },
      Libraries: { userLibraryID: 1 },
      Groups: { getGroupIDFromLibraryID: () => 2 },
      getMainWindows: () => [win],
      getActiveZoteroPane: () => ({ getSelectedItems: () => selected }),
    };
  });

  afterEach(function () {
    unregisterMenus();
    pkoStore.readOnly = originalCount;
    g.addon = original.addon;
    g.ztoolkit = original.ztoolkit;
    g.Zotero = original.Zotero;
  });

  it("keeps five primary entries and moves legacy actions into More", function () {
    registerMenus(win);
    const document = win.document as unknown as FakeDocument;
    const popup = document.getElementById("zotero-wpsnote-sync-submenu-popup")!;
    expect(popup.children.map((child) => child.id)).to.deep.equal([
      "zws-generate-note",
      "zws-preview-note",
      "zws-preview-annotations",
      "zws-review-candidates",
      "zotero-wpsnote-sync-menuitem",
      "zotero-wpsnote-sync-force-menuitem",
      "zotero-wpsnote-sync-analysis-menuitem",
      "zotero-wpsnote-sync-menu-sep-pull",
      "zotero-wpsnote-sync-pull-menuitem",
      "zws-export-copy",
    ]);
    const contains = (node: FakeElement, id: string): boolean =>
      node.id === id || node.children.some((child) => contains(child, id));
    const quick = document.getElementById(
      "zotero-wpsnote-sync-analysis-menuitem",
    )!;
    expect(quick.parent?.id).to.equal(popup.id);
    expect(quick.tag).to.equal("menuitem");
    expect(
      popup.children
        .filter((child) => child.tag === "menu")
        .map((child) => child.id),
    ).to.deep.equal(["zws-export-copy"]);
    const exportPopup = document.getElementById("zws-export-copy-popup")!;
    expect(exportPopup.children.map((child) => child.id)).to.deep.equal([
      "zotero-wpsnote-sync-export-markdown-menuitem",
      "zws-export-docx",
      "zws-export-mm",
      "zws-export-tex",
    ]);
    const workflowIds = [
      "zotero-wpsnote-sync-menuitem",
      "zotero-wpsnote-sync-force-menuitem",
      "zotero-wpsnote-sync-analysis-menuitem",
      "zotero-wpsnote-sync-pull-menuitem",
      "zotero-wpsnote-sync-export-markdown-menuitem",
    ];
    for (const id of workflowIds) {
      expect(contains(popup, id), id).to.equal(true);
    }
    for (const id of [
      "zws-open-in",
      "zws-more",
      "zws-craft-target-menuitem",
      "zws-capability-report",
    ]) {
      expect(contains(popup, id), id).to.equal(false);
    }
    expect(
      document.getElementById(
        "zotero-wpsnote-sync-analysis-workbench-menuitem",
      ),
    ).to.equal(null);
    const itemMenu = document.getElementById("zotero-itemmenu")!;
    const tools = document.getElementById("menu_ToolsPopup")!;
    expect(contains(itemMenu, "zotero-wpsnote-sync-archive-menuitem")).to.equal(
      false,
    );
    expect(contains(tools, "zotero-wpsnote-sync-history-menuitem")).to.equal(
      true,
    );
  });

  it("resolves the pane from the menu's own window", function () {
    const pane = { getSelectedItems: () => [] } as ReturnType<
      typeof Zotero.getActiveZoteroPane
    >;
    (win as any).ZoteroPane = pane;
    expect(getMenuZoteroPane(win)).to.equal(pane);
    expect(getMenuZoteroPane({} as Window)).to.equal(undefined);
  });

  it("shows the candidate badge only for a positive pending count", async function () {
    selected = [
      {
        id: 7,
        key: "ITEMKEY1",
        libraryID: 1,
        isRegularItem: () => true,
      } as Zotero.Item,
    ];
    registerMenus(win);
    const document = win.document as unknown as FakeDocument;
    const popup = document.getElementById("zotero-wpsnote-sync-submenu-popup")!;
    const candidates = document.getElementById("zws-review-candidates")!;
    pkoStore.readOnly = async () => reviewState(3);
    popup.dispatch("popupshowing");
    await settle();
    expect(candidates.hasAttribute("hidden")).to.equal(false);
    expect(candidates.getAttribute("label")).to.include('"n":3');
    pkoStore.readOnly = async () => reviewState(0);
    popup.dispatch("popupshowing");
    await settle();
    expect(candidates.hasAttribute("hidden")).to.equal(true);
    pkoStore.readOnly = async () => reviewState(0, true);
    popup.dispatch("popupshowing");
    await settle();
    expect(candidates.hasAttribute("hidden")).to.equal(false);
    expect(candidates.getAttribute("label")).to.include(
      "candidate-history-title",
    );
  });

  it("ignores a candidate result from an earlier menu opening", async function () {
    selected = [
      {
        id: 7,
        key: "ITEMKEY1",
        libraryID: 1,
        isRegularItem: () => true,
      } as Zotero.Item,
    ];
    const first = deferred<number>();
    const second = deferred<number>();
    const counts = [first.promise, second.promise];
    pkoStore.readOnly = async () => reviewState(await counts.shift()!);
    registerMenus(win);
    const document = win.document as unknown as FakeDocument;
    const popup = document.getElementById("zotero-wpsnote-sync-submenu-popup")!;
    const candidates = document.getElementById("zws-review-candidates")!;
    popup.dispatch("popupshowing");
    popup.dispatch("popuphiding");
    popup.dispatch("popupshowing");
    second.resolve(0);
    await settle();
    first.resolve(3);
    await settle();
    expect(candidates.hasAttribute("hidden")).to.equal(true);
  });

  it("disables preview entries and skips candidate reads without one item", async function () {
    let reads = 0;
    pkoStore.readOnly = async () => {
      reads++;
      return reviewState(1);
    };
    registerMenus(win);
    const document = win.document as unknown as FakeDocument;
    const popup = document.getElementById("zotero-wpsnote-sync-submenu-popup")!;
    popup.dispatch("popupshowing");
    await settle();
    expect(
      document.getElementById("zws-generate-note")!.hasAttribute("disabled"),
    ).to.equal(true);
    expect(
      document.getElementById("zws-preview-note")!.hasAttribute("disabled"),
    ).to.equal(true);
    expect(reads).to.equal(0);
  });

  it("unregisters every menu node and leaves no stale registration", function () {
    registerMenus(win);
    expect(menuRegistrations.length).to.be.greaterThan(0);
    const registered = [...menuRegistrations];
    unregisterMenus(win);
    expect(menuRegistrations).to.deep.equal([]);
    const document = win.document as unknown as FakeDocument;
    for (const registration of registered) {
      expect(
        document.getElementById(registration.id),
        registration.id,
      ).to.equal(null);
    }
  });
});
