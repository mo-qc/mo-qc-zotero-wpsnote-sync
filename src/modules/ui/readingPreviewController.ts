import { digestLayoutSurface } from "../pko/layout/digest";
import type { prepareNativeReadingLayout } from "../pko/zoteroNote";
import { dispatchAction, type UiOperation } from "./dispatcher";
import type { ComposeTree } from "../../types/pko";
import type { ReadingLayoutBody, WriteNoteOptions } from "../analysis/notes";
import type {
  AnalysisPreviewInput,
  ComposePreviewBinding,
} from "../analysis/previewStore";

export interface ReadingPreviewState extends UiOperation {
  window?: Window;
}

interface PreviewCredential {
  id: string;
  markdown: string;
  quotes: unknown[];
  compose?: ComposePreviewBinding;
}

interface DialogHandle {
  window: Window;
  closed: Promise<string | undefined>;
  displayedBody?: () => ReadingLayoutBody | undefined;
}

export interface ReadingPreviewDependencies {
  isAlive(): boolean;
  getActive(): ReadingPreviewState | undefined;
  setActive(state: ReadingPreviewState | undefined): void;
  focus(state: ReadingPreviewState): void;
  closeWindow(window: Window | undefined): void;
  createController(): AbortController;
  prepare(
    item: Zotero.Item,
    skeleton?: boolean,
    annotationFirst?: boolean,
  ): Promise<ComposeTree>;
  savePreview(
    input: AnalysisPreviewInput,
  ): Promise<PreviewCredential & { commitDigest: string }>;
  snapshot(item: Zotero.Item): Promise<string>;
  render(
    item: Zotero.Item,
    markdown: string,
    quotes: unknown[],
  ): Promise<string>;
  prepareLayout?(
    ...args: Parameters<typeof prepareNativeReadingLayout>
  ): Promise<
    Awaited<ReturnType<typeof prepareNativeReadingLayout>> | undefined
  >;
  renderLayoutBody?(
    item: Zotero.Item,
    quotes: unknown[],
    layout: Awaited<ReturnType<typeof prepareNativeReadingLayout>>,
  ): ReadingLayoutBody | Promise<ReadingLayoutBody>;
  openDialog(input: {
    layout?: Awaited<ReturnType<typeof prepareNativeReadingLayout>>;
    item: Zotero.Item;
    nativeBody?: ReadingLayoutBody;
    rendered: string;
    allowSave: boolean;
    unprocessed?: boolean;
    approval?: ComposePreviewBinding;
    findingStates?: ComposeTree["findingStates"];
  }): Promise<DialogHandle>;
  assertCommit(
    id: string,
    target: Pick<AnalysisPreviewInput, "libraryID" | "itemIds" | "compose"> & {
      commitDigest: string;
    },
  ): Promise<PreviewCredential>;
  approve(
    item: Zotero.Item,
    markdown: string,
    snapshot: string,
    rendered: string,
    includeLedger?: boolean,
    nativeBody?: ReadingLayoutBody,
  ): object;
  write(
    item: Zotero.Item,
    markdown: string,
    options: WriteNoteOptions,
  ): Promise<{ noteKey: string; created: boolean }>;
  consume(id: string): void;
  sectionDefault?(): string;
  promptName(): string;
  bodyKind: string;
}

export function composeBinding(tree: ComposeTree) {
  return {
    pkoId: tree.pkoId,
    payloadDigest: tree.payloadDigest,
    slots: tree.slots.map(({ slotId, blockIds, digest }) => ({
      slotId,
      blockIds,
      digest,
    })),
  };
}

/**
 * 独立 L3 的生命周期与提交状态机。
 *
 * 宿主适配层只负责创建窗口；取消、失效、关闭和唯一写入顺序都在这里，
 * 因而可以用真实状态机做行为测试，而不是只扫描源码。
 */
