import { expect } from "chai";
import {
  CraftClient,
  parseNumericHeader,
  splitMarkdownForInsert,
} from "../src/modules/craftClient";

/**
 * 记录并立即触发「退避/pacing」定时器；请求超时定时器（≥10s）保留真实语义，
 * 因为 mock 响应会立即返回并被 finally clearTimeout。
 */
function stubGlobals(headers: Record<string, string>) {
  const g = globalThis as any;
  const delays: number[] = [];
  const originalFetch = g.fetch;
  const originalSetTimeout = g.setTimeout;
  const hadZtoolkit = "ztoolkit" in g;
  const originalZtoolkit = g.ztoolkit;

  g.ztoolkit = { log: () => {} };
  g.fetch = async () =>
    new Response(JSON.stringify({ items: [] }), { status: 200, headers });
  g.setTimeout = (
    fn: (...args: any[]) => void,
    ms?: number,
    ...args: any[]
  ) => {
    const delay = Number(ms) || 0;
    if (delay >= 10000) return originalSetTimeout(fn, delay, ...args);
    delays.push(delay);
    return originalSetTimeout(fn, 0, ...args);
  };

  return {
    delays,
    restore() {
      g.fetch = originalFetch;
      g.setTimeout = originalSetTimeout;
      if (hadZtoolkit) g.ztoolkit = originalZtoolkit;
      else delete g.ztoolkit;
    },
  };
}

function makeClient(): CraftClient {
  return new CraftClient({ link: "https://example.test/api/v1", token: "t" });
}

