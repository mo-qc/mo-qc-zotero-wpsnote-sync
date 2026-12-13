import { expect } from "chai";
import {
  bindPreferenceDisclosure,
  nextPreferenceTab,
  readPreferenceDisclosure,
} from "../../src/modules/ui/preferenceTabs";

describe("Preference tab keyboard navigation", function () {
  it("wraps arrow navigation and supports Home and End", function () {
    expect(nextPreferenceTab("ArrowLeft", 0, 4)).to.equal(3);
    expect(nextPreferenceTab("ArrowRight", 3, 4)).to.equal(0);
    expect(nextPreferenceTab("Home", 2, 4)).to.equal(0);
    expect(nextPreferenceTab("End", 1, 4)).to.equal(3);
  });

  it("does not intercept Tab, space or Enter", function () {
    for (const key of ["Tab", " ", "Enter", "ArrowDown"]) {
      expect(nextPreferenceTab(key, 1, 4)).to.be.undefined;
    }
  });

  it("restores disclosure without a write and only persists actual changes", function () {
    class Section extends EventTarget {
      dataset = { zwsDisclosure: "draft-capabilities" };
      open = false;
    }
    const section = new Section();
    const doc = { querySelectorAll: () => [section] } as unknown as Document;
    let raw = '{"draft-capabilities":true,"other":true}';
    let writes = 0;
    const bind = () =>
      bindPreferenceDisclosure(
        doc,
        () => raw,
        (value) => {
          raw = value;
          writes++;
        },
      );
    bind();
    bind();
    expect(section.open).to.be.true;
    section.dispatchEvent(new Event("toggle"));
    expect(writes).to.equal(0);
    section.open = false;
    section.dispatchEvent(new Event("toggle"));
    expect(writes).to.equal(1);
    expect(Object.fromEntries(readPreferenceDisclosure(raw))).to.deep.equal({
      "draft-capabilities": false,
      other: true,
    });
    expect(readPreferenceDisclosure("invalid").size).to.equal(0);
  });
});
