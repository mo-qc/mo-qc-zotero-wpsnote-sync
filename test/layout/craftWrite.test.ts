import { strict as assert } from "node:assert";
import { CraftClient } from "../../src/modules/craftClient";

const client = () =>
  new CraftClient({ link: "https://example.invalid/api/v1", token: "fixture" });

const fetchBefore = globalThis.fetch;

describe("Craft layout transport", function () {
  afterEach(function () {
    globalThis.fetch = fetchBefore;
  });

  it("keeps table styling in a separate minimal PUT", async function () {
    globalThis.fetch = async (url, init) => {
      assert.equal(new URL(String(url)).pathname, "/api/v1/blocks");
      assert.equal(init?.method, "PUT");
      assert.deepEqual(JSON.parse(String(init?.body)), {
        blocks: [{ id: "table", tableFormatting: { headerRow: true } }],
      });
      return Response.json({ items: [] });
    };
    await client().updateTableFormatting("table", true);
  });

  it("returns the comment response and sends only the target block and text", async function () {
    globalThis.fetch = async (url, init) => {
      assert.equal(new URL(String(url)).pathname, "/api/v1/comments");
      assert.equal(init?.method, "POST");
      assert.deepEqual(JSON.parse(String(init?.body)), {
        comments: [{ blockId: "confirmed", content: "Comment" }],
      });
      return Response.json({ items: [{ commentId: "created" }] });
    };
    assert.deepEqual(
      await client().createBlockComment("confirmed", "Comment"),
      { items: [{ commentId: "created" }] },
    );
  });

  it("issues no comment POST when cancelled before dispatch", async function () {
    const controller = new AbortController();
    controller.abort();
    let requests = 0;
    globalThis.fetch = async () => {
      requests++;
      return Response.json({});
    };
    const cancelled = new CraftClient({
      link: "https://example.invalid/api/v1",
      token: "fixture",
      signal: controller.signal,
    });
    await assert.rejects(cancelled.createBlockComment("confirmed", "Comment"), {
      code: "ABORTED",
    });
    assert.equal(requests, 0);
  });

  it("does not replay a comment whose response was lost", async function () {
    let requests = 0;
    globalThis.fetch = async () => {
      requests++;
      throw new TypeError("connection lost after dispatch");
    };
    await assert.rejects(client().createBlockComment("confirmed", "Comment"), {
      code: "OUTCOME_UNKNOWN",
    });
    assert.equal(requests, 1);
  });

  it("does not replay an upload after a transport failure", async function () {
    let calls = 0;
    const bytes = new Uint8Array([1, 2, 3]).buffer;
    globalThis.fetch = async (url, init) => {
      calls++;
      assert.equal(new URL(String(url)).searchParams.get("pageId"), "sample");
      assert.equal(init?.body, bytes);
      assert.equal(
        new Headers(init?.headers).get("Content-Type"),
        "application/octet-stream",
      );
      assert.equal(init?.redirect, "error");
      throw new TypeError("simulated transport failure");
    };
    await assert.rejects(client().uploadImage("sample.png", "sample", bytes), {
      code: "OUTCOME_UNKNOWN",
    });
    assert.equal(calls, 1);
  });
});
