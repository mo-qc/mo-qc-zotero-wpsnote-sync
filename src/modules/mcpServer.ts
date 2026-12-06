/**
 * 本插件的 MCP Server：在 Zotero 内置 HTTP server（默认 127.0.0.1:23119）
 * 上暴露 `POST /wpsnote/mcp`，实现 Streamable HTTP 的无状态 POST-only 子集
 * （JSON-RPC 2.0：initialize / tools/list / tools/call / ping）。
 *
 * 架构借鉴 Beaver 的 /beaver/mcp：Endpoint 挂 Zotero.Server.Endpoints，
 * GET 返回 405（规范要求不提供 SSE 流时返回 Method Not Allowed）。
 *
 * 安全：
 * - 传输层绑定由 Zotero core 决定。Zotero 10 的内置 server 已要求 Host 为
 *   localhost / 127.0.0.1 / [::1]，并默认丢弃带 Origin 或 Mozilla/ UA 的
 *   浏览器请求；本端点不设置 allowRequestsFromUnsafeWebContent，保留该默认。
 * - 在此之上再做一层端点自检：Host 非回环主机名直接 403，不依赖宿主配置。
 * - pref `mcpServerToken` 非空时校验 Authorization: Bearer / X-API-Key；
 *   空 token 时只读工具保持可用（兼容既有只读集成）。
 * - 写工具（sync/pull）fail-closed：既要 pref `mcpServerWriteEnabled` 打开，
 *   也必须配置了非空 token，否则既不广告也拒绝执行——
 *   「开了写开关却没设令牌」不得等于「无认证可写」。
 */

import { config } from "../../package.json";
import { TOOL_DEFS, executeTool } from "./agentTools";
import { getPref } from "../utils/prefs";

const ENDPOINT_PATH = "/wpsnote/mcp";
const PROTOCOL_VERSION = "2024-11-05";
const WRITE_TOOL_NAMES = new Set(["wps_sync_item", "wps_pull_note"]);

let releaseEndpoint: (() => void) | null = null;

function writeEnabled(): boolean {
  return Boolean(getPref("mcpServerWriteEnabled"));
}

function tokenConfigured(): string {
  return String(getPref("mcpServerToken") || "").trim();
}

/** 仅允许回环主机名（可带端口）。拒绝 127.0.0.1.evil.example 之类的前缀伪装。 */
export function isLoopbackHost(hostHeader: string): boolean {
  const host = String(hostHeader || "")
    .trim()
    .toLowerCase();
  if (!host) return false;
  const hostname = host.startsWith("[")
    ? host.slice(0, host.indexOf("]") + 1)
    : host.split(":")[0];
  return (
    hostname === "127.0.0.1" || hostname === "localhost" || hostname === "[::1]"
  );
}

function requestHostAllowed(requestData: any): boolean {
  const headers = requestData?.headers || {};
  return isLoopbackHost(String(headers["host"] || headers["Host"] || ""));
}

/** 写工具可用 = 用户打开写开关 且 已配置访问令牌。 */
function writeToolsAvailable(): boolean {
  return writeEnabled() && Boolean(tokenConfigured());
}

function writeGateMessage(): string {
  if (!writeEnabled()) {
    return "Write tools are disabled. Enable 'MCP Server write' in the plugin preferences to allow sync/pull calls.";
  }
  return "Write tools require an access token. Set 'MCP Server token' in the plugin preferences (use the generate button) and send it as Authorization: Bearer <token>.";
}

function checkAuth(requestData: any): boolean {
  const token = tokenConfigured();
  if (!token) return true;
  const headers = requestData?.headers || {};
  const auth = String(
    headers["authorization"] || headers["Authorization"] || "",
  );
  const apiKey = String(headers["x-api-key"] || headers["X-API-Key"] || "");
  const bearer = auth.startsWith("Bearer ")
    ? auth.slice(7).trim()
    : auth.trim();
  return bearer === token || apiKey === token;
}

function listTools(): object[] {
  return TOOL_DEFS.filter((t) => {
    if (WRITE_TOOL_NAMES.has(t.spec.name) && !writeToolsAvailable())
      return false;
    return true;
  }).map((t) => ({
    name: t.spec.name,
    description: t.spec.description,
    inputSchema: t.spec.inputSchema,
  }));
}

