import type { CandidateDecision } from "../pko/reauthor";
import {
  applyCandidateDecisions,
  canRestoreVersion,
  restoreDraftVersion,
} from "../pko/reauthor";
import { pkoStore } from "../pko/store";
import { UiOperationRegistry } from "./registry";
import { bindCandidateKeyboard } from "./keyboard";
import { renderCandidateDiff } from "./diffWindow";
import { reflectCraftReadback } from "../pko/readback";
import { showOperationStatus } from "./operationNotice";
import { bindUiAction } from "./dispatcher";
import { renderCapabilityCard } from "./capabilityCard";
import { getString } from "../../utils/locale";

import { savePreview, consumePreview } from "../analysis/previewStore";
import { finalizeApprovedDraft } from "./finalize";

const active = new Map<string, { window?: Window }>();
import { finalizePaper, finalPreviewText } from "../pko/final";
import { layout } from "../pko/layout";
import {
  bindRemoteTarget,
  prepareRemoteLayoutPayload,
} from "../pko/layout/payload";
import {
  captureAnalysisSyncTarget,
  resolveAnalysisCraftTarget,
  resolveAnalysisWpsTarget,
} from "../sync/targetReview";
import { syncItemWithLock } from "../syncEngine";
import { getSyncTargets } from "../../utils/prefs";
import { prepareCraftLibraryIntent } from "../craftLibrary";
let registry = new UiOperationRegistry();
type DialogData = {
  _lastButtonId?: string;
  unloadLock?: { promise: Promise<void> };
  loadLock?: { promise: Promise<void> };
};

