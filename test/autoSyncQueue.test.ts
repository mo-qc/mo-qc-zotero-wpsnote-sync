import { expect } from "chai";
import { createAutoSyncQueue } from "../src/utils/autoSyncQueue";

describe("autoSyncQueue", function () {
  it("keeps the newest payload for a repeated key", function () {
    const q = createAutoSyncQueue<string>();
    q.enqueue("A", "v1");
    q.enqueue("B", "other");
    q.enqueue("A", "v2");
    expect(q.size).to.equal(2);
    const a = q.snapshot().find((e) => e.key === "A");
    expect(a?.payload).to.equal("v2");
    expect(a?.attempts).to.equal(0);
  });

  it("snapshot is a defensive copy", function () {
    const q = createAutoSyncQueue<number>();
    q.enqueue("A", 1);
    const snap = q.snapshot();
    snap[0].payload = 999;
    snap[0].attempts = 42;
    expect(q.snapshot()[0].payload).to.equal(1);
    expect(q.snapshot()[0].attempts).to.equal(0);
  });

  it("gives up after maxAttempts busy retries", function () {
    const q = createAutoSyncQueue<string>(3);
    q.enqueue("A", "v1");
    expect(q.recordBusy("A")).to.equal(false);
    expect(q.recordBusy("A")).to.equal(false);
    expect(q.recordBusy("A")).to.equal(true);
    expect(q.size).to.equal(0);
    // 已移除的条目再记一次不会复活
    expect(q.recordBusy("A")).to.equal(false);
  });

  it("preserves attempt count when the same key is re-enqueued", function () {
    const q = createAutoSyncQueue<string>(3);
    q.enqueue("A", "v1");
    q.recordBusy("A");
    q.enqueue("A", "v2");
    expect(q.snapshot()[0].payload).to.equal("v2");
    expect(q.snapshot()[0].attempts).to.equal(1);
    q.recordBusy("A");
    q.recordBusy("A");
    expect(q.size).to.equal(0);
  });

  it("done() removes only the completed key", function () {
    const q = createAutoSyncQueue<string>();
    q.enqueue("A", "a");
    q.enqueue("B", "b");
    q.done("A");
    expect(q.snapshot().map((e) => e.key)).to.deep.equal(["B"]);
    q.clear();
    expect(q.size).to.equal(0);
  });
});
