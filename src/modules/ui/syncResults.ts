import { getString } from "../../utils/locale";
import type { SyncResult } from "../syncTypes";
import { showOperationStatus } from "./operationNotice";

function isCraftProtectionError(code?: number | string): boolean {
  return (
    code === "CRAFT_ANCHOR_REQUIRED" || code === "CRAFT_OWNERSHIP_CONFLICT"
  );
}

export function errorTypeLabel(type?: string, code?: number | string): string {
  if (isCraftProtectionError(code))
    return getString("error-label-craft-protection") + " ";
  const prefix =
    {
      network: getString("error-label-network"),
      mcp: getString("error-label-mcp"),
      image: getString("error-label-image"),
    }[type || ""] || "";
  const codeLabel = code !== undefined ? `(${code}) ` : "";
  return (prefix ? prefix + " " : "") + codeLabel;
}

export function errorActionAdvice(
  type?: string,
  code?: number | string,
): string {
  if (isCraftProtectionError(code)) return getString("advice-craft-protection");
  if (type === "network") {
    return getString("advice-network");
  }
  if (type === "mcp") {
    if (code === 401 || code === 403 || code === "UNAUTHORIZED") {
      return getString("advice-mcp-auth");
    }
    if (code === 400 || code === "BAD_REQUEST") {
      return getString("advice-mcp-request");
    }
    if (code === 429 || code === "RATE_LIMIT") {
      return getString("advice-mcp-rate");
    }
    if (code === "INVALID_CONTENT") {
      return getString("advice-mcp-content");
    }
    return getString("advice-mcp-generic");
  }
  if (type === "image") {
    return getString("advice-image");
  }
  return getString("advice-archive");
}

