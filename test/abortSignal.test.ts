import { expect } from "chai";
import {
  FallbackAbortController,
  FallbackAbortSignal,
  createAbortController,
} from "../src/modules/ui/shared";

describe("UI 取消信号（Craft 同步链路）", function () {
  it("回退信号提供 addEventListener/removeEventListener", function () {
    const signal: any = new FallbackAbortSignal();
    expect(typeof signal.addEventListener).to.equal("function");
    expect(typeof signal.removeEventListener).to.equal("function");
    expect(signal.aborted).to.equal(false);
  });

  it("abort 触发 abort 监听器一次", function () {
    const ctrl = new FallbackAbortController();
    let calls = 0;
    ctrl.signal.addEventListener("abort", () => {
      calls++;
    });
    ctrl.abort();
    ctrl.abort();
    expect(calls).to.equal(1);
    expect(ctrl.signal.aborted).to.equal(true);
  });

  it("兼容 {once:true} 与 removeEventListener", function () {
    const signal = new FallbackAbortSignal();
    let onceCalls = 0;
    let normalCalls = 0;
    const once = () => {
      onceCalls++;
    };
    const normal = () => {
      normalCalls++;
    };
    signal.addEventListener("abort", once, { once: true });
    signal.addEventListener("abort", normal);
    signal.removeEventListener("abort", normal);
    (signal as any)._fire();
    expect(onceCalls).to.equal(1);
    expect(normalCalls).to.equal(0);
  });

  it("已 abort 后注册监听器立即触发（原生语义）", function () {
    const ctrl = new FallbackAbortController();
    ctrl.abort();
    let calls = 0;
    ctrl.signal.addEventListener("abort", () => {
      calls++;
    });
    expect(calls).to.equal(1);
  });

  it("createAbortController 返回带完整 EventTarget 语义的信号", function () {
    const ctrl = createAbortController();
    expect(typeof ctrl.signal.addEventListener).to.equal("function");
    expect(typeof ctrl.signal.removeEventListener).to.equal("function");
    let fired = false;
    ctrl.signal.addEventListener("abort", () => {
      fired = true;
    });
    ctrl.abort();
    expect(fired).to.equal(true);
  });
});
