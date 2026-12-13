import { expect } from "chai";
import { inspectHostCapabilities } from "../../src/modules/ui/hostCapabilities";

describe("Host capability inspection", function () {
  it("does not mark absent or partially initialized hosts ready", function () {
    expect(inspectHostCapabilities({})).to.deep.equal({
      agent: false,
      betterNotes: false,
    });
    expect(
      inspectHostCapabilities({
        LLMForZotero: { api: { agent: {} } },
        BetterNotes: { data: { alive: true }, api: { editor: {} } },
      }),
    ).to.deep.equal({ agent: false, betterNotes: false });
  });

  it("rejects stale Agent APIs when its add-on is inactive", function () {
    const host = { LLMForZotero: { api: { agent: { runTurn() {} } } } };
    expect(inspectHostCapabilities(host, false).agent).to.equal(false);
    expect(inspectHostCapabilities(host, true).agent).to.equal(true);
  });

  it("inspects host entry points without invoking them", function () {
    const unexpected = () => {
      throw new Error("must not call the host");
    };
    expect(
      inspectHostCapabilities({
        LLMForZotero: { api: { agent: { runTurn: unexpected } } },
        BetterNotes: {
          data: { alive: true, initialized: true },
          api: { editor: { getEditorInstance: unexpected } },
        },
      }),
    ).to.deep.equal({ agent: true, betterNotes: true });
  });
});
