import {
  parsePresentationProfile,
  defaultPresentationProfile,
} from "../pko/layout/profile";
import { config } from "../../../package.json";
import { mountLayoutPreview } from "./wysiwyg";
import type { ComposeTree } from "../../types/pko";
import type { ComposePreviewBinding } from "../analysis/previewStore";
import { getPref } from "../../utils/prefs";
import { injectNativeStyles } from "../../utils/nativeStyles";
import { getString } from "../../utils/locale";
import { createAbortController } from "./shared";
import {
  prepareNativeReadingLayout,
  preparePaperKnowledgePreview,
} from "../pko/zoteroNote";
import {
  approveAnalysisWrite,
  prepareReadingLayoutBody,
  renderCitations,
  snapshotAnalysisTarget,
  writeAnalysisNote,
} from "../analysis/notes";
import {
  assertCommit,
  consumePreview,
  savePreview,
} from "../analysis/previewStore";
import { createReadingPreviewController } from "./readingPreviewController";

import { trackQuietPreview } from "./quietMode";

export function bindPreviewEscape(window: Window) {
  window.addEventListener("keydown", (rawEvent) => {
    const event = rawEvent as KeyboardEvent;
    if (
      event.key !== "Escape" ||
      event.defaultPrevented ||
      event.isComposing ||
      event.altKey ||
      event.ctrlKey ||
      event.metaKey ||
      event.shiftKey
    )
      return;
    event.preventDefault();
    window.close();
  });
}

export function approvalMetadataCell(
  binding: ComposePreviewBinding,
  baseline?: ComposePreviewBinding,
  findingStates?: ComposeTree["findingStates"],
) {
  const showSummary = getPref("showChangeSummary") !== false;
  const previous = new Map(
    baseline?.slots.map(({ slotId, digest }) => [slotId, digest]),
  );
  const current = new Map(
    binding.slots.map(({ slotId, digest }) => [slotId, digest]),
  );
  const counts = {
    added: [...current.keys()].filter((id) => !previous.has(id)).length,
    modified: [...current].filter(
      ([id, digest]) => previous.has(id) && previous.get(id) !== digest,
    ).length,
    removed: [...previous.keys()].filter((id) => !current.has(id)).length,
    total: current.size,
  };
  return {
    tag: "section",
    namespace: "html",
    children: [
      ...(showSummary
        ? [
            {
              tag: "p",
              namespace: "html",
              properties: {
                textContent:
                  baseline?.pkoId === binding.pkoId
                    ? getString("analysis-change-summary", { args: counts })
                    : getString("analysis-change-summary-no-baseline", {
                        args: { total: counts.total },
                      }),
              },
            },
          ]
        : []),
      ...(showSummary && findingStates
        ? [
            {
              tag: "p",
              namespace: "html",
              properties: {
                textContent: getString("analysis-change-summary-evidence", {
                  args: findingStates,
                }),
              },
            },
          ]
        : []),
      {
        tag: "details",
        attributes: showSummary ? {} : { open: "" },
        namespace: "html",
        children: [
          {
            tag: "summary",
            namespace: "html",
            properties: { textContent: getString("analysis-approval-binding") },
          },
          approvalBindingDetails(binding),
        ],
      },
    ],
  };
}

function approvalBindingDetails(binding: ComposePreviewBinding) {
  return {
    tag: "pre",
    namespace: "html",
    attributes: { id: "zws-approval-binding" },
    properties: {
      tabIndex: 0,
      textContent: [
        getString("analysis-approval-binding"),
        `PKO ID: ${binding.pkoId}`,
        `payloadDigest: ${binding.payloadDigest}`,
        ...binding.slots.map(
          ({ slotId, blockIds }) =>
            `${slotId} · blockIds: [${blockIds.join(", ")}]`,
        ),
      ].join("\n"),
    },
    styles: {
      whiteSpace: "pre-wrap",
      overflowWrap: "anywhere",
      overflow: "auto",
      maxHeight: "22vh",
    },
  };
}

