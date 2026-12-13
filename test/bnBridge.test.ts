import { expect } from "chai";
import {
  inspectBetterNotesCapabilities,
  parseBetterNotesLink,
} from "../src/modules/bnBridge";

describe("Better Notes method isolation", function () {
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
