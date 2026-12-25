/** Interactive conflict and mapping dialogs. */
import { getString } from "../../utils/locale";
import { applyNativeDialogStyles } from "../../utils/nativeStyles";
import type { ConflictKind, ConflictResolution } from "../syncTypes";
import { escapeHtml } from "./shared";
export { errorActionAdvice, errorTypeLabel, showResults } from "./syncResults";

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
