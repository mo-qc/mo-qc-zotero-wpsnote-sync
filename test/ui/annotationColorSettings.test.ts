import { expect } from "chai";
import { bindAnnotationColorSettings } from "../../src/modules/ui/annotationColorSettings";

class Node extends EventTarget {
  children: Node[] = [];
  textContent = "";
  value = "";
  dataset: Record<string, string> = {};
  attributes = new Map<string, string>();
  constructor(readonly tag: string) {
    super();
  }
  append(...nodes: Node[]) {
    this.children.push(...nodes);
  }
  replaceChildren() {
    this.children = [];
  }
  setAttribute(key: string, value: string) {
    this.attributes.set(key, value);
  }
  all(tag: string): Node[] {
    return [
      ...(this.tag === tag ? [this] : []),
      ...this.children.flatMap((node) => node.all(tag)),
    ];
  }
}

function setup(
  raw: string,
  run: (context: {
    mount: Node;
    status: Node;
    stored: () => string;
    writes: string[];
    refreshes: () => number;
    bind: () => void;
  }) => void,
) {
  const globals = globalThis as any;
  const previous = { Zotero: globals.Zotero, addon: globals.addon };
  let stored = raw;
  let refreshes = 0;
  const writes: string[] = [];
  globals.Zotero = {
    Prefs: {
      get: () => stored,
      set: (_key: string, value: string) => {
        stored = value;
        writes.push(value);
      },
    },
  };
  globals.addon = { data: {} };
  const mount = new Node("div");
  const status = new Node("p");
  const doc = {
    getElementById: (id: string) =>
      id === "zws-color-groups" ? mount : status,
    createElementNS: (_namespace: string, tag: string) => new Node(tag),
  } as unknown as Document;
  const bind = () => bindAnnotationColorSettings(doc, () => refreshes++);
  try {
    bind();
    run({
      mount,
      status,
      writes,
      stored: () => stored,
      refreshes: () => refreshes,
      bind,
    });
  } finally {
    Object.assign(globals, previous);
  }
}

describe("annotation color group settings", function () {
  it("edits names immediately while preserving custom colors and unknown entries", function () {
    setup(
      '{" #FF6666 ":"Check","#123456":"Custom","extension":{"keep":true}}',
      ({ mount, stored, writes, refreshes, bind }) => {
        expect(writes).to.deep.equal([]);
        const inputs = mount.all("input");
        expect(inputs).to.have.length(9);
        expect(
          inputs.find((input) => input.dataset.color === "#123456")?.value,
        ).to.equal("Custom");
        const red = inputs.find((input) => input.dataset.color === "#ff6666")!;
        expect(red.value).to.equal("Check");
        red.value = "  核心结论  ";
        red.dispatchEvent(new Event("input"));
        expect(JSON.parse(stored())).to.deep.equal({
          "#123456": "Custom",
          extension: { keep: true },
          "#ff6666": "核心结论",
        });
        expect(refreshes()).to.equal(1);
        bind();
        expect(mount.all("input")).to.have.length(9);
        red.value = "";
        red.dispatchEvent(new Event("input"));
        expect(JSON.parse(stored())).not.to.have.property("#ff6666");
        mount.all("button")[0].dispatchEvent(new Event("click"));
        expect(stored()).to.equal("");
        expect(mount.all("input")).to.have.length(8);
      },
    );
  });

  for (const invalid of ["{broken", "[]", "null", "42"]) {
    it(`does not overwrite invalid saved data (${invalid}) without explicit reset`, function () {
      setup(invalid, ({ mount, status, stored, writes }) => {
        expect(mount.all("input")).to.have.length(0);
        expect(status.textContent).to.include("color-map-invalid");
        expect(writes).to.deep.equal([]);
        expect(stored()).to.equal(invalid);
        mount.all("button")[0].dispatchEvent(new Event("click"));
        expect(stored()).to.equal("");
        expect(mount.all("input")).to.have.length(8);
      });
    });
  }
});