export function showResults(
  results: SyncResult[],
  win: Window | undefined = Zotero.getMainWindow(),
  otherFailure = false,
  target?: string,
) {
  if (!win || !results.length) return;
  const details: string[] = [];
  const libraryIncomplete = (entry: Pick<SyncResult, "craftLibrary">) =>
    Boolean(entry.craftLibrary && entry.craftLibrary.outcome !== "success");
  const libraries = results.flatMap((result) => {
    const entries = new Map(
      (result.targetResults ?? []).flatMap((entry) =>
        entry.craftLibrary
          ? [[entry.craftLibrary.collectionId, entry.craftLibrary] as const]
          : [],
      ),
    );
    if (result.craftLibrary)
      entries.set(result.craftLibrary.collectionId, result.craftLibrary);
    return [...entries.values()];
  });
  for (const target of ["wps", "craft"] as const) {
    const outcomes = results.flatMap((result) =>
      (result.targetResults ?? [])
        .filter((entry) => entry.target === target)
        .map((entry) => ({
          ...entry,
          partial:
            entry.partial ||
            libraryIncomplete(entry) ||
            (target === "craft" && libraryIncomplete(result)),
        })),
    );
    if (!outcomes.length) continue;
    details.push(
      getString("sync-status-target", {
        args: {
          target: target === "wps" ? "WPS" : "Craft",
          ok: outcomes.filter((entry) => entry.success && !entry.partial)
            .length,
          fail: outcomes.filter(
            (entry) =>
              !entry.success &&
              entry.outcome !== "unknown" &&
              entry.outcome !== "not-attempted",
          ).length,
          partial: outcomes.filter((entry) => entry.success && entry.partial)
            .length,
        },
      }),
    );
  }
  for (const library of libraries) {
    const outcome = {
      success: "已同步",
      failed: "失败（不影响正文同步结果）",
      unknown: "结果未知，请先只读核对，不要直接重试",
      "not-attempted": "未尝试（不代表正文未写入）",
    }[library.outcome];
    details.push(
      `Craft Collection ID: ${library.collectionId} · 行 ID: ${library.collectionItemId || "-"} · 索引: ${outcome} (${library.outcome})`,
      ...(library.lastIndexError ? [library.lastIndexError] : []),
    );
  }
  const targetOutcomes = results.flatMap(
    (result) => result.targetResults ?? [],
  );
  const unresolvedCount = (outcome: "unknown" | "not-attempted") =>
    results.reduce((count, result) => {
      const craft = result.targetResults?.find(
        (entry) => entry.target === "craft",
      );
      const targets = result.targetResults?.length
        ? result.targetResults
        : [result];
      const library = craft?.craftLibrary ?? result.craftLibrary;
      return (
        count +
        targets.filter((entry) => entry.outcome === outcome).length +
        Number(
          library?.outcome === outcome && (craft ?? result).outcome !== outcome,
        )
      );
    }, 0);
  const unknown = unresolvedCount("unknown");
  const skipped = unresolvedCount("not-attempted");
  const reachable = targetOutcomes.filter(
    (entry) => entry.outcome === "unknown" && entry.readback === "reachable",
  ).length;
  const targetWarnings = new Set(
    targetOutcomes.flatMap((entry) =>
      entry.warning
        ? [(entry.target === "craft" ? "Craft" : "WPS") + " · " + entry.warning]
        : [],
    ),
  );
  details.push(...targetWarnings);
  for (const target of ["craft", "wps"] as const) {
    const papers = targetOutcomes.filter(
      (entry) => entry.target === target && entry.paper && !entry.paper.missing,
    );
    if (papers.length)
      details.push(
        getString("pref-paper-sync-result", {
          args: {
            target: target === "craft" ? "Craft" : "WPS",
            papers: papers.length,
            images: papers.reduce(
              (total, entry) => total + (entry.paper?.images ?? 0),
              0,
            ),
          },
        }),
      );
  }
  if (reachable)
    details.push(
      getString("sync-status-target-reachable", { args: { n: reachable } }),
    );
  if (unknown || skipped)
    details.push(
      getString("sync-status-unconfirmed", { args: { unknown, skipped } }),
    );
  if (
    results.every(
      (result) =>
        result.success &&
        !result.partialWarning &&
        !libraryIncomplete(result) &&
        result.targetResults?.length &&
        result.targetResults.every(
          (entry) =>
            entry.success &&
            !entry.partial &&
            !libraryIncomplete(entry) &&
            entry.unchanged,
        ),
    ) &&
    libraries.every(
      (library) => library.outcome === "success" && library.unchanged,
    )
  ) {
    details.push(getString("sync-status-no-writes"));
  }
  const incomplete = results.filter(
    (r) =>
      !r.success ||
      r.partialWarning ||
      libraryIncomplete(r) ||
      r.targetResults?.some(
        (entry) => !entry.success || entry.partial || libraryIncomplete(entry),
      ),
  );
  const libraryDegraded =
    !otherFailure &&
    incomplete.length > 0 &&
    incomplete.every(
      (result) =>
        result.success &&
        !result.targetResults?.some((entry) => !entry.success) &&
        (libraryIncomplete(result) ||
          result.targetResults?.some(libraryIncomplete)),
    );
  if (libraryDegraded) {
    details.unshift(
      getString("sync-status-target", {
        args: {
          target: "Craft Collection",
          ok: libraries.filter((library) => library.outcome === "success")
            .length,
          fail: 0,
          partial: incomplete.length,
        },
      }),
    );
  } else {
    details.unshift(
      getString("sync-done-partial", {
        args: {
          ok: results.length - incomplete.length,
          fail: incomplete.length,
        },
      }),
    );
  }
  const firstFailure = incomplete.find((r) => !r.success);
  if (firstFailure && !unknown)
    details.push(
      errorActionAdvice(firstFailure.errorType, firstFailure.errorCode),
    );
  const failed = Boolean(
    incomplete.length || otherFailure || unknown || skipped,
  );
  const summary =
    unknown || skipped
      ? getString("operation-sync-unconfirmed", {
          args: { target: target ?? "WPS / Craft" },
        })
      : target
        ? getString(
            failed ? "operation-sync-incomplete" : "operation-sync-done",
            {
              args: { target },
            },
          )
        : undefined;
  showOperationStatus(win, failed ? "failed" : "done", details, summary);
}
