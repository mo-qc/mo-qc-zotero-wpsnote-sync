import { expect } from "chai";
import { createCapabilityProbe } from "../../src/modules/ui/capabilityProbe";

describe("Capability probe", function () {
  it("starts untested and ignores a completion after settings change", function () {
    const states: string[] = [];
    const probe = createCapabilityProbe((state) => states.push(state));
    const finish = probe.begin();
    probe.invalidate();
    expect(finish("ready")).to.equal(false);
    expect(states).to.deep.equal(["untested", "checking", "untested"]);
  });

  it("shows only the latest test result", function () {
    const states: string[] = [];
    const probe = createCapabilityProbe((state) => states.push(state));
    const previous = probe.begin();
    const latest = probe.begin();
    expect(latest("failed")).to.equal(true);
    expect(latest("ready")).to.equal(false);
    expect(previous("ready")).to.equal(false);
    expect(states.at(-1)).to.equal("failed");
  });
});