const controller = createReadingPreviewController({
  isAlive: () => addon.data.alive,
  getActive: () => addon.data.ui.readingPreview,
  setActive: (state) => {
    if (state) addon.data.ui.readingPreview = state;
    else delete addon.data.ui.readingPreview;
  },
  focus: (state) => state.window?.focus(),
  closeWindow: (window) => window?.close(),
  createController: createAbortController,
  prepare: preparePaperKnowledgePreview,
  prepareLayout: async (item, tree) =>
    getPref("previewWysiwyg")
      ? prepareNativeReadingLayout(item, tree)
      : undefined,
  sectionDefault: () => getPref("pkoSectionDefault"),
  savePreview,
  snapshot: snapshotAnalysisTarget,
  render: (item, markdown, quotes) => renderCitations(item, markdown, quotes),
  renderLayoutBody: (item, quotes, layout) =>
    prepareReadingLayoutBody(
      item,
      quotes,
      layout.surfaces.zotero.blocks,
      Zotero.getMainWindow()?.matchMedia("(prefers-color-scheme: dark)")
        ?.matches
        ? "dark"
        : "light",
      parsePresentationProfile(getPref("craftPaletteJson")) ??
        defaultPresentationProfile,
    ),
  async openDialog({
    item,
    rendered,
    layout,
    nativeBody,
    allowSave,
    approval,
    findingStates,
    unprocessed,
  }) {
    const bodyRow = approval ? 1 : 0;
    const dialog = new ztoolkit.Dialog(bodyRow + (unprocessed ? 2 : 1), 1)
      .addCell(bodyRow, 0, {
        tag: layout || nativeBody ? "div" : "pre",
        id: "zws-native-preview-body",
        namespace: "html",
        properties: { textContent: rendered, tabIndex: 0 },
        styles: {
          whiteSpace: layout || nativeBody ? "normal" : "pre-wrap",
          overflowWrap: "anywhere",
          overflow: "auto",
          maxHeight: approval ? "42vh" : "65vh",
        },
      })
      .addButton(getString("analysis-preview-cancel"), "cancel");
    if (approval)
      dialog.addCell(
        0,
        0,
        approvalMetadataCell(approval, undefined, findingStates),
      );
    if (unprocessed)
      dialog.addCell(bodyRow + 1, 0, {
        tag: "p",
        namespace: "html",
        attributes: { role: "status" },
        properties: { textContent: getString("analysis-preview-unprocessed") },
      });
    let displayedBody: typeof nativeBody;
    if (allowSave) {
      dialog.addButton(getString("analysis-preview-save"), "save", {
        callback: () => {
          if (nativeBody && !displayedBody)
            dialog.dialogData._lastButtonId = "cancel";
        },
      });
    }
    dialog.open(
      `${getString("analysis-preview-title")} · ${item.getField("title")}`,
      {
        width: 700,
        height: 550,
        centerscreen: true,
        resizable: true,
      },
    );
    const window = dialog.window;
    const unloadLock = dialog.dialogData.unloadLock;
    if (!window || !unloadLock) {
      throw new Error("Unable to open reading preview");
    }
    if (nativeBody) {
      void dialog.dialogData.loadLock?.promise
        .then(() => {
          if (window.closed) return;
          const container = window.document.getElementById(
            "zws-native-preview-body",
          );
          if (!container) return;
          container.innerHTML = nativeBody.html;
          displayedBody = nativeBody;
        })
        .catch(() => undefined);
    }
    if (layout) {
      void dialog.dialogData.loadLock?.promise
        .then(() => {
          if (window.closed) return;
          const container = window.document.getElementById(
            "zws-native-preview-body",
          );
          if (!container) return;
          injectNativeStyles(window.document);
          const refresh = mountLayoutPreview(
            container,
            layout,
            getPref("previewRenderBatch"),
            getPref("craftPaletteJson"),
          );
          if (!refresh) return;
          const figureCards = window.document.createElementNS(
            "http://www.w3.org/1999/xhtml",
            "section",
          );
          figureCards.setAttribute(
            "aria-label",
            getString("reading-figure-cards"),
          );
          const figureHeading = window.document.createElementNS(
            "http://www.w3.org/1999/xhtml",
            "h3",
          );
          figureHeading.textContent = getString("reading-figure-cards");
          figureCards.append(figureHeading);
          const figureBlocks = layout.surfaces.zotero.blocks.filter(
            ({ role }) => role === "figure_caption",
          );
          if (!figureBlocks.length) {
            const empty = window.document.createElementNS(
              "http://www.w3.org/1999/xhtml",
              "p",
            );
            empty.textContent = getString("reading-figure-cards-empty");
            figureCards.append(empty);
          }
          for (const block of figureBlocks) {
            const card = window.document.createElementNS(
              "http://www.w3.org/1999/xhtml",
              "article",
            );
            const caption = window.document.createElementNS(
              "http://www.w3.org/1999/xhtml",
              "p",
            );
            caption.textContent = block.markdown;
            const source = window.document.createElementNS(
              "http://www.w3.org/1999/xhtml",
              "small",
            );
            source.textContent = `${block.idempotencyKey} · ${getString("reading-figure-cards-not-uploaded")}`;
            card.append(caption, source);
            figureCards.append(card);
          }
          container.append(figureCards);
          const observer = Zotero.Prefs.registerObserver(
            `${config.prefsPrefix}.craftPaletteJson`,
            () => refresh(getPref("craftPaletteJson")),
            true,
          );
          void unloadLock.promise.finally(() =>
            Zotero.Prefs.unregisterObserver(observer),
          );
        })
        .catch(() => {
          /* Keep the original text when native rendering fails. */
        });
    }
    trackQuietPreview(window);
    bindPreviewEscape(window);
    return {
      window,
      displayedBody: () => displayedBody,
      closed: unloadLock.promise.then(() => dialog.dialogData._lastButtonId),
    };
  },
  assertCommit,
  approve: approveAnalysisWrite,
  write: writeAnalysisNote,
  consume: consumePreview,
  promptName: () => getString("analysis-local-note"),
  bodyKind: "PKO",
});

export function closeReadingPreview(): void {
  controller.close();
}

export function openReadingPreview(
  item: Zotero.Item,
  allowSave = true,
  skeleton = false,
) {
  return controller.open(item, allowSave, skeleton);
}
