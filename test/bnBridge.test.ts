import { expect } from "chai";
import {
  registerBnEntry,
  unregisterBnEntry,
} from "../src/modules/betterNotesEntry";
import {
  inspectBetterNotesCapabilities,
  parseBetterNotesLink,
} from "../src/modules/bnBridge";

describe("Better Notes integration", function () {
  it("uses the editor note's parent, skips invalid parents and unregisters both entries", async function () {
    const g = globalThis as any;
    const previous = { Zotero: g.Zotero, addon: g.addon, ztoolkit: g.ztoolkit };
    let section: any;
    let command: any;
    let begins = 0;
    const removed: string[] = [];
    const paper = { isRegularItem: () => true, deleted: false };
    const note = { parentItem: paper } as unknown as Zotero.Item;
    try {
      g.addon = {
        data: {
          config: { addonName: "Sync" },
          ui: {
            operations: {
              begin() {
                begins++;
                return undefined;
              },
            },
          },
          locale: {
            current: {
              formatMessagesSync: () => [{ value: "Quick analysis" }],
            },
          },
        },
      };
      g.ztoolkit = {
        ProgressWindow: class {
          createLine() {
            return this;
          }
          show() {
            return this;
          }
        },
      };
      g.Zotero = {
        Prefs: {
          get: () =>
            JSON.stringify([
              { id: "default", name: "Default", content: "Analyze" },
            ]),
        },
        getActiveZoteroPane() {
          throw new Error("Editor analysis must not read the main selection");
        },
        BetterNotes: {
          data: { alive: true, initialized: true },
          api: {
            editor: {
              registerSection(value: any) {
                section = value;
                return value.paneID;
              },
              registerMagicKeyCommand(value: any) {
                command = value;
                return value.id;
              },
              unregisterSection: (id: string) => removed.push(id),
              unregisterMagicKeyCommand: (id: string) => removed.push(id),
            },
          },
        },
      };
      registerBnEntry();
      expect(command.enabled({ _item: note })).to.equal(true);
      expect(command.enabled({})).to.equal(false);
      expect(
        command.enabled({ _item: { parentItem: { ...paper, deleted: true } } }),
      ).to.equal(false);
      expect(
        command.enabled({
          _item: { parentItem: { isRegularItem: () => false } },
        }),
      ).to.equal(false);
      const host = { classList: { contains: () => false } };
      expect(section.shouldMount({ _item: note }, host)).to.equal(true);
      expect(section.shouldMount({}, host)).to.equal(false);
      expect(
        section.shouldMount(
          { _item: note },
          { classList: { contains: () => true } },
        ),
      ).to.equal(false);
      const button = { textContent: "", disabled: true, onclick: null as any };
      const body = { querySelector: () => button };
      section.onRender({ body, item: note });
      expect(button.disabled).to.equal(false);
      await button.onclick();
      await command.handler({ _item: note });
      expect(begins).to.equal(2);
      section.onRender({ body });
      expect(button.disabled).to.equal(true);
      expect(button.onclick).to.equal(null);
      await command.handler({});
      expect(begins).to.equal(2);
      unregisterBnEntry();
      expect(removed).to.deep.equal([
        "wpsnote-sync-links",
        "wpsnote-sync-quick",
      ]);
      unregisterBnEntry();
      expect(removed).to.have.length(2);
    } finally {
      unregisterBnEntry();
      Object.assign(g, previous);
    }
  });

  it("keeps independent methods when one namespace fails and rejects malformed link results", function () {
    const g = globalThis as any;
    const previous = g.Zotero;
    try {
      g.Zotero = {
        BetterNotes: {
          api: {
            get relation() {
              throw new Error("Unavailable namespace");
            },
            convert: {
              content2diff() {},
              link2params() {
                return { libraryID: "1", noteKey: "KEY" };
              },
            },
          },
        },
      };
      const methods = inspectBetterNotesCapabilities();
      expect(methods["relation.getRelations"]).to.equal(false);
      expect(methods["convert.content2diff"]).to.equal(true);
      expect(parseBetterNotesLink("zotero://note/u/KEY/")).to.equal(undefined);
    } finally {
      g.Zotero = previous;
    }
  });
});