export function createReadingPreviewController(
  dependencies: ReadingPreviewDependencies,
) {
  async function open(
    item: Zotero.Item,
    allowSave = true,
    skeleton = false,
    annotationFirst = false,
  ) {
    if (!dependencies.isAlive()) return;
    const existing = dependencies.getActive();
    if (existing) {
      dependencies.focus(existing);
      return;
    }

    const controller = dependencies.createController();
    const state: ReadingPreviewState = { controller, phase: "idle" };
    dependencies.setActive(state);
    let previewId: string | undefined;
    try {
      dispatchAction(state, { to: "ingesting" });
      const tree = await dependencies.prepare(item, skeleton, annotationFirst);
      if (controller.signal.aborted || item.deleted) return;
      dispatchAction(state, { to: "structuring" });
      dispatchAction(state, { to: "composing" });
      const canSave =
        allowSave && !skeleton && !annotationFirst && !tree.unprocessed;
      const slots =
        !canSave &&
        !annotationFirst &&
        !skeleton &&
        !tree.unprocessed &&
        dependencies.sectionDefault?.() === "evidence-only"
          ? tree.slots.filter((slot) => slot.slotId === "evidence-ledger")
          : tree.slots;
      const markdown = slots
        .map((slot) => `## ${slot.heading}\n\n${slot.rendered}`)
        .join("\n\n");
      const target = { libraryID: item.libraryID, itemIds: [item.id] };
      const quotes = tree.quoteCitations ?? [];
      const reviewLayout = canSave
        ? await dependencies.prepareLayout?.(item, tree)
        : undefined;
      const nativeBody =
        reviewLayout &&
        (await dependencies.renderLayoutBody?.(item, quotes, reviewLayout));
      async function digestReview(
        layout: NonNullable<typeof reviewLayout>,
        body?: ReadingLayoutBody,
      ) {
        return digestLayoutSurface(layout, "zotero", body?.html);
      }
      const layoutDigest = reviewLayout
        ? await digestReview(reviewLayout, nativeBody)
        : undefined;
      if (controller.signal.aborted || item.deleted) return;
      const preview = canSave
        ? await dependencies.savePreview({
            ...target,
            compose: { ...composeBinding(tree), layoutDigest },
            markdown,
            quotes,
          })
        : undefined;
      previewId = preview?.id;
      if (controller.signal.aborted || item.deleted) return;
      const snapshot = preview ? await dependencies.snapshot(item) : undefined;
      if (controller.signal.aborted || item.deleted) return;
      const rendered = await dependencies.render(
        item,
        preview?.markdown ?? markdown,
        preview?.quotes ?? quotes,
      );
      if (controller.signal.aborted || item.deleted) return;

      const layout =
        !allowSave && !skeleton && slots === tree.slots
          ? await dependencies
              .prepareLayout?.(item, tree)
              .catch(() => undefined)
          : undefined;
      if (controller.signal.aborted || item.deleted) return;
      dispatchAction(state, { to: "previewing" });
      const dialog = await dependencies.openDialog({
        item,
        rendered,
        nativeBody,
        layout,
        allowSave: canSave,
        unprocessed: skeleton || tree.unprocessed === true,
        approval: preview?.compose,
        findingStates: tree.findingStates,
      });
      if (
        controller.signal.aborted ||
        item.deleted ||
        !dependencies.isAlive()
      ) {
        dependencies.closeWindow(dialog.window);
        return;
      }
      state.window = dialog.window;
      const buttonId = await dialog.closed;
      if (
        !preview ||
        snapshot === undefined ||
        controller.signal.aborted ||
        item.deleted ||
        buttonId !== "save" ||
        (nativeBody && dialog.displayedBody?.() !== nativeBody)
      ) {
        return;
      }

      dispatchAction(state, { to: "awaiting-approval" });
      const current = await dependencies.prepare(item);
      if (controller.signal.aborted || item.deleted) return;
      if (
        current.unprocessed ||
        current.pkoId !== tree.pkoId ||
        current.payloadDigest !== tree.payloadDigest
      ) {
        throw new Error("研读内容已变化，请重新预览后确认。");
      }
      const currentLayout = layoutDigest
        ? await dependencies.prepareLayout?.(item, current)
        : undefined;
      if (
        layoutDigest &&
        (!currentLayout ||
          (await digestReview(
            currentLayout,
            await dependencies.renderLayoutBody?.(
              item,
              current.quoteCitations ?? [],
              currentLayout,
            ),
          )) !== layoutDigest)
      ) {
        throw new Error("研读布局已变化，请重新预览后确认。");
      }
      if (controller.signal.aborted || item.deleted) return;
      const approved = await dependencies.assertCommit(preview.id, {
        ...target,
        compose: { ...composeBinding(current), layoutDigest },
        commitDigest: preview.commitDigest,
      });
      if (controller.signal.aborted || item.deleted) return;
      const approval = dependencies.approve(
        item,
        approved.markdown,
        snapshot,
        rendered,
        false,
        nativeBody,
      );
      if (!dispatchAction(state, { to: "distributing", approval })) return;
      const written = await dependencies.write(item, approved.markdown, {
        approval,
        quotes: approved.quotes,
        signal: controller.signal,
        promptName: dependencies.promptName(),
        bodyKind: dependencies.bodyKind,
      });
      dispatchAction(state, { to: "done" });
      return written;
    } catch (error) {
      if (controller.signal.aborted) return;
      dispatchAction(state, { to: "failed" });
      throw error;
    } finally {
      if (previewId) dependencies.consume(previewId);
      if (dependencies.getActive() === state) dependencies.setActive(undefined);
    }
  }

  function close() {
    const state = dependencies.getActive();
    if (!state) return;
    dependencies.setActive(undefined);
    state.controller.abort();
    dependencies.closeWindow(state.window);
  }

  return { open, close };
}
