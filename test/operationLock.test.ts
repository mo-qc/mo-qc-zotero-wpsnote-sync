import { expect } from "chai";
import {
  createOperationLock,
  OPERATION_LOCK_BUSY_MESSAGE,
  withOperationLock,
} from "../src/utils/operationLock";

describe("operationLock", function () {
  it("allows one operation and reports its kind", function () {
    const lock = createOperationLock();
    expect(lock.current()).to.equal(null);
    expect(lock.begin("sync")).to.equal(true);
    expect(lock.current()).to.equal("sync");
    lock.end();
    expect(lock.current()).to.equal(null);
  });

  it("rejects a nested/concurrent operation without replacing the holder", function () {
    const lock = createOperationLock();
    expect(lock.begin("sync")).to.equal(true);
    expect(lock.begin("poll")).to.equal(false);
    expect(lock.current()).to.equal("sync");
    lock.end();
    expect(lock.begin("poll")).to.equal(true);
    expect(lock.current()).to.equal("poll");
  });

  it("releases the lock after a successful task", async function () {
    const lock = createOperationLock();
    const result = await withOperationLock(lock, "sync", async () => "ok");
    expect(result).to.equal("ok");
    expect(lock.current()).to.equal(null);
  });

  it("does not run the task when the lock is busy", async function () {
    const lock = createOperationLock();
    expect(lock.begin("sync")).to.equal(true);
    let called = 0;
    let message = "";
    try {
      await withOperationLock(lock, "api.syncItem", async () => {
        called += 1;
        return "unexpected";
      });
    } catch (e: any) {
      message = String(e?.message || e);
    }
    expect(message).to.equal(OPERATION_LOCK_BUSY_MESSAGE);
    expect(called).to.equal(0);
    expect(lock.current()).to.equal("sync");
  });

  it("releases the lock even when the task throws", async function () {
    const lock = createOperationLock();
    let message = "";
    try {
      await withOperationLock(lock, "sync", async () => {
        throw new Error("boom");
      });
    } catch (e: any) {
      message = String(e?.message || e);
    }
    expect(message).to.equal("boom");
    expect(lock.current()).to.equal(null);
    expect(lock.begin("poll")).to.equal(true);
  });

  it("notifies release listeners so deferred work can resume", function () {
    const lock = createOperationLock();
    let fired = 0;
    const off = lock.onRelease(() => {
      fired += 1;
    });
    lock.begin("sync");
    lock.end();
    expect(fired).to.equal(1);
    // 空闲时重复 end() 不应重复通知
    lock.end();
    expect(fired).to.equal(1);
    off();
    lock.begin("poll");
    lock.end();
    expect(fired).to.equal(1);
  });

  it("does not let a throwing listener break lock release", function () {
    const lock = createOperationLock();
    let second = 0;
    lock.onRelease(() => {
      throw new Error("listener boom");
    });
    lock.onRelease(() => {
      second += 1;
    });
    expect(lock.begin("sync")).to.equal(true);
    expect(() => lock.end()).not.to.throw();
    expect(second).to.equal(1);
    expect(lock.current()).to.equal(null);
    expect(lock.begin("poll")).to.equal(true);
  });
});
