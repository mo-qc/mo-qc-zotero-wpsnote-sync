import { computeContentHash } from "../src/utils/contentHash";
import { expect } from "chai";
import {
  WpsMcpClient,
  findMarkerBlockId,
  parseRetryAfterMs,
} from "../src/modules/wpsMcpClient";
import { installTestGlobals } from "./testGlobals";

type Call = { name: string; args: Record<string, any> };

function makeClient(
  handler: (name: string, args: Record<string, any>) => unknown,
  interfaceType: "cloud" | "local" = "cloud",
) {
  const client = new WpsMcpClient({
    endpoint: "http://127.0.0.1:0/mcp",
    apiKey: "test",
    interfaceType,
  });
  const calls: Call[] = [];
  (client as any).callTool = async (
    name: string,
    args: Record<string, any>,
  ) => {
    calls.push({ name, args });
    return handler(name, args);
  };
  return { client, calls };
}

describe("WpsMcpClient", function () {
  it("replaces a checkpointed region with new source content only if the insert never landed", async function () {
    const ids = ["old", "marker", "personal"];
    const phrase = "以下为我的笔记";
    const before =
      '<p id="old">old</p><p id="marker">' +
      phrase +
      '</p><p id="personal">keep</p>';
    const after = before.replace(
      '<p id="marker">',
      '<p id="new">new</p><p id="marker">',
    );
    let xml = before;
    const { client, calls } = makeClient((name) => {
      if (name === "get_note_outline")
        return { blocks: ids.map((id) => ({ id })) };
      if (name === "read_note") return { content: xml };
      if (name === "edit_block") {
        ids.splice(1, 0, "new");
        xml = after;
        return {};
      }
      if (name === "batch_edit") {
        ids.shift();
        xml = after.replace('<p id="old">old</p>', "");
        return {};
      }
      throw new Error(name);
    });
    const replace = (snapshot: string) =>
      client.replaceZoteroRegion(
        "same-note",
        "<p>new</p>",
        phrase,
        "",
        undefined,
        true,
        undefined,
        {
          previous: { markerId: "marker", before: snapshot, oldIds: ["old"] },
          expectedMarkerId: "marker",
          contentChanged: true,
          save: () => {},
        },
      );
    const error = await replace("different snapshot").catch(
      (err: Error) => err,
    );
    expect(error).to.be.instanceOf(Error);
    expect(calls.some((call) => call.name === "edit_block")).to.equal(false);
    await replace(computeContentHash(before));
    expect(ids).to.deep.equal(["new", "marker", "personal"]);
    expect(
      calls.find((call) => call.name === "edit_block")?.args.note_id,
    ).to.equal("same-note");
  });

  describe("readNote", function () {
    it("sends note_id / offset / block_limit", async function () {
      const { client, calls } = makeClient(() => ({
        title: "t",
        content: "<p>x</p>",
        pagination: {
          offset: 0,
          limit: 119,
          returned_blocks: 119,
          has_more: false,
        },
      }));

      await client.readNote("note-1", 0, 50);

      expect(calls[0].name).to.equal("read_note");
      expect(calls[0].args).to.deep.equal({
        note_id: "note-1",
        offset: 0,
        block_limit: 50,
      });
    });

    it("advances by server next_offset instead of requested block_limit", async function () {
      // 服务端把单页放大到 119 块：若按请求的 50 自增，会重复读取 50-118 块
      const { client } = makeClient((_name, args) => ({
        title: "t",
        content: "<p>x</p>",
        pagination: {
          offset: args.offset,
          limit: 119,
          returned_blocks: args.offset === 0 ? 119 : 81,
          has_more: args.offset === 0,
          next_offset: args.offset + (args.offset === 0 ? 119 : 81),
        },
      }));

      const first = await client.readNote("note-1", 0, 50);
      expect(first.hasMore).to.equal(true);
      expect(first.nextOffset).to.equal(119);

      const second = await client.readNote("note-1", first.nextOffset, 50);
      expect(second.hasMore).to.equal(false);
      expect(second.nextOffset).to.equal(200);
    });

    it("falls back to offset + returned_blocks when next_offset is missing", async function () {
      const { client } = makeClient((_name, args) => ({
        title: "t",
        content: "<p>x</p>",
        pagination: {
          offset: args.offset,
          limit: 100,
          returned_blocks: 100,
          has_more: true,
        },
      }));

      const page = await client.readNote("note-1", 200, 100);
      expect(page.nextOffset).to.equal(300);
    });

    it("throws when content is empty", async function () {
      const { client } = makeClient(() => ({ title: "t", content: "" }));
      let error: unknown;
      try {
        await client.readNote("note-1");
      } catch (e) {
        error = e;
      }
      expect(String((error as Error)?.message)).to.contain("read_note");
    });
  });

  describe("listNotes", function () {
    it("pages until has_more is false and dedupes by note_id", async function () {
      const pages: Record<number, any> = {
        1: {
          notes: [
            { note_id: "a", update_time: 1 },
            { note_id: "b", update_time: 2 },
          ],
          meta: { has_more: true },
        },
        2: {
          notes: [
            { note_id: "b", update_time: 2 },
            { note_id: "c", update_time: 3 },
          ],
          meta: { has_more: false },
        },
      };
      const { client, calls } = makeClient(
        (_name, args) => pages[args.page],
        "local",
      );

      const notes = await client.listNotes(1000);

      expect(notes.map((n) => n.note_id)).to.deep.equal(["a", "b", "c"]);
      expect(calls).to.have.length(2);
      expect(calls[0].args.page_size).to.equal(100);
    });

    it("uses the cloud cursor and top-level paging fields", async function () {
      const { client, calls } = makeClient((_name, args) =>
        args.cursor
          ? { notes: [{ note_id: "later" }], has_more: false }
          : {
              notes: [{ note_id: "first" }],
              has_more: true,
              next_cursor: "next",
            },
      );
      expect(
        (await client.listNotes()).map((note) => note.note_id),
      ).to.deep.equal(["first", "later"]);
      expect(calls.map((call) => call.args.cursor)).to.deep.equal([
        undefined,
        "next",
      ]);
      expect(calls[0].args).not.to.have.property("page");
    });

    it("stops when a local server ignores paging and repeats the same page", async function () {
      const { client, calls } = makeClient(
        () => ({
          notes: [{ note_id: "a" }],
          meta: { has_more: true },
        }),
        "local",
      );
      try {
        await client.listNotes(1000);
        expect.fail("Expected an incomplete note listing");
      } catch (error) {
        expect(String(error)).to.include("did not finish");
      }
      expect(calls).to.have.length(2);
    });

    it("maps note_id to update_time", async function () {
      const { client } = makeClient(() => ({
        notes: [
          { note_id: "a", update_time: 111 },
          { note_id: "b", update_time: "222" },
          { note_id: "", update_time: 333 },
        ],
        meta: { has_more: false },
      }));

      const times = await client.getNoteUpdateTimes();

      expect(times.get("a")).to.equal(111);
      expect(times.get("b")).to.equal(222);
      expect(times.size).to.equal(2);
    });
  });

  describe("findMarkerBlockId", function () {
    const phrase = "以下为我的笔记";

    it("locates marker paragraph id", function () {
      const xml = `<h1 id="h1">t</h1>\n\n<p id="m1">✍️ ${phrase}（Zotero 同步不会覆盖此区域）</p>`;
      expect(findMarkerBlockId(xml, phrase, new Set(["h1", "m1"]))).to.equal(
        "m1",
      );
    });

    it("skips inline ids not in top-level set", function () {
      const xml = `<p id="p1"><strong id="s1">✍️ ${phrase}</strong></p>`;
      expect(findMarkerBlockId(xml, phrase, new Set(["p1", "h1"]))).to.equal(
        "p1",
      );
    });

    it("returns undefined when phrase absent", function () {
      expect(findMarkerBlockId("<p id='p1'>hello</p>", phrase, new Set(["p1"])))
        .to.be.undefined;
    });

    it("returns undefined when no id before phrase is top-level", function () {
      const xml = `<strong id="s1">${phrase}</strong>`;
      expect(findMarkerBlockId(xml, phrase, new Set(["p1"]))).to.be.undefined;
    });
  });

  describe("appendMarkerBlock", function () {
    const phrase = "以下为我的笔记";
    const markerXml = `<p>✍️ ${phrase}（Zotero 同步不会覆盖此区域）</p>`;

    it("inserts after last outline block and returns extracted id", async function () {
      // 第一次 outline（appendMarkerBlock 定位末块）：a,b；
      // insert 后第二次 outline（extractMarkerBlockId）：含新块 m1
      let outlineCalls = 0;
      const { client, calls } = makeClient((name) => {
        if (name === "get_note_outline") {
          outlineCalls++;
          return outlineCalls === 1
            ? { blocks: [{ id: "a" }, { id: "b" }] }
            : { blocks: [{ id: "a" }, { id: "b" }, { id: "m1" }] };
        }
        if (name === "edit_block") return {};
        if (name === "read_note")
          return {
            title: "t",
            content: `<p id="b">x</p>\n\n${markerXml.replace("<p>", '<p id="m1">')}`,
            pagination: { has_more: false },
          };
        return {};
      });

      const id = await client.appendMarkerBlock("n1", markerXml, phrase);

      const insert = calls.find((c) => c.name === "edit_block");
      expect(insert).to.exist;
      expect(insert!.args.anchor_id).to.equal("b");
      expect(insert!.args.position).to.equal("after");
      expect(insert!.args.content).to.equal(markerXml);
      expect(id).to.equal("m1");
    });

    it("returns undefined when outline is empty", async function () {
      const { client, calls } = makeClient((name) => {
        if (name === "get_note_outline") return { blocks: [] };
        return {};
      });
      const id = await client.appendMarkerBlock("n1", markerXml, phrase);
      expect(id).to.be.undefined;
      expect(calls.filter((c) => c.name === "edit_block")).to.have.lengthOf(0);
    });
  });

  describe("WpsMcpClient JSON-RPC response validation", function () {
    const g = globalThis as any;
    let hadZotero = false;
    let originalZotero: any;
    let hadZtoolkit = false;
    let originalZtoolkit: any;

    let originalFetch: typeof fetch;
    beforeEach(function () {
      originalFetch = globalThis.fetch;
      hadZotero = "Zotero" in g;
      originalZotero = g.Zotero;
      hadZtoolkit = "ztoolkit" in g;
      originalZtoolkit = g.ztoolkit;
      g.ztoolkit = { log: () => {} };
    });

    afterEach(function () {
      globalThis.fetch = originalFetch;
      if (hadZotero) g.Zotero = originalZotero;
      else delete g.Zotero;
      if (hadZtoolkit) g.ztoolkit = originalZtoolkit;
      else delete g.ztoolkit;
    });

    function clientReturning(responseText: string) {
      globalThis.fetch = async () =>
        new Response(responseText, {
          headers: {
            "Content-Type": responseText.startsWith("data:")
              ? "text/event-stream"
              : "application/json",
          },
        });
      return new WpsMcpClient({
        endpoint: "http://127.0.0.1:0/mcp",
        apiKey: "test",
      });
    }

    async function expectCode(client: WpsMcpClient, id: number, code: string) {
      let err: any;
      try {
        await (client as any).doRequest("tools/call", {}, id);
      } catch (e) {
        err = e;
      }
      expect(err, `expected ${code}`).to.exist;
      expect(err.code).to.equal(code);
    }

    it("rejects an empty body instead of treating it as success", async function () {
      await expectCode(clientReturning(""), 1, "EMPTY_RESPONSE");
    });

    it("rejects unparseable bodies", async function () {
      await expectCode(
        clientReturning("<html>proxy error</html>"),
        1,
        "EMPTY_RESPONSE",
      );
    });

    it("rejects SSE responses whose id does not match the request", async function () {
      const body = 'data: {"jsonrpc":"2.0","id":99,"result":{"ok":true}}\n\n';
      await expectCode(clientReturning(body), 1, "EMPTY_RESPONSE");
    });

    it("rejects responses carrying neither result nor error", async function () {
      await expectCode(
        clientReturning('{"jsonrpc":"2.0","id":1}'),
        1,
        "EMPTY_RESPONSE",
      );
    });

    it("accepts a matching response with a null result", async function () {
      const client = clientReturning('{"jsonrpc":"2.0","id":7,"result":null}');
      const result = await (client as any).doRequest("tools/call", {}, 7);
      expect(result).to.equal(null);
    });

    it("closes an SSE response after receiving the matching event", async function () {
      const client = clientReturning("");
      let cancelled = false;
      globalThis.fetch = async () =>
        new Response(
          new ReadableStream({
            start(controller) {
              controller.enqueue(
                new TextEncoder().encode(
                  'data: {"jsonrpc":"2.0","id":5,"result":{"ok":true}}\n\n',
                ),
              );
            },
            cancel() {
              cancelled = true;
            },
          }),
          { headers: { "Content-Type": "text/event-stream" } },
        );
      expect(
        await (client as any).doRequest("tools/call", {}, 5),
      ).to.deep.equal({ ok: true });
      expect(cancelled).to.equal(true);
    });

    it("accepts a matching SSE response and ignores other ids", async function () {
      const body =
        'data: {"jsonrpc":"2.0","method":"notifications/progress"}\n\n' +
        'data: {"jsonrpc":"2.0","id":3,"result":{"ok":true}}\n\n';
      const client = clientReturning(body);
      const result = await (client as any).doRequest("tools/call", {}, 3);
      expect(result).to.deep.equal({ ok: true });
    });
  });

  describe("retry policy", function () {
    it("parses Retry-After seconds, HTTP dates and invalid values", function () {
      expect(parseRetryAfterMs("3")).to.equal(3000);
      expect(parseRetryAfterMs("0")).to.equal(0);
      expect(parseRetryAfterMs("not-a-date")).to.equal(undefined);
      expect(parseRetryAfterMs(null)).to.equal(undefined);
      const httpDate = new Date(Date.now() + 5000).toUTCString();
      const ms = parseRetryAfterMs(httpDate);
      expect(ms).to.be.greaterThan(0);
      expect(ms).to.be.at.most(5000);
    });

    function clientWithPost(results: unknown[]) {
      const globals = installTestGlobals({});
      const client = new WpsMcpClient({
        endpoint: "http://127.0.0.1:0/mcp",
        apiKey: "test",
      });
      (client as any).initialize = async () => {};
      let attempts = 0;
      (client as any).post = async () => {
        attempts += 1;
        return results[Math.min(attempts - 1, results.length - 1)];
      };
      return { client, attempts: () => attempts, globals };
    }

    it("retries read tools when the tool envelope reports 429", async function () {
      const { client, attempts, globals } = clientWithPost([
        { ok: false, code: 429, message: "rate limited" },
        { ok: true, data: { title: "recovered" } },
      ]);
      try {
        const res = await client.callTool("get_note_info", { note_id: "n" });
        expect((res as any).title).to.equal("recovered");
        expect(attempts()).to.equal(2);
      } finally {
        globals.restore();
      }
    }).timeout(8000);

    it("does not retry write tools on envelope errors", async function () {
      const { client, attempts, globals } = clientWithPost([
        { ok: false, code: 429, message: "rate limited" },
      ]);
      try {
        const err = await client
          .callTool("create_note", { title: "x" })
          .catch((e: any) => e);
        expect(err.code).to.equal(429);
        expect(attempts()).to.equal(1);
      } finally {
        globals.restore();
      }
    });
  });
});
