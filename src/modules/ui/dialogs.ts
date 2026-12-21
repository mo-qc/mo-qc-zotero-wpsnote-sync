/** 结果提示与对话框：错误建议、冲突处理、删除映射确认 */
import { getString } from "../../utils/locale";
import { applyNativeDialogStyles } from "../../utils/nativeStyles";
import { showOperationStatus } from "./operationNotice";
import type {
  SyncResult,
  ConflictKind,
  ConflictResolution,
} from "../syncTypes";
import { escapeHtml } from "./shared";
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

export let conflictBatchChoice: ConflictResolution | null = null;

export async function promptConflict(
  title: string,
  kind: ConflictKind = "item",
): Promise<ConflictResolution> {
  if (conflictBatchChoice) {
    return conflictBatchChoice;
  }

  const dialogData: {
    remember?: boolean;
    _lastButtonId?: string;
    unloadLock?: { promise: Promise<void> };
  } = {
    remember: false,
  };

  const isWps = kind === "wps";
  const isCraft = kind === "craft";
  const isBoth = kind === "both";
  const heading = isBoth
    ? getString("conflict-heading-both")
    : isCraft
      ? getString("conflict-heading-craft")
      : isWps
        ? getString("conflict-heading-wps")
        : getString("conflict-heading-item");
  const shortTitle = escapeHtml(title.slice(0, 40));
  const body = isBoth
    ? getString("conflict-body-both", { args: { title: shortTitle } })
    : isCraft
      ? getString("conflict-body-craft", { args: { title: shortTitle } })
      : isWps
        ? getString("conflict-body-wps", { args: { title: shortTitle } })
        : getString("conflict-body-item", { args: { title: shortTitle } });
  const overwriteLabel = isBoth
    ? getString("conflict-overwrite-both")
    : isCraft
      ? getString("conflict-overwrite-craft")
      : getString("conflict-overwrite-wps");

  const dialog = new (ztoolkit as any).Dialog(2, 1)
    .addCell(0, 0, {
      tag: "div",
      namespace: "html",
      properties: {
        innerHTML: `
          <div class="zws-fluent-dialog">
            <div class="zws-dialog-title">${heading}</div>
            <p class="zws-dialog-body">
              ${body}<br/>
              ${getString("conflict-choose")}
            </p>
          </div>
        `,
      },
    })
    .addCell(1, 0, {
      tag: "label",
      namespace: "html",
      properties: {
        innerHTML: `<div class="zws-fluent-dialog"><label class="zws-checkbox-row"><input type="checkbox" data-bind="remember" data-prop="checked"/>${getString("conflict-remember")}</label></div>`,
      },
    })
    .addButton(getString("conflict-btn-skip"), "skip")
    .addButton(getString("conflict-btn-copy"), "create-copy")
    .addButton(overwriteLabel, "overwrite")
    .setDialogData(dialogData);

  dialog.open(
    isBoth
      ? getString("conflict-title-both")
      : isCraft
        ? getString("conflict-title-craft")
        : getString("conflict-title-wps"),
    {
      width: 440,
      height: 200,
      centerscreen: true,
      resizable: false,
      fitContent: true,
      noDialogMode: true,
    },
  );
  applyNativeDialogStyles(dialog, dialogData);

  await dialog.dialogData.unloadLock!.promise;

  const mapping: Record<string, ConflictResolution> = {
    overwrite: "overwrite",
    skip: "skip",
    "create-copy": "create-copy",
  };
  // 关闭对话框（点 X）时 _lastButtonId 为空：默认跳过而非覆盖——
  // 远端手改可能含用户心得，overwrite 不可逆，skip 可稍后重同步
  const resolution = mapping[dialog.dialogData._lastButtonId || ""] || "skip";
  if (dialog.dialogData.remember) {
    conflictBatchChoice = resolution;
  }
  return resolution;
}

export function resetConflictBatchChoice() {
  conflictBatchChoice = null;
}

export function showResults(
  results: SyncResult[],
  win: Window | undefined = Zotero.getMainWindow(),
  otherFailure = false,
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
    );
  }
  const targetOutcomes = results.flatMap(
    (result) => result.targetResults ?? [],
  );
  const unknown = [...targetOutcomes, ...libraries].filter(
    (entry) => entry.outcome === "unknown",
  ).length;
  const skipped = [...targetOutcomes, ...libraries].filter(
    (entry) => entry.outcome === "not-attempted",
  ).length;
  const reachable = targetOutcomes.filter(
    (entry) => entry.outcome === "unknown" && entry.readback === "reachable",
  ).length;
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
  showOperationStatus(
    win,
    incomplete.length || otherFailure ? "failed" : "done",
    details,
  );
}
export async function confirmDelete(title: string): Promise<boolean> {
  const dialogData: {
    unloadLock?: { promise: Promise<void> };
    _lastButtonId?: string;
  } = {};

  const dialog = new (ztoolkit as any).Dialog(1, 1)
    .addCell(0, 0, {
      tag: "div",
      namespace: "html",
      properties: {
        innerHTML: `<div class="zws-fluent-dialog"><p class="zws-dialog-body">${getString("delete-map-body", { args: { title: escapeHtml(title.slice(0, 40)) } })}</p></div>`,
      },
    })
    .addButton(getString("btn-cancel"), "cancel")
    .addButton(getString("btn-delete"), "delete")
    .setDialogData(dialogData);

  dialog.open(getString("delete-map-title"), {
    width: 360,
    height: 140,
    centerscreen: true,
    resizable: false,
    fitContent: true,
    noDialogMode: true,
  });
  applyNativeDialogStyles(dialog, dialogData);

  await dialogData.unloadLock!.promise;
  return (dialogData._lastButtonId || "") === "delete";
}
