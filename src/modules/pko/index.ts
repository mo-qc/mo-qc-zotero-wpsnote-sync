import { composePaper } from "./compose";
import { assemblePaper, fingerprintPaperCache, ingestPaper } from "./ingest";
import type { ComposeTree, PaperKnowledgeObject } from "../../types/pko";
import { pkoStore } from "./store";

type PrepareResult = {
  pko: PaperKnowledgeObject;
  preview: ComposeTree;
};
type PreparerDependencies = {
  load: (id: string) => Promise<PaperKnowledgeObject | undefined>;
  save: (pko: PaperKnowledgeObject) => Promise<void>;
  fingerprint: typeof fingerprintPaperCache;
  ingest: (item: Zotero.Item) => ReturnType<typeof ingestPaper>;
  assemble: typeof assemblePaper;
  compose: typeof composePaper;
};

export function createPaperKnowledgePreparer(
  dependencies: PreparerDependencies,
) {
  const active = new Map<string, Promise<PrepareResult>>();
  async function prepare(
    item: Zotero.Item,
    id: string,
  ): Promise<PrepareResult> {
    const previous = await dependencies.load(id);
    if (
      previous?.cacheFingerprint &&
      previous.title === String(item.getField("title") || "")
    ) {
      const fingerprint = await dependencies.fingerprint(item);
      if (fingerprint === previous.cacheFingerprint) {
        return {
          pko: previous,
          preview: await dependencies.compose(previous, "reading-ledger"),
        };
      }
    }
    const source = await dependencies.ingest(item);
    const pko = await dependencies.assemble(item, source, previous);
    const preview = await dependencies.compose(pko, "reading-ledger");
    await dependencies.save(pko);
    return { pko, preview };
  }
  return function preparePaperKnowledge(item: Zotero.Item) {
    const id = `${item.libraryID}:${item.key}`;
    const existing = active.get(id);
    if (existing) return existing;
    const run = prepare(item, id).finally(() => active.delete(id));
    active.set(id, run);
    return run;
  };
}

export const preparePaperKnowledge = createPaperKnowledgePreparer({
  load: (id) => pkoStore.load(id),
  save: (pko) => pkoStore.save(pko),
  fingerprint: fingerprintPaperCache,
  ingest: ingestPaper,
  assemble: assemblePaper,
  compose: composePaper,
});
