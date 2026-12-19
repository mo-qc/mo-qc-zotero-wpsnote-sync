import { getCraftConfig, getPref, setPref } from "../../utils/prefs";
import { CraftClient } from "../craftClient";
import { field, parseRetryAfter } from "./craftProbeHelpers";

export type CraftCapabilityState =
  | "connected"
  | "partial"
  | "blocked"
  | "token_invalid"
  | "rate_limited"
  | "unreachable";
export interface CraftCapability {
  state: CraftCapabilityState;
  checkedAt: number;
  timezone?: string;
  spaceId?: string;
  blockFieldsOk?: boolean;
  linkScopeOk?: boolean;
  trashSemanticsOk?: boolean;
  retryAfterMs?: number;
  diagnostics: string[];
}

export async function probeCraftBoundary(
  client: Pick<CraftClient, "probeGet" | "waitForProbeRetry">,
  documentId?: string,
) {
  const result: CraftCapability = {
    state: "unreachable",
    checkedAt: Date.now(),
    diagnostics: [],
  };
  let retried = false;
  async function get(path: Parameters<CraftClient["probeGet"]>[0]) {
    try {
      let response = await client.probeGet(
        path,
        path === "/blocks" ? documentId : undefined,
      );
      if (response.status === 429) {
        const delay = parseRetryAfter(response.retryAfter);
        result.retryAfterMs = delay;
        // Do not retry earlier than requested or hold a sync indefinitely.
        if (!retried && delay <= 30_000) {
          retried = true;
          await client.waitForProbeRetry(delay);
          response = await client.probeGet(
            path,
            path === "/blocks" ? documentId : undefined,
          );
          if (response.status === 429)
            result.retryAfterMs = parseRetryAfter(response.retryAfter);
        }
      }
      if (!ok(response)) result.diagnostics.push(`${path}:${response.status}`);
      if (response.policyDenied)
        result.diagnostics.push("policy_default_denied");
      if (response.edgeDenied) result.diagnostics.push("cloudflare_1010");
      return response;
    } catch {
      result.diagnostics.push(`${path}:unreachable`);
      return undefined;
    }
  }
  function ok(response: { status: number } | undefined) {
    return !!response && response.status >= 200 && response.status < 300;
  }
  const conn = await get("/connection");
  if (!ok(conn)) {
    result.state =
      conn?.status === 403
        ? "blocked"
        : conn?.status === 401
          ? "token_invalid"
          : conn?.status === 429
            ? "rate_limited"
            : "unreachable";
    return result;
  }
  result.state = "connected";
  const space = field(conn?.body, "space");
  const spaceId = field(conn?.body, "spaceId") ?? field(space, "id");
  const timezone = field(conn?.body, "timezone") ?? field(space, "timezone");
  if (typeof spaceId === "string" && /^[a-z\d-]{1,80}$/i.test(spaceId))
    result.spaceId = spaceId;
  if (
    typeof timezone === "string" &&
    /^[a-z_]+(?:\/[a-z_+-]+)*$/i.test(timezone)
  )
    result.timezone = timezone;
  if (documentId) {
    const blocks = await get("/blocks");
    if (ok(blocks)) {
      result.blockFieldsOk =
        typeof field(blocks?.body, "id") === "string" &&
        typeof field(blocks?.body, "markdown") === "string";
      if (!result.blockFieldsOk) {
        result.state = "partial";
        result.diagnostics.push("/blocks:missing_fields");
      }
    }
  } else result.diagnostics.push("/blocks:no_test_document");
  result.linkScopeOk = ok(await get("/internal-links"));
  result.trashSemanticsOk = ok(await get("/documents"));
  return result;
}

export function canWriteCraft(capability: CraftCapability) {
  return (
    (capability.state === "connected" || capability.state === "partial") &&
    !capability.diagnostics.includes("cloudflare_1010")
  );
}

export function recordCraftCapability(capability: CraftCapability) {
  // Space metadata is useful in memory, but not needed in the persisted status.
  const { spaceId: _spaceId, timezone: _timezone, ...status } = capability;
  setPref("craftCapability", JSON.stringify(status));
}

export async function refreshCraftCapability(signal: AbortSignal) {
  const config = getCraftConfig();
  if (!config.link || !config.token) return;
  const previous = getPref("craftCapability");
  const ageHours = getPref("craftProbeMaxAgeHours") ?? 24;
  try {
    const checkedAt = field(JSON.parse(previous), "checkedAt");
    const age =
      typeof checkedAt === "number" ? Date.now() - checkedAt : Infinity;
    if (age >= 0 && age < ageHours * 3600000) return;
  } catch {
    /* Missing or invalid snapshot */
  }
  const capability = await probeCraftBoundary(
    new CraftClient({ ...config, signal }),
  );
  const current = getCraftConfig();
  if (
    !signal.aborted &&
    config.link === current.link &&
    config.token === current.token &&
    getPref("craftCapability") === previous
  ) {
    recordCraftCapability(capability);
  }
}
