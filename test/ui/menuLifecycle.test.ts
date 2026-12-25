import { expect } from "chai";
import {
  getMenuZoteroPane,
  menuRegistrations,
  registerMenus,
  unregisterMenus,
} from "../../src/modules/ui/menu";
import { pkoStore } from "../../src/modules/pko/store";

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
      Services: g.Services,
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
    g.Services = original.Services;
  });

  it("exposes sync, pull, export and the read-only legacy entry", function () {
    registerMenus(win);
    const document = win.document as unknown as FakeDocument;
    const popup = document.getElementById("zotero-wpsnote-sync-submenu-popup")!;
    expect(popup.children.map((child) => child.id)).to.deep.equal([
      "zotero-wpsnote-sync-menuitem",
      "zotero-wpsnote-sync-pull-menuitem",
      "zws-export-copy",
      "zws-sync-tools-divider",
      "zws-item-history",
      "zws-sync-tools",
    ]);
    const contains = (node: FakeElement, id: string): boolean =>
      node.id === id || node.children.some((child) => contains(child, id));
    expect(
      document.getElementById("zotero-wpsnote-sync-analysis-menuitem"),
    ).to.equal(null);
    expect(
      popup.children
        .filter((child) => child.tag === "menu")
        .map((child) => child.id),
    ).to.deep.equal(["zws-export-copy", "zws-sync-tools"]);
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

  it("confirms the collection count even when a single article is selected", function () {
    selected = [
      { key: "SELECTED", isRegularItem: () => true },
    ] as Zotero.Item[];
    const collectionItems = [
      { key: "FIRST", isRegularItem: () => true },
      { key: "SECOND", isRegularItem: () => true },
    ];
    (win as any).ZoteroPane = {
      window: win,
      getSelectedItems: () => selected,
      getSelectedCollection: () => ({ getChildItems: () => collectionItems }),
    };
    const previousGet = g.Zotero.Prefs.get;
    g.Zotero.Prefs.get = (key: string) =>
      key.endsWith("wpsMcpApiKey") ? "test-key" : previousGet(key);
    const prompts: string[] = [];
    g.Services = {
      prompt: {
        confirm: (_win: unknown, _title: string, message: string) => {
          prompts.push(message);
          return false;
        },
      },
    };
    registerMenus(win);
    const document = win.document as unknown as FakeDocument;
    document
      .getElementById("zotero-wpsnote-sync-collection-menuitem")!
      .dispatch("command");
    expect(prompts).to.have.length(1);
    expect(prompts[0])
      .to.include("menu-sync-collection-confirm")
      .and.include('"n":2');
  });

  it("resolves the pane from the menu's own window", function () {
    const pane = { getSelectedItems: () => [] } as ReturnType<
      typeof Zotero.getActiveZoteroPane
    >;
    (win as any).ZoteroPane = pane;
    expect(getMenuZoteroPane(win)).to.equal(pane);
    expect(getMenuZoteroPane({} as Window)).to.equal(undefined);
  });

  it("does not read or change legacy drafts when opening the ordinary sync menu", function () {
    let reads = 0;
    pkoStore.readOnly = async () => {
      reads++;
      return undefined;
    };
    registerMenus(win);
    const document = win.document as unknown as FakeDocument;
    document
      .getElementById("zotero-wpsnote-sync-submenu-popup")!
      .dispatch("popupshowing");
    expect(document.getElementById("zws-review-candidates")).to.equal(null);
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
