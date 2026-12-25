import { expect } from "chai";
import { readFileSync } from "node:fs";
import { CraftClient } from "../../src/modules/craftClient";
import { libraryFields } from "../../src/modules/craftLibrary";
import { bindCraftLibrarySettings } from "../../src/modules/ui/craftLibrarySettings";
import {
  bindReadingSettings,
  parseCraftLibraryPreference,
} from "../../src/modules/ui/readingSettings";
import { installTestGlobals } from "../testGlobals";

const WindowEvent = Event;

class Control extends EventTarget {
  value = "";
  checked = false;
  disabled = false;
  hidden = false;
  required = false;
  textContent = "";
  children: Control[] = [];
  attributes = new Map<string, string>();
  get options() {
    return this.children;
  }
  setAttribute(key: string, value: string) {
    this.attributes.set(key, value);
  }
  removeAttribute(key: string) {
    this.attributes.delete(key);
  }
  append(...children: Control[]) {
    this.children.push(...children);
  }
  replaceChildren() {
    this.children = [];
  }
  fire(type: string) {
    this.dispatchEvent(new WindowEvent(type));
  }
}

function fixture() {
  const names = [
    "craft-library",
    "library-enabled",
    "library-collection",
    "library-fields",
    "library-collections",
    "library-discover",
    "library-schema",
    "library-mapping",
    "library-status",
    "library-page",
    "library-name",
    "library-review-create",
    "library-confirm-create",
    "library-create-summary",
    "pref-apply",
    "pref-discard",
  ];
  const ids = new Map(names.map((id) => [`zws-${id}`, new Control()]));
  const get = (id: string) => ids.get(`zws-${id}`)!;
  const link = new Control();
  link.value = "https://example.invalid/api";
  const token = new Control();
  token.value = "test-token!";
  const prefs = new Map([
    ["craftLibraryEnabled", get("library-enabled")],
    ["craftLibraryCollectionId", get("library-collection")],
    ["craftLibraryFields", get("library-fields")],
  ]);
  get("library-fields").value = "{}";
  get("library-name").value = "My papers";
  get("library-page").value = "doc-1";
  const doc = {
    getElementById: (id: string) => ids.get(id),
    querySelector: (selector: string) => {
      if (selector.includes("-craftApiLink")) return link;
      if (selector.includes("-craftApiToken")) return token;
      return prefs.get(selector.match(/data-zws-pref="([^"]+)"/)?.[1] || "");
    },
    querySelectorAll: () => [],
    createElementNS: () => new Control(),
    defaultView: Object.assign(new EventTarget(), { Event: WindowEvent }),
  } as unknown as Document;
  return { get, doc, link, token };
}

const settle = async () => {
  for (let i = 0; i < 6; i++) await Promise.resolve();
};

