import { getCraftClient } from "../craftClient";
import {
  setCraftTarget,
  getCraftMappedEntry,
  mappingKeyFor,
} from "../syncMapping";
import { discardPendingCraftWrite } from "../craftSync";
import { getCraftConfig } from "../../utils/prefs";
import { getString } from "../../utils/locale";
import { showOperationStatus } from "./operationNotice";

function parseInput(value: string): { id?: string; shareToken?: string } {
  const input = value.trim();
  if (!input) throw new Error(getString("menu-action-craft-target-invalid"));
  if (/^[A-Za-z0-9-]{20,80}$/.test(input)) return { id: input };
  let url: URL;
  try {
    url = new URL(input);
  } catch {
    throw new Error(getString("menu-action-craft-target-invalid"));
  }
  if (!/(^|\\.)craft\\.me$/i.test(url.hostname))
    throw new Error(getString("menu-action-craft-target-invalid"));
  const shareToken = decodeURIComponent(
    url.pathname.split("/").filter(Boolean).pop() || "",
  );
  if (!shareToken)
    throw new Error(getString("menu-action-craft-target-invalid"));
  return { shareToken };
}

export async function openCraftTargetDialog(item: Zotero.Item): Promise<void> {
  const config = getCraftConfig();
  const current = getCraftMappedEntry(`${item.libraryID}:${item.key}`);
  const dialogData: any = { input: "" };
  const dialog = new (ztoolkit as any).Dialog(1, 1)
    .addCell(0, 0, {
      tag: "div",
      namespace: "html",
      children: [
        {
          tag: "p",
          namespace: "html",
          properties: {
            textContent: getString("menu-action-craft-target-current", {
              args: {
                target:
                  current?.craftDocId ||
                  getString("menu-action-craft-target-none"),
              },
            }),
          },
        },
        {
          tag: "p",
          namespace: "html",
          properties: {
            textContent: getString("menu-action-craft-target-input-help"),
          },
        },
        {
          tag: "input",
          namespace: "html",
          attributes: {
            type: "text",
            "data-bind": "input",
            "data-prop": "value",
          },
          styles: { width: "100%" },
        },
      ],
    })
    .addButton(getString("menu-action-craft-target-verify"), "verify")
    .addButton(getString("menu-action-craft-target-clear"), "clear")
    .addButton(getString("menu-action-craft-target-cancel"), "cancel")
    .setDialogData(dialogData);
  dialog.open(getString("menu-action-craft-target-title"), {
    width: 520,
    height: 260,
    centerscreen: true,
    resizable: false,
  });
  await dialog.dialogData.unloadLock.promise;
  const action = dialog.dialogData._lastButtonId;
  if (action === "cancel" || !action) return;
  if (action === "clear") {
    try {
      discardPendingCraftWrite(mappingKeyFor(item));
      setCraftTarget(mappingKeyFor(item), undefined);
      showOperationStatus(Zotero.getMainWindow(), "done", [
        getString("menu-action-craft-target-cleared"),
      ]);
    } catch (error) {
      showOperationStatus(Zotero.getMainWindow(), "failed", [String(error)]);
    }
    return;
  }
  if (action !== "verify") return;

  try {
    if (!config.link || !config.token)
      throw new Error(getString("menu-action-craft-target-unconfigured"));
    const parsed = parseInput(String(dialogData.input || ""));
    const client = getCraftClient(config.link, config.token);
    let matches: Array<{ id: string; title?: string; clickableLink?: string }>;
    if (parsed.id) {
      const response = await client.listDocuments({ fetchMetadata: true });
      matches = (response.items || []).filter((doc) => doc.id === parsed.id);
    } else {
      const response = await client.searchDocuments(parsed.shareToken!, {
        fetchBlocks: false,
      });
      matches = (response.items || []).filter((doc) =>
        doc.clickableLink?.includes(parsed.shareToken!),
      );
      if (!matches.length) {
        const listed = await client.listDocuments({ fetchMetadata: true });
        matches = (listed.items || []).filter((doc) =>
          doc.clickableLink?.includes(parsed.shareToken!),
        );
      }
    }
    if (matches.length !== 1)
      throw new Error(getString("menu-action-craft-target-legacy"));
    const doc = matches[0];

    const confirmData: any = {};
    const confirm = new (ztoolkit as any).Dialog(1, 1)
      .addCell(0, 0, {
        tag: "div",
        namespace: "html",
        properties: {
          textContent: getString("menu-action-craft-target-confirm-body", {
            args: {
              title:
                doc.title || getString("menu-action-craft-target-no-title"),
              id: doc.id,
            },
          }),
        },
      })
      .addButton(getString("menu-action-craft-target-confirm"), "confirm")
      .addButton(getString("menu-action-craft-target-cancel"), "cancel")
      .setDialogData(confirmData);
    confirm.open(getString("menu-action-craft-target-confirm-title"), {
      width: 520,
      height: 180,
      centerscreen: true,
      resizable: false,
    });
    await confirm.dialogData.unloadLock.promise;
    if (confirm.dialogData._lastButtonId !== "confirm") return;

    // 确认时重新只读查询，防止验证后目标被移动、删除或身份变化。
    const currentDocs = await client.listDocuments({ fetchMetadata: true });
    const verified = (currentDocs.items || []).filter(
      (entry) => entry.id === doc.id,
    );
    if (verified.length !== 1 || verified[0].title !== doc.title)
      throw new Error(getString("menu-action-craft-target-changed"));
    discardPendingCraftWrite(mappingKeyFor(item));
    setCraftTarget(mappingKeyFor(item), doc.id);
    showOperationStatus(Zotero.getMainWindow(), "done", [
      getString("menu-action-craft-target-bound", {
        args: { target: `${doc.title || doc.id} · ${doc.id}` },
      }),
    ]);
  } catch (error) {
    showOperationStatus(Zotero.getMainWindow(), "failed", [String(error)]);
  }
}
