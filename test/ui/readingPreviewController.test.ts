import { expect } from "chai";
import {
  createReadingPreviewController,
  type ReadingPreviewDependencies,
} from "../../src/modules/ui/readingPreviewController";
import type { ComposeTree } from "../../src/types/pko";

const item = {
  id: 7,
  key: "ITEMKEY1",
  libraryID: 1,
  deleted: false,
  getField: () => "Paper",
} as unknown as Zotero.Item;

function tree(digest: string): ComposeTree {
  return {
    pkoId: "1:ITEMKEY1",
    payloadDigest: digest,
    slots: [
      {
        slotId: "slot",
        blockIds: ["block-1"],
        digest: "slot-digest",
        heading: "摘要",
        rendered: "content",
      },
    ],
  } as unknown as ComposeTree;
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

async function settle() {
  for (let i = 0; i < 12; i++) await new Promise((done) => setImmediate(done));
}

function harness(overrides: Partial<ReadingPreviewDependencies> = {}) {
  const calls = {
    prepare: 0,
    assert: 0,
    approve: 0,
    write: 0,
    consume: 0,
    focus: 0,
    open: 0,
  };
  let active: any;
  const closed = deferred<string | undefined>();
  const dependencies: ReadingPreviewDependencies = {
    isAlive: () => true,
    getActive: () => active,
    setActive: (state) => {
      active = state;
    },
    focus: () => calls.focus++,
    closeWindow: () => undefined,
    createController: () => new AbortController(),
    prepare: async () => tree("same"),
    savePreview: async (input) => ({
      id: "pv_test",
      commitDigest: "commit-digest",
      compose: input.compose,
      markdown: input.markdown,
      quotes: input.quotes,
    }),
    snapshot: async () => "snapshot",
    render: async (_item, markdown) => markdown,
    openDialog: async () => {
      calls.open++;
      return { window: {} as Window, closed: closed.promise };
    },
    assertCommit: async () => {
      calls.assert++;
      return { markdown: "## 摘要\n\ncontent", quotes: [] };
    },
    approve: () => {
      calls.approve++;
      return { approved: true };
    },
    write: async () => {
      calls.write++;
      return { noteKey: "NOTEKEY1", created: true };
    },
    consume: () => calls.consume++,
    promptName: () => "local note",
    bodyKind: "PKO",
    ...overrides,
  };
  const prepare = dependencies.prepare;
  dependencies.prepare = (...args) => {
    calls.prepare++;
    return prepare(...args);
  };
  return {
    calls,
    closed,
    dependencies,
    get active() {
      return active;
    },
  };
}

describe("reading preview controller", function () {
  it("renders only the evidence slot without issuing a save credential", async function () {
    const full = tree("same");
    full.slots.push({
      ...full.slots[0],
      slotId: "evidence-ledger",
      heading: "Evidence",
      rendered: "Finding",
    });
    const h = harness({
      prepare: async () => full,
      sectionDefault: () => "evidence-only",
      savePreview: async () => {
        throw new Error("unexpected credential");
      },
      snapshot: async () => {
        throw new Error("unexpected snapshot");
      },
    });
    let shown: string | undefined;
    h.dependencies.openDialog = async (input) => {
      shown = input.rendered;
      expect(input.allowSave).to.equal(false);
      expect(input.approval).to.equal(undefined);
      return { window: {} as Window, closed: Promise.resolve("save") };
    };
    await createReadingPreviewController(h.dependencies).open(item, false);
    expect(shown).to.equal("## Evidence\n\nFinding");
    expect(h.calls).to.include({ assert: 0, approve: 0, write: 0, consume: 0 });
    expect(full.slots).to.have.length(2);
  });

  it("keeps annotation-first preview read-only even when saving is requested", async function () {
    const full = { ...tree("annotations"), unprocessed: true };
    full.slots = [
      {
        ...full.slots[0],
        slotId: "user-annotations",
        heading: "Annotations",
        rendered: "Quoted",
      },
      {
        ...full.slots[0],
        slotId: "evidence-ledger",
        heading: "Evidence",
        rendered: "Unprocessed",
      },
    ];
    const h = harness({
      prepare: async (target, skeleton, annotationFirst) => {
        expect(target).to.equal(item);
        expect(skeleton).to.equal(false);
        expect(annotationFirst).to.equal(true);
        return full;
      },
      sectionDefault: () => "evidence-only",
      savePreview: async () => {
        throw new Error("unexpected credential");
      },
    });
    let shown = false;
    h.dependencies.openDialog = async (input) => {
      shown = true;
      expect(input.rendered).to.equal(
        "## Annotations\n\nQuoted\n\n## Evidence\n\nUnprocessed",
      );
      expect(input.unprocessed).to.equal(true);
      expect(input.allowSave).to.equal(false);
      expect(input.approval).to.equal(undefined);
      return { window: {} as Window, closed: Promise.resolve("save") };
    };
    await createReadingPreviewController(h.dependencies).open(
      item,
      true,
      false,
      true,
    );
    expect(shown).to.equal(true);
    expect(h.calls).to.include({ assert: 0, approve: 0, write: 0, consume: 0 });
  });

  it("passes the exact prepared tree into native layout", async function () {
    const prepared = tree("same-source");
    let source: unknown;
    const h = harness({
      prepare: async () => prepared,
      openDialog: async () => ({
        window: {} as Window,
        closed: Promise.resolve(undefined),
      }),
      prepareLayout: async (...args: unknown[]) => {
        source = args[1];
        throw new Error("fallback");
      },
    });
    await createReadingPreviewController(h.dependencies).open(item, false);
    expect(source).to.equal(prepared);
  });

  it("falls back to text when native layout fails without opening any write path", async function () {
    let attempted = 0;
    const h = harness({
      prepareLayout: async () => {
        attempted++;
        throw new Error("layout unavailable");
      },
      savePreview: async () => {
        throw new Error("unexpected credential");
      },
      openDialog: async ({ layout, rendered, allowSave }) => {
        expect(layout).to.equal(undefined);
        expect(rendered).to.equal("## 摘要\n\ncontent");
        expect(allowSave).to.equal(false);
        return { window: {} as Window, closed: Promise.resolve("save") };
      },
    });
    await createReadingPreviewController(h.dependencies).open(item, false);
    expect(attempted).to.equal(1);
    expect(h.calls).to.include({ assert: 0, approve: 0, write: 0, consume: 0 });
  });

  it("keeps the first-run skeleton read-only even if the dialog returns save", async function () {
    const reject = () => {
      throw new Error("unexpected approval preparation");
    };
    const h = harness({ savePreview: reject, snapshot: reject });
    h.dependencies.prepare = async (_item, skeleton) => {
      expect(skeleton).to.equal(true);
      return { ...tree("skeleton"), unprocessed: true };
    };
    h.dependencies.openDialog = async ({
      allowSave,
      approval,
      unprocessed,
    }) => {
      expect(allowSave).to.equal(false);
      expect(approval).to.equal(undefined);
      expect(unprocessed).to.equal(true);
      return { window: {} as Window, closed: Promise.resolve("save") };
    };
    await createReadingPreviewController(h.dependencies).open(
      item,
      false,
      true,
    );
    expect(h.calls).to.include({ assert: 0, approve: 0, write: 0, consume: 0 });
  });

  it("passes the stored approval binding to the saveable dialog", async function () {
    const h = harness();
    const open = h.dependencies.openDialog;
    let approval: unknown;
    h.dependencies.openDialog = async (input) => {
      approval = Reflect.get(input, "approval");
      return open(input);
    };
    const pending = createReadingPreviewController(h.dependencies).open(item);
    await settle();
    h.closed.resolve("cancel");
    await pending;
    expect(approval).to.deep.include({
      pkoId: "1:ITEMKEY1",
      payloadDigest: "same",
    });
    expect(approval).to.have.nested.property("slots[0].blockIds[0]", "block-1");
  });

  it("cancels without asserting or writing and consumes the credential", async function () {
    const h = harness();
    const controller = createReadingPreviewController(h.dependencies);
    const pending = controller.open(item);
    await settle();
    h.closed.resolve("cancel");
    expect(await pending).to.equal(undefined);
    expect(h.calls).to.include({ assert: 0, approve: 0, write: 0, consume: 1 });
    expect(h.active).to.equal(undefined);
  });

  it("commits the approved preview through the single note writer", async function () {
    const h = harness();
    const controller = createReadingPreviewController(h.dependencies);
    const pending = controller.open(item);
    await settle();
    h.closed.resolve("save");
    expect(await pending).to.deep.equal({ noteKey: "NOTEKEY1", created: true });
    expect(h.calls).to.include({ prepare: 2, assert: 1, approve: 1, write: 1 });
  });

  it("blocks Save when the native body was not displayed", async function () {
    const h = harness({
      prepareLayout: async () => ({
        pkoId: "1:ITEMKEY1",
        composeDigest: "same",
        surfaces: {
          craft: { surface: "craft", diagnostics: [], blocks: [] },
          wps: { surface: "wps", diagnostics: [], blocks: [] },
          zotero: { surface: "zotero", diagnostics: [], blocks: [] },
        },
      }),
      renderLayoutBody: () => ({ html: "<h1>Title</h1>" }),
      openDialog: async () => ({
        window: {} as Window,
        closed: Promise.resolve("save"),
      }),
    });
    await createReadingPreviewController(h.dependencies).open(item);
    expect(h.calls).to.include({ assert: 0, approve: 0, write: 0, consume: 1 });
  });

  it("authorizes exactly the displayed body after re-rendering the current plan", async function () {
    const body = Object.freeze({ html: "<h1>Title</h1>" });
    let renders = 0;
    const h = harness({
      prepareLayout: async () => ({
        pkoId: "1:ITEMKEY1",
        composeDigest: "same",
        surfaces: {
          craft: { surface: "craft", diagnostics: [], blocks: [] },
          wps: { surface: "wps", diagnostics: [], blocks: [] },
          zotero: { surface: "zotero", diagnostics: [], blocks: [] },
        },
      }),
      renderLayoutBody: () => (++renders === 1 ? body : { ...body }),
      openDialog: async ({ nativeBody }) => ({
        window: {} as Window,
        displayedBody: () => nativeBody,
        closed: Promise.resolve("save"),
      }),
      approve: (_item, _markdown, snapshot, _rendered, _ledger, nativeBody) => {
        expect(snapshot).to.equal("snapshot");
        expect(nativeBody).to.equal(body);
        return {};
      },
    });
    await createReadingPreviewController(h.dependencies).open(item);
    expect(renders).to.equal(2);
    expect(h.calls).to.include({ assert: 1, write: 1, consume: 1 });
  });

  it("rejects changed rendered colors even when the layout blocks are unchanged", async function () {
    let renders = 0;
    const h = harness({
      prepareLayout: async () => ({
        pkoId: "1:ITEMKEY1",
        composeDigest: "same",
        surfaces: {
          craft: { surface: "craft", diagnostics: [], blocks: [] },
          wps: { surface: "wps", diagnostics: [], blocks: [] },
          zotero: { surface: "zotero", diagnostics: [], blocks: [] },
        },
      }),
      renderLayoutBody: () => ({
        html: `<h1 style="color:${++renders === 1 ? "#111111" : "#eeeeee"}">Title</h1>`,
      }),
      openDialog: async ({ nativeBody }) => ({
        window: {} as Window,
        displayedBody: () => nativeBody,
        closed: Promise.resolve("save"),
      }),
    });
    const error = await createReadingPreviewController(h.dependencies)
      .open(item)
      .catch((cause: unknown) => cause);
    expect(String(error)).to.include("研读布局已变化");
    expect(h.calls).to.include({ assert: 0, approve: 0, write: 0, consume: 1 });
  });

  it("rejects changed layout content before consuming writer authority", async function () {
    let renders = 0;
    const h = harness({
      openDialog: async () => ({
        window: {} as Window,
        closed: Promise.resolve("save"),
      }),
      prepareLayout: async () => ({
        pkoId: "1:ITEMKEY1",
        composeDigest: "same",
        surfaces: {
          craft: { surface: "craft", diagnostics: [], blocks: [] },
          wps: { surface: "wps", diagnostics: [], blocks: [] },
          zotero: {
            surface: "zotero",
            diagnostics: [],
            blocks: [
              {
                role: "title",
                layer: "L2",
                markdown: `# Title ${++renders}`,
                idempotencyKey: "title:zotero",
              },
            ],
          },
        },
      }),
    });
    const error = await createReadingPreviewController(h.dependencies)
      .open(item)
      .then(
        () => undefined,
        (e: unknown) => e,
      );
    expect(String(error)).to.include("研读布局已变化");
    expect(h.calls).to.include({ assert: 0, approve: 0, write: 0, consume: 1 });
  });

  it("rejects content that changed after preview without writing", async function () {
    let prepare = 0;
    const h = harness({
      prepare: async () => tree(++prepare === 1 ? "before" : "after"),
    });
    const controller = createReadingPreviewController(h.dependencies);
    const pending = controller.open(item);
    await settle();
    h.closed.resolve("save");
    let error = "";
    try {
      await pending;
    } catch (caught) {
      error = String(caught);
    }
    expect(error).to.include("研读内容已变化");
    expect(h.calls).to.include({ assert: 0, approve: 0, write: 0, consume: 1 });
  });

  it("propagates an expired credential without writing", async function () {
    const h = harness({
      assertCommit: async () => {
        throw new Error("E001 预览凭证无效或已过期");
      },
    });
    const controller = createReadingPreviewController(h.dependencies);
    const pending = controller.open(item);
    await settle();
    h.closed.resolve("save");
    let error = "";
    try {
      await pending;
    } catch (caught) {
      error = String(caught);
    }
    expect(error).to.include("E001");
    expect(h.calls).to.include({ approve: 0, write: 0, consume: 1 });
  });

  it("focuses an existing preview instead of opening another", async function () {
    const h = harness();
    const controller = createReadingPreviewController(h.dependencies);
    const first = controller.open(item);
    await settle();
    expect(await controller.open(item)).to.equal(undefined);
    expect(h.calls).to.include({ open: 1, focus: 1 });
    controller.close();
    h.closed.resolve(undefined);
    await first;
  });

  it("does not revive a preview closed while PKO is still preparing", async function () {
    const preparing = deferred<ComposeTree>();
    const h = harness({ prepare: () => preparing.promise });
    const controller = createReadingPreviewController(h.dependencies);
    const pending = controller.open(item);
    controller.close();
    preparing.resolve(tree("same"));
    expect(await pending).to.equal(undefined);
    expect(h.calls).to.include({ open: 0, assert: 0, write: 0 });
    expect(h.active).to.equal(undefined);
  });

  it("ignores a preparation failure that arrives after cancellation", async function () {
    let rejectPreparation!: (error: Error) => void;
    const prepare = new Promise<ComposeTree>((_resolve, reject) => {
      rejectPreparation = reject;
    });
    const h = harness({ prepare: () => prepare });
    const controller = createReadingPreviewController(h.dependencies);
    const pending = controller.open(item);
    controller.close();
    rejectPreparation(new Error("late preparation failure"));
    expect(await pending).to.equal(undefined);
    expect(h.calls).to.include({ open: 0, approve: 0, write: 0 });
  });

  it("closes a dialog that finishes opening after unload", async function () {
    const opening =
      deferred<Awaited<ReturnType<ReadingPreviewDependencies["openDialog"]>>>();
    const window = {} as Window;
    const closedWindows: Window[] = [];
    const h = harness({
      openDialog: () => opening.promise,
      closeWindow: (target) => {
        if (target) closedWindows.push(target);
      },
    });
    const controller = createReadingPreviewController(h.dependencies);
    const pending = controller.open(item);
    await settle();
    controller.close();
    opening.resolve({ window, closed: Promise.resolve("save") });
    await pending;
    expect(closedWindows).to.deep.equal([window]);
    expect(h.calls).to.include({ assert: 0, write: 0, consume: 1 });
  });
});
