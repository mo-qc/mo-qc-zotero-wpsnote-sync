import { expect } from "chai";
import { registerMenus, unregisterMenus } from "../../src/modules/ui/menu";
import { pkoStore } from "../../src/modules/pko/store";

type LibraryContext = _ZoteroTypes.MenuManager.LibraryMenuContext & {
  collectionTreeRows?: unknown[];
};
type MenuData = _ZoteroTypes.MenuManager.MenuData<LibraryContext>;

describe("Zotero menu lifecycle", function () {
  const g = globalThis as any;
  const menus = new Map<string, { menuID: string; menus: MenuData[] }>();
  const win = {} as Window;
  let original: Record<string, unknown>;
  let originalReadOnly: typeof pkoStore.readOnly;

  function show(menu: MenuData, context: Partial<LibraryContext> = {}) {
    const element = {
      id: "",
      setAttribute() {},
      ownerDocument: { defaultView: win },
    };
    const rendered = {
      menuElem: element,
      setEnabled() {},
      setVisible() {},
      ...context,
    } as unknown as LibraryContext;
    menu.onShowing?.({} as Event, rendered);
    return rendered;
  }

  beforeEach(function () {
    original = { addon: g.addon, Zotero: g.Zotero, Services: g.Services };
    originalReadOnly = pkoStore.readOnly;
    g.addon = {
      data: {
        config: { addonID: "test@example.org", addonRef: "zoterowpsnotesync" },
        locale: {
          current: {
            formatMessagesSync: (messages: object[]) =>
              messages.map((message) => ({ value: JSON.stringify(message) })),
          },
        },
      },
    };
    g.Zotero = {
      Prefs: {
        set: () => true,
        get: (key: string) =>
          key.endsWith("syncTargetWps")
            ? true
            : key.endsWith("wpsMcpApiKey")
              ? "test-key"
              : undefined,
      },
      Libraries: { userLibraryID: 1 },
      getActiveZoteroPane() {
        throw new Error("menu must use its own selection");
      },
      MenuManager: {
        registerMenu(options: {
          target: string;
          menuID: string;
          menus: MenuData[];
        }) {
          expect(menus.has(options.target)).to.equal(false);
          menus.set(options.target, options);
          return options.menuID;
        },
        unregisterMenu(id: string) {
          const target = [...menus].find(
            ([, options]) => options.menuID === id,
          )?.[0];
          return Boolean(target && menus.delete(target));
        },
      },
    };
  });

  afterEach(function () {
    unregisterMenus();
    pkoStore.readOnly = originalReadOnly;
    Object.assign(g, original);
  });

  it("registers the native item, collection and tools menus once and unregisters all of them", function () {
    registerMenus();
    registerMenus();
    expect([...menus.keys()]).to.deep.equal([
      "main/library/item",
      "main/library/collection",
      "main/menubar/tools",
    ]);
    const ids = (entries: MenuData[]): string[] =>
      entries.flatMap((entry) => [
        show(entry).menuElem.id,
        ...ids(entry.menus ?? []),
      ]);
    const itemIds = ids(menus.get("main/library/item")!.menus);
    expect(itemIds).to.include.members([
      "zotero-wpsnote-sync-menuitem",
      "zotero-wpsnote-sync-force-menuitem",
      "zotero-wpsnote-sync-pull-menuitem",
      "zws-export-copy",
      "zws-export-docx",
      "zws-export-mm",
      "zws-export-tex",
      "zws-read-legacy-draft",
    ]);
    expect(itemIds).not.to.include("zotero-wpsnote-sync-analysis-menuitem");
    expect(ids(menus.get("main/menubar/tools")!.menus)).to.include(
      "zotero-wpsnote-sync-history-menuitem",
    );
    unregisterMenus();
    expect(menus.size).to.equal(0);
  });

  it("confirms the collection from the menu context with the originating window", function () {
    const collectionTreeRows = [
      {
        isCollection: () => true,
        ref: {
          getChildItems: () => [
            { isRegularItem: () => true },
            { isRegularItem: () => true },
          ],
        },
      },
    ];
    const prompts: unknown[][] = [];
    g.Services = {
      prompt: {
        confirm: (...args: unknown[]) => {
          prompts.push(args);
          return false;
        },
      },
    };
    registerMenus();
    const submenu = menus.get("main/library/collection")!.menus[0];
    const command = submenu.menus![0];
    const context = show(command, { collectionTreeRows });
    command.onCommand?.({} as Event, context);
    expect(prompts).to.have.length(1);
    expect(prompts[0][0]).to.equal(win);
    expect(prompts[0][2])
      .to.include("menu-sync-collection-confirm")
      .and.include('"n":2');
    command.onCommand?.({} as Event, {
      ...context,
      collectionTreeRows: [...collectionTreeRows, ...collectionTreeRows],
    });
    expect(prompts).to.have.length(1);
  });

  it("reads a legacy draft only after its command, using the originating tab's item", async function () {
    const keys: string[] = [];
    pkoStore.readOnly = async (key) => {
      keys.push(key);
      return undefined;
    };
    registerMenus();
    const root = menus.get("main/library/item")!.menus[0];
    const more = root.menus!.find(
      (menu) => show(menu).menuElem.id === "zws-sync-tools",
    )!;
    const draft = more.menus!.find(
      (menu) => show(menu).menuElem.id === "zws-read-legacy-draft",
    )!;
    const item = {
      libraryID: 1,
      key: "TABITEM1",
      isRegularItem: () => true,
    } as Zotero.Item;
    const context = show(draft, { items: [item] });
    expect(keys).to.deep.equal([]);
    draft.onCommand?.({} as Event, context);
    expect(keys).to.deep.equal(["1:TABITEM1"]);
  });
});
