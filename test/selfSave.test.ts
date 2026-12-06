import { expect } from "chai";
import {
  markSelfSave,
  discardSelfSave,
  consumeSelfSaveEvent,
  pendingSelfSaveCount,
} from "../src/utils/selfSave";

describe("selfSave notifier tokens", function () {
  it("never swallows a real user edit (no token in extraData)", function () {
    const marker = markSelfSave("KEY_A");
    // 插件刚写完 extra，用户紧接着手动编辑：事件里没有 token
    expect(consumeSelfSaveEvent("KEY_A", undefined)).to.equal(false);
    expect(consumeSelfSaveEvent("KEY_A", {})).to.equal(false);
    // 插件自己那次事件仍然可以被识别
    expect(consumeSelfSaveEvent("KEY_A", marker)).to.equal(true);
  });

  it("consumes a token only once", function () {
    const marker = markSelfSave("KEY_B");
    expect(consumeSelfSaveEvent("KEY_B", marker)).to.equal(true);
    expect(consumeSelfSaveEvent("KEY_B", marker)).to.equal(false);
  });

  it("tracks consecutive self saves of both sync targets independently", function () {
    const wps = markSelfSave("KEY_C");
    const craft = markSelfSave("KEY_C");
    expect(pendingSelfSaveCount("KEY_C")).to.equal(2);
    expect(consumeSelfSaveEvent("KEY_C", craft)).to.equal(true);
    expect(consumeSelfSaveEvent("KEY_C", wps)).to.equal(true);
    expect(pendingSelfSaveCount("KEY_C")).to.equal(0);
  });

  it("does not match tokens across items", function () {
    const marker = markSelfSave("KEY_D");
    expect(consumeSelfSaveEvent("KEY_OTHER", marker)).to.equal(false);
    expect(consumeSelfSaveEvent("KEY_D", marker)).to.equal(true);
  });

  it("discards the marker when the save fails", function () {
    const marker = markSelfSave("KEY_E");
    discardSelfSave("KEY_E", marker);
    expect(consumeSelfSaveEvent("KEY_E", marker)).to.equal(false);
    expect(pendingSelfSaveCount("KEY_E")).to.equal(0);
  });
});
