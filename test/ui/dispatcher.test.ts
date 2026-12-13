import { expect } from "chai";
import {
  assertUiAction,
  bindUiAction,
  dispatchAction,
  UI_ACTION_IDS,
  type UiOperation,
} from "../../src/modules/ui/dispatcher";

describe("UI dispatcher", function () {
  it("accepts only registered user action IDs", function () {
    expect(UI_ACTION_IDS).to.include("generate");
    expect(() => assertUiAction("generate")).not.to.throw();
    expect(() => assertUiAction("idle")).to.throw("E024");
  });

  it("defers registered handlers until invocation and never invokes an unknown action", function () {
    let calls = 0;
    const handler = () => ++calls;
    const bound = bindUiAction("preview", handler);
    expect(calls).to.equal(0);
    expect(() => bindUiAction("idle" as never, handler)).to.throw("E024");
    expect(calls).to.equal(0);
    expect(bound()).to.equal(1);
  });

  it("rejects jumping straight to distribution or finalization", function () {
    const operation: UiOperation = {
      phase: "idle",
      controller: new AbortController(),
    };
    expect(() =>
      dispatchAction(operation, { to: "distributing", approval: {} }),
    ).to.throw("Invalid UI transition");
    expect(() => dispatchAction(operation, { to: "finalizing" })).to.throw(
      "Invalid UI transition",
    );
    expect(operation.phase).to.equal("idle");
  });

  it("requires candidate revisions and previews to return through approval", function () {
    for (const phase of ["previewing", "candidate-review"] as const) {
      const operation: UiOperation = {
        phase,
        controller: new AbortController(),
      };
      expect(() =>
        dispatchAction(operation, { to: "distributing", approval: {} }),
      ).to.throw("Invalid UI transition");
      expect(operation.phase).to.equal(phase);
      expect(dispatchAction(operation, { to: "composing" })).to.be.true;
      expect(dispatchAction(operation, { to: "previewing" })).to.be.true;
      expect(dispatchAction(operation, { to: "awaiting-approval" })).to.be.true;
      expect(dispatchAction(operation, { to: "distributing", approval: {} })).to
        .be.true;
    }
  });

  it("requires approval before distribution and ignores stale callbacks after abort", function () {
    const operation: UiOperation = {
      phase: "previewing",
      controller: new AbortController(),
    };
    dispatchAction(operation, { to: "awaiting-approval" });
    expect(() =>
      dispatchAction(operation, { to: "distributing", approval: undefined! }),
    ).to.throw("Distribution requires approval");
    operation.controller.abort();
    expect(dispatchAction(operation, { to: "distributing", approval: {} })).to
      .be.false;
    expect(operation.phase).to.equal("awaiting-approval");
  });
});