describe("craftClient rate-limit pacing", function () {
  describe("parseNumericHeader", function () {
    it("returns null for missing / empty / non-numeric values", function () {
      expect(parseNumericHeader(null)).to.equal(null);
      expect(parseNumericHeader(undefined)).to.equal(null);
      expect(parseNumericHeader("")).to.equal(null);
      expect(parseNumericHeader("   ")).to.equal(null);
      expect(parseNumericHeader("abc")).to.equal(null);
    });

    it("parses real numbers, including an explicit zero", function () {
      expect(parseNumericHeader("0")).to.equal(0);
      expect(parseNumericHeader("12")).to.equal(12);
      expect(parseNumericHeader(" 7 ")).to.equal(7);
    });
  });

  it("does not sleep at all when rate-limit headers are absent", async function () {
    // Number(null) === 0 曾让缺失的头被当成「预算耗尽」，每个响应白等 5s + 3s
    const stub = stubGlobals({});
    try {
      await makeClient().listDocuments();
      expect(stub.delays).to.deep.equal([]);
    } finally {
      stub.restore();
    }
  });

  it("ignores non-numeric header values", async function () {
    const stub = stubGlobals({
      "X-RateLimit-Remaining": "not-a-number",
      "X-BlockBudget-Remaining": "",
    });
    try {
      await makeClient().listDocuments();
      expect(stub.delays).to.deep.equal([]);
    } finally {
      stub.restore();
    }
  });

  it("still paces when the remaining budget is genuinely low", async function () {
    const stub = stubGlobals({ "X-RateLimit-Remaining": "5" });
    try {
      await makeClient().listDocuments();
      expect(stub.delays).to.deep.equal([5000]);
    } finally {
      stub.restore();
    }
  });

  it("still paces on a low block budget", async function () {
    const stub = stubGlobals({ "X-BlockBudget-Remaining": "100" });
    try {
      await makeClient().listDocuments();
      expect(stub.delays).to.deep.equal([3000]);
    } finally {
      stub.restore();
    }
  });

  describe("request cancellation", function () {
    const g = globalThis as any;
    let originalFetch: any;
    let hadZtoolkit = false;
    let originalZtoolkit: any;

    beforeEach(function () {
      originalFetch = g.fetch;
      hadZtoolkit = "ztoolkit" in g;
      originalZtoolkit = g.ztoolkit;
      g.ztoolkit = { log: () => {} };
    });

    afterEach(function () {
      g.fetch = originalFetch;
      if (hadZtoolkit) g.ztoolkit = originalZtoolkit;
      else delete g.ztoolkit;
    });

    /** 永不返回响应的 fetch：记录调用次数，并在被 abort 时拒绝 */
    function hangingFetch(state: { calls: number; aborts: number }) {
      g.fetch = (_url: string, init: any) => {
        state.calls++;
        return new Promise((_resolve, reject) => {
          init?.signal?.addEventListener("abort", () => {
            state.aborts++;
            reject(new Error("The operation was aborted"));
          });
        });
      };
    }

    function makeCancelClient(opts: Record<string, unknown> = {}) {
      return new CraftClient({
        link: "https://example.test/api/v1",
        token: "t",
        timeoutMs: 20,
        ...opts,
      });
    }

    it("aborts the underlying POST and reports OUTCOME_UNKNOWN on timeout", async function () {
      const state = { calls: 0, aborts: 0 };
      hangingFetch(state);
      const client = makeCancelClient();
      const err = await (client as any)
        .request("POST", "/blocks", undefined, { markdown: "x" })
        .catch((e: any) => e);
      expect(err.code).to.equal("OUTCOME_UNKNOWN");
      expect(state.aborts).to.equal(1);
      expect(state.calls).to.equal(1); // 写入结果未知时绝不自动重放
    });

    it("still retries an idempotent GET after a timeout", async function () {
      const state = { calls: 0, aborts: 0 };
      hangingFetch(state);
      const client = makeCancelClient();
      const err = await (client as any)
        .request("GET", "/documents")
        .catch((e: any) => e);
      expect(err.code).to.equal("TIMEOUT");
      expect(state.calls).to.equal(2);
    }).timeout(5000);

    it("honours caller cancellation without retrying", async function () {
      const state = { calls: 0, aborts: 0 };
      hangingFetch(state);
      const controller = new AbortController();
      const client = makeCancelClient({
        timeoutMs: 5000,
        signal: controller.signal,
      });
      const pending = (client as any).request("GET", "/documents");
      controller.abort();
      const err = await pending.catch((e: any) => e);
      expect(err.code).to.equal("ABORTED");
      expect(state.calls).to.equal(1);
    });

    it("tolerates duck-typed signals without addEventListener", async function () {
      // 回归：UI 旧回退信号只有 aborted 字段，曾让 Craft 同步整条链抛
      // externalSignal.addEventListener is not a function
      g.fetch = async () =>
        new Response(JSON.stringify({ items: [] }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        });
      const client = makeCancelClient({
        timeoutMs: 5000,
        signal: { aborted: false } as AbortSignal,
      });
      const data = await (client as any).request("GET", "/documents");
      expect(data).to.deep.equal({ items: [] });
    });

    it("makes rate-limit backoff cancellable", async function () {
      g.fetch = async () =>
        new Response("slow down", {
          status: 429,
          headers: { "Retry-After": "30" },
        });
      const controller = new AbortController();
      const client = makeCancelClient({
        timeoutMs: 5000,
        signal: controller.signal,
      });
      const pending = (client as any).request("GET", "/documents");
      setTimeout(() => controller.abort(), 10);
      const err = await pending.catch((e: any) => e);
      expect(err.code).to.equal("ABORTED");
    });
  });

  describe("splitMarkdownForInsert", function () {
    const bytes = (text: string) => new TextEncoder().encode(text).length;

    it("keeps short documents as a single chunk", function () {
      expect(splitMarkdownForInsert("hello", 100)).to.deep.equal(["hello"]);
    });

    it("splits on blank lines and honours the byte budget", function () {
      const para = "word ".repeat(50);
      const md = [para, para, para, para].join("\n\n");
      const chunks = splitMarkdownForInsert(md, 300);
      expect(chunks.length).to.equal(4);
      for (const c of chunks) expect(bytes(c)).to.be.at.most(300);
      expect(chunks.join("")).to.equal(md);
    });

    it("never splits inside a fenced code block", function () {
      const code = "```python\n" + "print('x')\n".repeat(50) + "```";
      const md = "intro\n\n" + code + "\n\noutro";
      const chunks = splitMarkdownForInsert(md, 100);
      expect(
        chunks.some((c) => c.includes("```python") && c.includes("print")),
      ).to.equal(true);
      expect(chunks.join("")).to.equal(md);
    });

    it("measures UTF-8 bytes rather than characters", function () {
      const para = "中文段落内容".repeat(5); // 30 字 = 90 字节
      const md = [para, para, para].join("\n\n");
      const chunks = splitMarkdownForInsert(md, 100);
      expect(chunks.length).to.equal(3);
      for (const c of chunks) expect(bytes(c)).to.be.at.most(100);
      expect(chunks.join("")).to.equal(md);
    });
  });
});