export async function openCandidateWindow(item: Zotero.Item) {
  const id = `${item.libraryID}:${item.key}`;
  const existing = active.get(id);
  if (existing) {
    existing.window?.focus();
    return;
  }
  const operation = registry.begin();
  if (!operation) return;
  const entry: { window?: Window } = {};
  active.set(id, entry);
  const window = Zotero.getMainWindow();
  try {
    let pko = await pkoStore.readOnly(id);
    if (operation.signal.aborted) return;
    try {
      await reflectCraftReadback(id, true, operation.signal);
      if (operation.signal.aborted) return;
      pko = await pkoStore.readOnly(id);
    } catch (error) {
      if (operation.signal.aborted) return;
      ztoolkit.log("Craft readback unavailable for candidate review", error);
      showOperationStatus(window, "degraded", [
        error instanceof Error ? error.message : "Craft 回读不可用",
      ]);
    }
    const pending =
      pko?.candidates.filter((entry) => entry.decision === "pending") ?? [];
    if (!pko || operation.signal.aborted) return;
    const data: DialogData = {};
    const dialog = new (ztoolkit as any).Dialog(
      Math.max(1, pending.length),
      1,
    ).setDialogData(data);
    const decisions = new Map<string, CandidateDecision>();
    const sourceSelections = new Map<string, CandidateDecision["origin"]>();
    const content = window.document.createElement("div");
    const status = window.document.createElement("p");
    status.setAttribute("role", "status");
    status.textContent = getString("candidate-review-prompt");
    content.append(status);
    const capabilityDetails = window.document.createElement("details");
    const capabilitySummary = window.document.createElement("summary");
    capabilitySummary.textContent = getString("candidate-review-capabilities");
    capabilityDetails.append(
      capabilitySummary,
      renderCapabilityCard(window.document),
    );
    content.append(capabilityDetails);
    const reviewedRevision = pko.revision ?? 0;
    const history = window.document.createElement("details");
    const historySummary = window.document.createElement("summary");
    historySummary.textContent = getString("candidate-history-title");
    history.append(historySummary);
    for (const version of [...pko.versions].reverse()) {
      if (version.reason !== "finalized") continue;
      const row = window.document.createElement("p");
      const restore = window.document.createElement("button");
      restore.textContent = getString("candidate-history-restore", {
        args: { version: version.version },
      });
      restore.disabled = !canRestoreVersion(pko, version);
      if (restore.disabled)
        row.append(getString("candidate-history-unavailable"), " ");
      restore.addEventListener("click", async () => {
        if (operation.signal.aborted || applying) return;
        applying = true;
        try {
          await restoreDraftVersion(id, reviewedRevision, version.version);
          dialog.window?.close();
          if (!operation.signal.aborted)
            showOperationStatus(window, "done", [
              getString("candidate-history-restored"),
            ]);
        } catch {
          status.textContent = getString("candidate-history-unavailable");
        } finally {
          applying = false;
        }
      });
      row.append(restore);
      history.append(row);
    }
    if (history.childElementCount > 1) content.append(history);
    const tree = pko.composeTree;
    if (tree && !pko.final?.locked && !pending.length) {
      const preview = window.document.createElement("details");
      const heading = window.document.createElement("summary");
      heading.textContent = getString("candidate-final-preview");
      const body = window.document.createElement("pre");
      body.style.whiteSpace = "pre-wrap";
      const markdown = finalPreviewText(tree);
      body.textContent = markdown;
      const submit = window.document.createElement("button");
      submit.textContent = getString("candidate-final-local");
      submit.disabled = true;
      let previewId: string | undefined;
      let generation = 0;
      let finalized = false;
      const revoke = () => {
        generation++;
        if (previewId) consumePreview(previewId);
        previewId = undefined;
        submit.disabled = true;
      };
      operation.signal.addEventListener("abort", revoke, { once: true });
      preview.addEventListener("toggle", async () => {
        revoke();
        confirmation.replaceChildren();
        if (finalized || !preview.open || operation.signal.aborted) return;
        const current = generation;
        try {
          const approval = await savePreview({
            libraryID: item.libraryID,
            itemIds: [item.id],
            markdown,
            quotes: tree.quoteCitations ?? [],
            finalization: {
              surface: "zotero",
              origin: "manual",
              revision: reviewedRevision,
            },
            compose: {
              pkoId: id,
              payloadDigest: tree.payloadDigest,
              slots: tree.slots.map(({ slotId, blockIds, digest }) => ({
                slotId,
                blockIds,
                digest,
              })),
            },
          });
          if (
            generation !== current ||
            !preview.open ||
            operation.signal.aborted
          ) {
            consumePreview(approval.id);
            return;
          }
          previewId = approval.id;
          submit.disabled = false;
        } catch {
          status.textContent = getString("candidate-final-failed");
        }
      });
      submit.addEventListener(
        "click",
        bindUiAction("finalize", async () => {
          if (
            !previewId ||
            !preview.open ||
            applying ||
            operation.signal.aborted ||
            dialog.window?.closed
          )
            return;
          applying = true;
          try {
            await finalizeApprovedDraft(
              id,
              reviewedRevision,
              previewId,
              "zotero",
              "manual",
              operation.signal,
            );
            dialog.window?.close();
          } catch {
            status.textContent = getString("candidate-final-failed");
          } finally {
            revoke();
            applying = false;
          }
        }),
      );
      const distribute = window.document.createElement("button");
      distribute.textContent = getString("candidate-final-distribute");
      const confirmation = window.document.createElement("div");
      distribute.addEventListener(
        "click",
        bindUiAction("finalize", async () => {
          if (
            applying ||
            !previewId ||
            !preview.open ||
            operation.signal.aborted
          )
            return;
          applying = true;
          confirmation.replaceChildren();
          const current = generation;
          try {
            const targets = getSyncTargets();
            const resolve = (surface: "craft" | "wps") =>
              (surface === "craft"
                ? resolveAnalysisCraftTarget(item)
                : resolveAnalysisWpsTarget(item)) ?? "";
            const ids = targets.map(resolve);
            const validate = await captureAnalysisSyncTarget(
              item,
              operation.signal,
            );
            const assertTargets = (only?: "craft" | "wps") => {
              if (
                JSON.stringify(getSyncTargets()) !== JSON.stringify(targets) ||
                targets.some(
                  (surface, index) =>
                    (!only || only === surface) &&
                    resolve(surface) !== ids[index],
                )
              )
                throw new Error("Finalization destination changed");
            };
            const validateTarget = async (only?: "craft" | "wps") => {
              assertTargets(only);
              await validate(only);
              assertTargets(only);
            };
            const plan = layout(tree, pko);
            const bodies = await Promise.all(
              targets.map(async (surface, index) =>
                bindRemoteTarget(
                  await prepareRemoteLayoutPayload(plan, surface),
                  ids[index],
                  surface === "craft"
                    ? prepareCraftLibraryIntent(item)
                    : undefined,
                ),
              ),
            );
            await validateTarget();
            if (
              current !== generation ||
              !preview.open ||
              operation.signal.aborted
            )
              return;
            const metadata = window.document.createElement("p");
            metadata.textContent = `${getString("candidate-final-history-retained")} · Zotero / manual · ${tree.payloadDigest}`;
            confirmation.append(metadata);
            const renderedBodies: HTMLPreElement[] = [];
            for (const payload of bodies) {
              const label = window.document.createElement("p");
              label.textContent = `${payload.surface} · ${payload.targetId || getString("candidate-final-new-target")}`;
              const rendered = window.document.createElement("pre");
              rendered.style.whiteSpace = "pre-wrap";
              rendered.textContent = payload.body;
              renderedBodies.push(rendered);
              confirmation.append(label, rendered);
              if (payload.craftLibrary) {
                const library = window.document.createElement("pre");
                library.style.whiteSpace = "pre-wrap";
                library.textContent = `Craft 文献索引（独立于正文写入）\nCollection: ${payload.craftLibrary.config.collectionId}\n字段映射: ${JSON.stringify(payload.craftLibrary.config.fields)}\n${JSON.stringify(payload.craftLibrary.values, null, 2)}`;
                confirmation.append(library);
              }
            }
            const confirm = window.document.createElement("button");
            confirm.textContent = getString(
              "candidate-final-confirm-distribute",
            );
            confirmation.append(confirm);
            confirm.addEventListener(
              "click",
              bindUiAction("finalize", async () => {
                if (
                  applying ||
                  current !== generation ||
                  !preview.open ||
                  operation.signal.aborted ||
                  !confirm.isConnected ||
                  !renderedBodies.every(
                    (node, index) =>
                      node.isConnected &&
                      node.textContent === bodies[index].body,
                  )
                )
                  return;
                applying = true;
                confirm.disabled = true;
                try {
                  const approval = await savePreview({
                    libraryID: item.libraryID,
                    itemIds: [item.id],
                    markdown,
                    quotes: tree.quoteCitations ?? [],
                    finalization: {
                      surface: "zotero",
                      origin: "manual",
                      revision: reviewedRevision,
                      distribution: "remote",
                    },
                    compose: {
                      pkoId: id,
                      payloadDigest: tree.payloadDigest,
                      craftLibrary: bodies.find(
                        (body) => body.surface === "craft",
                      )?.craftLibrary,
                      slots: tree.slots.map(({ slotId, blockIds, digest }) => ({
                        slotId,
                        blockIds,
                        digest,
                      })),
                      remoteLayoutDigests: Object.fromEntries(
                        bodies.map(({ surface, digest }) => [surface, digest]),
                      ),
                      remoteTargetIds: Object.fromEntries(
                        bodies.map(({ surface, targetId }) => [
                          surface,
                          targetId,
                        ]),
                      ),
                    },
                  });
                  try {
                    if (
                      current !== generation ||
                      !preview.open ||
                      operation.signal.aborted
                    )
                      return;
                    let lines: string[] = [];
                    await finalizePaper(
                      id,
                      reviewedRevision,
                      approval.id,
                      "zotero",
                      "manual",
                      pkoStore,
                      operation.signal,
                      {
                        item,
                        bodies,
                        tree,
                        validateTarget,
                        sync: async (grant) => {
                          try {
                            const result = await syncItemWithLock(item, {
                              remoteReview: grant,
                              signal: operation.signal,
                            });
                            lines = (result.targetResults ?? []).map(
                              ({ target, outcome, partial, success }) =>
                                `${target}: ${getString(partial ? "candidate-final-result-partial" : `candidate-final-result-${outcome ?? (success ? "success" : "failed")}`)}`,
                            );
                          } catch {
                            // Without a structured result we cannot prove what was written.
                            lines = targets.map(
                              (target) =>
                                `${target}: ${getString("candidate-final-result-unknown")}`,
                            );
                          }
                        },
                      },
                    );
                    finalized = true;
                    status.textContent = [
                      getString("candidate-final-local-locked"),
                      ...(lines.length
                        ? lines
                        : targets.map(
                            (target) =>
                              `${target}: ${getString("candidate-final-result-not-attempted")}`,
                          )),
                    ].join(" · ");
                    revoke();
                    distribute.disabled = true;
                  } finally {
                    consumePreview(approval.id);
                  }
                } catch {
                  status.textContent = getString("candidate-final-failed");
                } finally {
                  applying = false;
                }
              }),
            );
          } catch {
            status.textContent = getString("candidate-final-failed");
          } finally {
            applying = false;
          }
        }),
      );
      preview.append(heading, body, submit, distribute, confirmation);
      content.append(preview);
    }
    if (!pending.length) {
      status.textContent = getString("candidate-review-empty");
    }
    for (const [index, candidate] of pending.entries()) {
      const row = window.document.createElement("section");
      row.dataset.candidateId = candidate.id;
      row.tabIndex = -1;
      const diff = renderCandidateDiff(window.document, candidate);
      const meta = window.document.createElement("p");
      meta.textContent = getString("candidate-review-metadata", {
        args: {
          origin: candidate.guessedOrigin ?? "unknown",
          author: candidate.modifiedBy ?? getString("candidate-review-unknown"),
          time: candidate.modifiedAt
            ? new Date(candidate.modifiedAt).toLocaleString()
            : getString("candidate-review-unknown"),
        },
      });
      const source = window.document.createElement("select");
      source.setAttribute("aria-label", getString("candidate-review-source"));
      source.addEventListener("change", () => {
        source.classList.toggle("zws-origin-selected", source.value !== "");
        if (source.value)
          sourceSelections.set(
            candidate.id,
            source.value as CandidateDecision["origin"],
          );
        else sourceSelections.delete(candidate.id);
        const selected = decisions.get(candidate.id);
        if (selected) {
          const origin = sourceSelections.get(candidate.id);
          if (origin) selected.origin = origin;
          else delete selected.origin;
        }
      });
      source.add(
        new window.Option(getString("candidate-review-source-placeholder"), ""),
      );
      for (const [key, value] of [
        ["candidate-review-origin-craft", "craft-ai"],
        ["candidate-review-origin-wps", "wps-ai"],
        ["candidate-review-origin-manual", "manual"],
        ["candidate-review-origin-zotero", "zotero"],
        ["candidate-review-origin-agent", "agent"],
      ] as const)
        source.add(new window.Option(getString(key), value));
      const slot = window.document.createElement("select");
      slot.setAttribute("aria-label", getString("candidate-review-slot"));
      slot.add(
        new window.Option(getString("candidate-review-slot-placeholder"), ""),
      );
      const eligibleSlots =
        pko.composeTree?.slots.filter(
          (entry) =>
            candidate.blockId &&
            entry.blockIds.includes(candidate.blockId) &&
            entry.owner !== "user",
        ) ?? [];
      for (const entry of eligibleSlots)
        slot.add(
          new window.Option(entry.heading || entry.slotId, entry.slotId),
        );
      slot.addEventListener("change", () => {
        const selected = decisions.get(candidate.id);
        if (selected) {
          if (slot.value) selected.slotId = slot.value;
          else delete selected.slotId;
        }
      });
      const controls = window.document.createElement("div");
      for (const choice of ["adopt", "keep", "new-version", "skip"] as const) {
        const button = window.document.createElement("button");
        button.textContent = getString(`candidate-review-decision-${choice}`);
        button.addEventListener("click", () => {
          if (
            (choice === "adopt" || choice === "new-version") &&
            !source.value
          ) {
            source.focus();
            return;
          }
          if (choice === "adopt" && eligibleSlots.length > 1 && !slot.value) {
            slot.focus();
            return;
          }
          controls
            .querySelectorAll("button")
            .forEach((node: Element) => node.removeAttribute("aria-pressed"));
          button.setAttribute("aria-pressed", "true");
          decisions.set(candidate.id, {
            id: candidate.id,
            decision: choice,
            ...(choice === "adopt" || choice === "new-version"
              ? { origin: sourceSelections.get(candidate.id) }
              : {}),
            ...(slot.value ? { slotId: slot.value } : {}),
          });
        });
        controls.append(button);
      }
      row.append(diff, meta, source, slot, controls);
      content.append(row);
      dialog.addCell(index, 0, {
        tag: "div",
        namespace: "html",
        properties: { textContent: "" },
        styles: { overflow: "auto", maxHeight: "60vh" },
      });
    }
    if (!pending.length)
      dialog.addCell(0, 0, {
        tag: "div",
        namespace: "html",
        properties: { textContent: "" },
      });
    let applying = false;
    dialog
      .addButton(getString("candidate-review-apply"), "apply", {
        noClose: true,
        callback: async () => {
          if (applying || operation.signal.aborted) return;
          if (!pending.length || decisions.size !== pending.length) {
            status.textContent = getString("candidate-review-incomplete");
            return;
          }
          applying = true;
          try {
            await bindUiAction("review-candidates", () =>
              applyCandidateDecisions(
                id,
                reviewedRevision,
                [...decisions.values()],
                undefined,
                operation.signal,
              ),
            )();
            if (!operation.signal.aborted) dialog.window?.close();
          } catch {
            status.textContent = getString("candidate-review-conflict");
          } finally {
            applying = false;
          }
        },
      })
      .addButton(getString("analysis-preview-cancel"), "cancel");
    dialog.open(getString("candidate-review-title"), {
      width: 760,
      height: 680,
      centerscreen: true,
      resizable: true,
      fitContent: true,
      noDialogMode: true,
    });
    const unloadLock = dialog.dialogData.unloadLock;
    if (!dialog.window || !unloadLock) return;
    const openedWindow: Window = dialog.window;
    entry.window = openedWindow;
    const close = () => {
      if (!openedWindow.closed) openedWindow.close();
    };
    const cancelOnUnload = () => {
      operation.abort();
    };
    openedWindow.addEventListener("unload", cancelOnUnload, { once: true });
    operation.signal.addEventListener("abort", close, { once: true });
    if (operation.signal.aborted) close();
    const unbindKeys = bindCandidateKeyboard(content, () =>
      openedWindow.close(),
    );
    try {
      await Promise.race([
        dialog.dialogData.loadLock?.promise ?? Promise.resolve(),
        unloadLock.promise,
      ]);
      if (!openedWindow.closed && !operation.signal.aborted) {
        const host =
          openedWindow.document.querySelector(".dialog-content") ??
          openedWindow.document.body ??
          openedWindow.document.documentElement;
        host?.appendChild(content);
        content.tabIndex = -1;
        content.focus();
      }
      await unloadLock.promise;
    } finally {
      openedWindow.removeEventListener("unload", cancelOnUnload);
      operation.signal.removeEventListener("abort", close);
      unbindKeys();
      content.remove();
    }
  } finally {
    if (active.get(id) === entry) active.delete(id);
    registry.finish(operation);
  }
}

export function closeCandidateWindows() {
  registry.close();
  registry = new UiOperationRegistry();
}
