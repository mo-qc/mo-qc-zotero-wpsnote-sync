import { expect } from "chai";
import {
  isLoopbackHost,
  registerMcpServer,
  unregisterMcpServer,
} from "../src/modules/mcpServer";
import { installTestGlobals, type TestGlobals } from "./testGlobals";

describe("MCP server access control", function () {
  let globals: TestGlobals;

  afterEach(function () {
    unregisterMcpServer();
    globals?.restore();
  });

  function setup(prefs: Record<string, unknown>) {
    globals = installTestGlobals({ prefs });
    const endpoints: Record<string, any> = {};
    globals.zotero.Server = { Endpoints: endpoints };
    expect(registerMcpServer()).to.equal(true);
    const Endpoint = endpoints["/wpsnote/mcp"];
    const endpoint = new Endpoint();
    return {
      async call(body: unknown, headers: Record<string, string> = {}) {
        const [status, , text] = await endpoint.init({
          method: "POST",
          headers: { host: "127.0.0.1:23119", ...headers },
          data: body,
        });
        return { status, body: text ? JSON.parse(text) : null };
      },
    };
  }

  describe("isLoopbackHost", function () {
    it("accepts loopback host names with or without a port", function () {
      expect(isLoopbackHost("127.0.0.1:23119")).to.equal(true);
      expect(isLoopbackHost("localhost")).to.equal(true);
      expect(isLoopbackHost("[::1]:23119")).to.equal(true);
    });

    it("rejects look-alike and external hosts", function () {
      expect(isLoopbackHost("127.0.0.1.evil.example")).to.equal(false);
      expect(isLoopbackHost("localhost.evil.example")).to.equal(false);
      expect(isLoopbackHost("example.com")).to.equal(false);
      expect(isLoopbackHost("")).to.equal(false);
    });
  });

  it("rejects requests whose Host is not loopback", async function () {
    const { call } = setup({});
    const res = await call(
      { jsonrpc: "2.0", id: 1, method: "tools/list" },
      { host: "evil.example" },
    );
    expect(res.status).to.equal(403);
  });

  it("keeps read tools usable without a token", async function () {
    const { call } = setup({});
    const res = await call({ jsonrpc: "2.0", id: 1, method: "tools/list" });
    expect(res.status).to.equal(200);
    const names = res.body.result.tools.map((t: any) => t.name);
    expect(names).to.include("wps_sync_status");
    expect(names).to.not.include("wps_sync_item");
  });

  it("fails closed when writes are enabled without a token", async function () {
    const { call } = setup({ mcpServerWriteEnabled: true, mcpServerToken: "" });

    const list = await call({ jsonrpc: "2.0", id: 1, method: "tools/list" });
    const names = list.body.result.tools.map((t: any) => t.name);
    expect(names).to.not.include("wps_sync_item");
    expect(names).to.not.include("wps_pull_note");

    const res = await call({
      jsonrpc: "2.0",
      id: 2,
      method: "tools/call",
      params: { name: "wps_sync_item", arguments: { itemKeys: ["ABCD2345"] } },
    });
    expect(res.body.result.isError).to.equal(true);
    expect(res.body.result.content[0].text).to.include("access token");
  });

  it("requires the configured token for any call", async function () {
    const { call } = setup({
      mcpServerWriteEnabled: true,
      mcpServerToken: "secret-token",
    });
    const res = await call({ jsonrpc: "2.0", id: 1, method: "tools/list" });
    expect(res.status).to.equal(401);
  });

  it("advertises write tools only when enabled and authenticated", async function () {
    const { call } = setup({
      mcpServerWriteEnabled: true,
      mcpServerToken: "secret-token",
    });
    const res = await call(
      { jsonrpc: "2.0", id: 1, method: "tools/list" },
      { authorization: "Bearer secret-token" },
    );
    expect(res.status).to.equal(200);
    const names = res.body.result.tools.map((t: any) => t.name);
    expect(names).to.include("wps_sync_item");
    expect(names).to.include("wps_pull_note");
  });
});