describe("Craft library settings (local only)", function () {
  let globals: ReturnType<typeof installTestGlobals>;
  let addon: unknown;
  let globalEvent: typeof Event;
  let methods: Pick<
    CraftClient,
    "listCollections" | "getCollectionSchema" | "createCollection"
  >;
  beforeEach(function () {
    globals = installTestGlobals({
      prefs: {
        craftApiLink: "https://example.invalid/api",
        craftApiToken: "test-token!",
      },
    });
    addon = (globalThis as any).addon;
    globalEvent = globalThis.Event;
    (globalThis as any).Event = undefined;
    (globalThis as any).addon = { data: {} };
    methods = {
      listCollections: CraftClient.prototype.listCollections,
      getCollectionSchema: CraftClient.prototype.getCollectionSchema,
      createCollection: CraftClient.prototype.createCollection,
    };
    for (const key of Object.keys(methods) as Array<keyof typeof methods>)
      CraftClient.prototype[key] = (async () => {
        throw new Error("Unexpected API access in local test");
      }) as any;
  });
  afterEach(function () {
    globalThis.Event = globalEvent;
    Object.assign(CraftClient.prototype, methods);
    globals.restore();
    (globalThis as any).addon = addon;
  });

  it("allows trimmed IDs and only known string-valued JSON object keys", function () {
    expect(
      parseCraftLibraryPreference("craftLibraryCollectionId", " c-1 \n"),
    ).to.equal("c-1");
    expect(
      parseCraftLibraryPreference(
        "craftLibraryFields",
        '{ "identity": "id", "detailUrl": "url" }',
      ),
    ).to.equal('{"identity":"id","detailUrl":"url"}');
    for (const raw of [
      "null",
      "[]",
      "1",
      '"x"',
      "{",
      '{"unknown":"x"}',
      '{"identity":1}',
      '{"__proto__":"x"}',
    ])
      expect(
        parseCraftLibraryPreference("craftLibraryFields", raw),
        raw,
      ).to.equal(undefined);
  });

  it("stages three preferences, preserves Apply/Discard and paints mapping on reload", function () {
    const f = fixture();
    bindReadingSettings(f.doc);
    const cleanup = bindCraftLibrarySettings(f.doc);
    f.get("library-collection").value = " collection-1 ";
    f.get("library-collection").fire("input");
    f.get("library-fields").value = '{"identity":"id","detailUrl":"url"}';
    f.get("library-fields").fire("input");
    expect(globals.prefs.has("craftLibraryCollectionId")).to.equal(false);
    f.get("pref-apply").fire("click");
    expect(globals.prefs.get("craftLibraryCollectionId")).to.equal(
      "collection-1",
    );
    expect(globals.prefs.get("craftLibraryFields")).to.equal(
      '{"identity":"id","detailUrl":"url"}',
    );
    f.get("library-enabled").checked = true;
    f.get("library-enabled").fire("change");
    f.get("library-fields").value = '{"foreign":false}';
    f.get("library-fields").fire("input");
    expect(f.get("pref-apply").disabled).to.equal(true);
    f.get("pref-discard").fire("click");
    expect(f.get("library-enabled").checked).to.equal(false);
    const selects = f
      .get("library-mapping")
      .children.map((row) => row.children[1]);
    expect(selects[0].value).to.equal("id");
    expect(selects[7].value).to.equal("url");
    cleanup();
  });

  it("never probes on open, discovers read-only and disables unsupported properties", async function () {
    let lists = 0;
    let reads = 0;
    CraftClient.prototype.listCollections = async () => {
      lists++;
      return { collections: [{ id: "c-1", name: "Papers" }] };
    };
    CraftClient.prototype.getCollectionSchema = async () => {
      reads++;
      return {
        properties: [
          { key: "id", name: "Identity", type: "text" },
          { key: "count", name: "Count", type: "number" },
        ],
      };
    };
    const f = fixture();
    const cleanup = bindCraftLibrarySettings(f.doc);
    expect([lists, reads]).to.deep.equal([0, 0]);
    expect(f.get("library-schema").disabled).to.equal(true);
    f.get("library-discover").fire("click");
    await settle();
    expect(lists).to.equal(1);
    f.get("library-collections").value = "c-1";
    f.get("library-collections").fire("change");
    expect(reads).to.equal(0);
    f.get("library-schema").fire("click");
    await settle();
    const select = f.get("library-mapping").children[0].children[1];
    expect(select.disabled).to.equal(false);
    expect(
      select.children.find((option) => option.value === "count")?.disabled,
    ).to.equal(true);
    select.value = "id";
    select.fire("change");
    expect(JSON.parse(f.get("library-fields").value)).to.deep.equal({
      identity: "id",
    });
    expect(f.get("library-status").textContent).to.include(
      "pref-index-match-result",
    );
    cleanup();
  });

  it("cancels stale reads on target change and removes listeners on cleanup", async function () {
    let finish!: (value: unknown) => void;
    let reads = 0;
    CraftClient.prototype.getCollectionSchema = () => {
      reads++;
      return new Promise((resolve) => {
        finish = resolve;
      });
    };
    const f = fixture();
    const cleanup = bindCraftLibrarySettings(f.doc);
    f.get("library-collection").value = "first";
    f.get("library-collection").fire("input");
    f.get("library-schema").fire("click");
    f.get("library-collection").value = "second";
    f.get("library-collection").fire("input");
    finish({ properties: [{ key: "old", name: "Old", type: "text" }] });
    await settle();
    expect(f.get("library-mapping").children[0].children[1].disabled).to.equal(
      true,
    );
    cleanup();
    f.get("library-schema").fire("click");
    expect(reads).to.equal(1);
  });

  it("keeps the saved target and mapping after scope failures", async function () {
    const f = fixture();
    f.get("library-collection").value = "saved-id";
    f.get("library-fields").value = '{"identity":"kept"}';
    const cleanup = bindCraftLibrarySettings(f.doc);
    f.get("library-discover").fire("click");
    await settle();
    expect(f.get("library-collection").value).to.equal("saved-id");
    expect(f.get("library-fields").value).to.equal('{"identity":"kept"}');
    expect(f.get("library-discover").disabled).to.equal(false);
    cleanup();
  });

  it("keeps native preference binding off staged controls and installs unload cleanup", function () {
    const xhtml = readFileSync(
      new URL("../../addon/content/preferences.xhtml", import.meta.url),
      "utf8",
    );
    for (const key of [
      "craftLibraryEnabled",
      "craftLibraryCollectionId",
      "craftLibraryFields",
    ]) {
      const tag = xhtml.match(
        new RegExp(`<[^>]+data-zws-pref="${key}"[^>]*>`),
      )?.[0];
      expect(tag, key).to.be.a("string");
      expect(tag).not.to.match(/\bpreference=/);
    }
    expect(xhtml).to.include('data-l10n-id="pref-flow-index-help"');
    expect(xhtml).to.include('data-l10n-id="pref-flow-index-save"');
    const script = readFileSync(
      new URL("../../src/modules/preferenceScript.ts", import.meta.url),
      "utf8",
    );
    expect(script).to.include('addEventListener("unload", cleanupCraftLibrary');
  });
});
