import { expect } from "chai";
import { UiOperationRegistry } from "../../src/modules/ui/registry";

describe("UI operation registry", function () {
  it("aborts active operations and prevents registration after unload", function () {
    const registry = new UiOperationRegistry();
    const completed = registry.begin()!;
    const active = registry.begin()!;
    registry.finish(completed);
    active.signal.addEventListener("abort", () => {
      expect(registry.begin()).to.equal(undefined);
    });
    registry.close();
    expect(active.signal.aborted).to.be.true;
    expect(completed.signal.aborted).to.be.false;
    expect(registry.begin()).to.equal(undefined);
  });
});
