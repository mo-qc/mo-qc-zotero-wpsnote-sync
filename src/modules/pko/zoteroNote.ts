import type { ComposeTree, PaperKnowledgeObject } from "../../types/pko";
import { getColorSemanticMap } from "../../utils/prefs";
import { extractAnnotations } from "../zoteroItem";
import { collectLayoutAnnotations } from "./layout/annotations";
import { layout } from "./layout";
import { composePaper } from "./compose";
import { prepareReadOnlyPaperKnowledge } from "./index";

const preparedSources = new WeakMap<
  ComposeTree,
  { item: Zotero.Item; pko: PaperKnowledgeObject }
>();

export async function preparePaperKnowledgePreview(
  item: Zotero.Item,
  skeleton = false,
  annotationFirst = false,
) {
  const { pko, preview } = await prepareReadOnlyPaperKnowledge(item);
  const tree =
    skeleton || annotationFirst
      ? await composePaper(
          skeleton ? { ...pko, findings: {} } : pko,
          annotationFirst ? "annotation-first" : "reading-ledger",
        )
      : preview;
  const annotations = await collectLayoutAnnotations(
    tree,
    pko,
    extractAnnotations(item),
    getColorSemanticMap(),
  );
  const composed = annotations.tree;
  if (!skeleton) {
    annotations.pko.composeTree = composed;
    preparedSources.set(composed, { item, pko: annotations.pko });
  }
  return composed;
}

/** Separate from the approval path: does not issue or consume a save permit. */
export async function prepareNativeReadingLayout(
  item: Zotero.Item,
  preview: ComposeTree,
) {
  const source = preparedSources.get(preview);
  if (!source || source.item !== item)
    throw new Error("Missing reading preview source");
  const { pko } = source;
  const draft = await collectLayoutAnnotations(
    preview,
    pko,
    extractAnnotations(item),
    getColorSemanticMap(),
  );
  return layout(draft.tree, draft.pko);
}