async function handleJsonRpc(msg: any): Promise<[number, string, string]> {
  const { id, method, params } = msg || {};
  const isNotification = id === undefined || id === null;

  const reply = (result: unknown) => ({ jsonrpc: "2.0", id, result });
  const error = (code: number, message: string) => ({
    jsonrpc: "2.0",
    id,
    error: { code, message },
  });

  try {
    if (method === "initialize") {
      return [
        200,
        "application/json",
        JSON.stringify(
          reply({
            protocolVersion:
              (params && params.protocolVersion) || PROTOCOL_VERSION,
            capabilities: { tools: {} },
            serverInfo: {
              name: "zotero-wpsnote-sync",
              version: config.version,
            },
          }),
        ),
      ];
    }
    if (method === "notifications/initialized" || isNotification) {
      // MCP 客户端通知不期待响应
      return [202, "application/json", ""];
    }
    if (method === "ping") {
      return [200, "application/json", JSON.stringify(reply({}))];
    }
    if (method === "tools/list") {
      return [
        200,
        "application/json",
        JSON.stringify(reply({ tools: listTools() })),
      ];
    }
    if (method === "tools/call") {
      const name = String(params?.name || "");
      const args = (params?.arguments || {}) as Record<string, unknown>;
      if (WRITE_TOOL_NAMES.has(name) && !writeToolsAvailable()) {
        return [
          200,
          "application/json",
          JSON.stringify(
            reply({
              content: [
                {
                  type: "text",
                  text: writeGateMessage(),
                },
              ],
              isError: true,
            }),
          ),
        ];
      }
      const result = await executeTool(name, args);
      return [200, "application/json", JSON.stringify(reply(result))];
    }
    return [
      200,
      "application/json",
      JSON.stringify(error(-32601, `Method not found: ${method}`)),
    ];
  } catch (e: any) {
    return [
      200,
      "application/json",
      JSON.stringify(error(-32603, e?.message || String(e))),
    ];
  }
}

export function registerMcpServer(): boolean {
  if (releaseEndpoint) return true;
  const endpoints = (Zotero as any).Server?.Endpoints;
  if (!endpoints) {
    ztoolkit.log("MCP server: Zotero.Server.Endpoints unavailable");
    return false;
  }

  const Endpoint = function (this: any) {} as any;
  Endpoint.prototype = {
    supportedMethods: ["POST", "GET"],
    supportedDataTypes: ["application/json"],

    init: async (requestData: any): Promise<[number, string, string]> => {
      if (requestData.method === "GET") {
        // Streamable HTTP：不提供 SSE 流时按规范返回 405
        return [405, "text/plain", "Method Not Allowed"];
      }
      if (!requestHostAllowed(requestData)) {
        return [
          403,
          "application/json",
          JSON.stringify({ error: "forbidden: loopback Host required" }),
        ];
      }
      if (!checkAuth(requestData)) {
        return [
          401,
          "application/json",
          JSON.stringify({ error: "unauthorized" }),
        ];
      }
      try {
        const body = requestData.data;
        if (Array.isArray(body)) {
          const results = [];
          for (const item of body)
            results.push(JSON.parse((await handleJsonRpc(item))[2] || "null"));
          return [200, "application/json", JSON.stringify(results)];
        }
        return await handleJsonRpc(body);
      } catch (e: any) {
        return [
          500,
          "application/json",
          JSON.stringify({
            jsonrpc: "2.0",
            id: null,
            error: { code: -32700, message: e?.message || String(e) },
          }),
        ];
      }
    },
  };

  endpoints[ENDPOINT_PATH] = Endpoint;
  releaseEndpoint = () => {
    if (endpoints[ENDPOINT_PATH] === Endpoint) {
      delete endpoints[ENDPOINT_PATH];
    }
  };
  ztoolkit.log(
    `MCP server registered at ${ENDPOINT_PATH} (write tools: ${writeEnabled() ? "on" : "off"})`,
  );
  return true;
}

export function unregisterMcpServer(): void {
  if (releaseEndpoint) {
    try {
      releaseEndpoint();
    } catch (e) {
      ztoolkit.log("MCP server unregister failed", e);
    }
    releaseEndpoint = null;
  }
}
