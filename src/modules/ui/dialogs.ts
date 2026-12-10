/** 结果提示与对话框：错误建议、冲突处理、删除映射确认 */
import { getString } from "../../utils/locale";
import { applyNativeDialogStyles } from "../../utils/nativeStyles";
import { getSyncTargetsLabel } from "../../utils/prefs";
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

export function showResults(results: SyncResult[]) {
  const succeeded = results.filter((r) => r.success);
  const failed = results.filter((r) => !r.success);

  if (!failed.length) {
    // 目标按实际同步的通道显示（双目标时为「WPS 笔记 + Craft 文档」）
    const targetLabel = getSyncTargetsLabel();
    new ztoolkit.ProgressWindow(addon.data.config.addonName, {
      closeOnClick: true,
      closeTime: 5000,
    })
      .createLine({
        text: getString("sync-done-all", {
          args: { n: succeeded.length, target: targetLabel },
        }),
        type: "success",
      })
      .show();
    return;
  }

  const allFailed = failed.length === results.length;
  const popup = new ztoolkit.ProgressWindow(addon.data.config.addonName, {
    closeOnClick: true,
    closeTime: 6000,
  }).createLine({
    text: getString("sync-done-partial", {
      args: { ok: succeeded.length, fail: failed.length },
    }),
    type: allFailed ? "error" : "default",
  });
  for (const r of failed.slice(0, 2)) {
    popup.createLine({
      text:
        errorTypeLabel(r.errorType, r.errorCode) +
        getString("sync-failed-item", {
          args: {
            title: r.title.slice(0, 20),
            error: r.error?.slice(0, 60) || "",
          },
        }),
      type: "error",
    });
    popup.createLine({
      text: errorActionAdvice(r.errorType, r.errorCode),
      type: "default",
    });
  }
  if (failed.length > 2) {
    popup.createLine({
      text: getString("sync-more-failures", {
        args: { n: failed.length - 2 },
      }),
      type: "default",
    });
  }
  popup.show();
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
