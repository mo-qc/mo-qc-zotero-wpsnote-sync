import type { ComposeTree } from "../../types/pko";
import type {
  ComposePreviewBinding,
  RemoteReviewBody,
} from "../analysis/previewStore";
import { getString } from "../../utils/locale";
import { extractItemData } from "../zoteroItem";
import { ANALYSIS_NOTE_MARK } from "../analysis/notes";
import { approvalMetadataCell, bindPreviewEscape } from "./previewWindow";
import { trackQuietPreview } from "./quietMode";

export async function openFinalSyncReview(input: {
  item: Zotero.Item;
  rendered: string;
  approval?: ComposePreviewBinding;
  baseline?: ComposePreviewBinding;
  findingStates?: ComposeTree["findingStates"];
  remote: RemoteReviewBody[];
  signal: AbortSignal;
  target: string;
  allowSync: boolean;
  allowSave: boolean;
  title?: string;
  craftTargetLabel: string;
  directory?: string;
  exportError?: string;
  allowExport?: boolean;
}): Promise<{ action?: string; exportFile: boolean }> {
  const {
    item,
    rendered,
    approval,
    baseline,
    findingStates,
    remote,
    signal,
    target,
    allowSync,
    allowSave,
    title,
    craftTargetLabel,
    directory,
    exportError = "",
    allowExport = true,
  } = input;
  let exportFile = false;
  if (signal.aborted) return { exportFile };
  let remoteMounted = false;
  const itemData = extractItemData(item);
  const noteCounts = itemData.notes.reduce(
    (counts, note) => {
      if (note.content.includes(ANALYSIS_NOTE_MARK)) counts.analysis++;
      else counts.ordinary++;
      return counts;
    },
    { ordinary: 0, analysis: 0 },
  );
  const annotationCount = itemData.annotations.length;
  const omittedImages = itemData.notes.reduce(
    (count, note) => count + note.images.length,
    0,
  );
  const captureReview = () => {
    const doc = dialog.window?.document;
    const checkbox = doc?.getElementById(
      "zws-analysis-export-file",
    ) as HTMLInputElement | null;
    exportFile = allowExport && Boolean(checkbox?.checked);
    remoteMounted = remote.every(({ surface, body }) => {
      const node = doc?.getElementById(`zws-analysis-review-${surface}`);
      return node?.isConnected && node.textContent === body;
    });
  };
  const dialog = new (ztoolkit as any).Dialog(1, 1).addCell(0, 0, {
    tag: "div",
    namespace: "html",
    children: [
      {
        tag: "p",
        namespace: "html",
        properties: { textContent: String(item.getField("title") || "") },
      },
      ...(approval
        ? [approvalMetadataCell(approval, baseline, findingStates)]
        : []),
      {
        tag: "p",
        namespace: "html",
        id: "zws-analysis-source-counts",
        properties: {
          textContent: `来源内容 · 普通笔记 ${noteCounts.ordinary} 条 · LLM 分析 ${noteCounts.analysis} 条 · PDF 批注 ${annotationCount} 条`,
        },
      },
      ...(remote.length && omittedImages
        ? [
            {
              tag: "p",
              namespace: "html",
              properties: {
                textContent: `现有 Zotero 笔记中的 ${omittedImages} 张内嵌图片不会随本次预览正文同步。`,
              },
            },
          ]
        : []),
      ...(remote.some(({ surface }) => surface === "craft")
        ? [
            {
              tag: "p",
              namespace: "html",
              id: "zws-analysis-craft-target",
              properties: { textContent: `Craft 目标 · ${craftTargetLabel}` },
            },
          ]
        : []),
      {
        tag: "pre",
        namespace: "html",
        styles: {
          whiteSpace: "pre-wrap",
          overflowWrap: "anywhere",
          overflow: "auto",
          maxHeight: approval ? "min(250px, 42vh)" : "min(380px, 65vh)",
          backgroundColor: "Canvas",
          color: "CanvasText",
          border: "1px solid GrayText",
          padding: "0.75em",
        },
        properties: { textContent: rendered, tabIndex: 0 },
      },
      ...remote.map(({ surface, body, craftLibrary }) => ({
        tag: "details",
        namespace: "html",
        children: [
          {
            tag: "summary",
            namespace: "html",
            properties: {
              textContent:
                surface === "craft"
                  ? "Craft (Markdown draft)"
                  : "WPS (XML draft)",
            },
          },
          {
            tag: "pre",
            namespace: "html",
            attributes: { id: `zws-analysis-review-${surface}` },
            styles: {
              whiteSpace: "pre-wrap",
              overflow: "auto",
              maxHeight: "30vh",
            },
            properties: { textContent: body },
          },
          ...(craftLibrary
            ? [
                {
                  tag: "pre",
                  namespace: "html",
                  styles: { whiteSpace: "pre-wrap" },
                  properties: {
                    textContent: `Craft 文献索引（独立于正文写入）\nCollection: ${craftLibrary.config.collectionId}\n字段映射: ${JSON.stringify(craftLibrary.config.fields)}\n${JSON.stringify(craftLibrary.values, null, 2)}`,
                  },
                },
              ]
            : []),
        ],
      })),
      ...(allowExport
        ? [
            {
              tag: "label",
              namespace: "html",
              children: [
                {
                  tag: "input",
                  namespace: "html",
                  attributes: {
                    id: "zws-analysis-export-file",
                    type: "checkbox",
                  },
                  properties: { disabled: !directory },
                },
                {
                  tag: "span",
                  namespace: "html",
                  properties: {
                    textContent: directory
                      ? getString("analysis-file-option", {
                          args: { directory },
                        })
                      : `${getString("analysis-file-unavailable")} ${exportError}`,
                  },
                },
              ],
            },
          ]
        : []),
    ],
  });
  const confirm = { callback: captureReview };
  if (allowSave)
    dialog.addButton(getString("analysis-preview-save"), "save", confirm);
  if (allowSync)
    dialog.addButton(
      `${getString("analysis-preview-sync")} (${target})`,
      "sync",
      confirm,
    );
  dialog
    .addButton(getString("analysis-preview-cancel"), "cancel")
    .setDialogData({});
  dialog.open(title ?? getString("analysis-preview-title"), {
    width: 690,
    height: 530,
    centerscreen: true,
    resizable: true,
  });
  if (dialog.window) {
    trackQuietPreview(dialog.window);
    bindPreviewEscape(dialog.window);
  }
  const cancelPreview = () => {
    const dialogWindow = (dialog as any).window as Window | undefined;
    dialogWindow?.close();
  };
  signal.addEventListener("abort", cancelPreview, { once: true });
  try {
    if (signal.aborted) cancelPreview();
    await dialog.dialogData.unloadLock.promise;
  } finally {
    signal.removeEventListener("abort", cancelPreview);
  }
  if (signal.aborted) return { exportFile };
  const action = dialog.dialogData._lastButtonId;
  if (
    (action === "save" && allowSave) ||
    (action === "sync" && allowSync && remoteMounted)
  )
    return { action, exportFile };
  return { exportFile };
}
