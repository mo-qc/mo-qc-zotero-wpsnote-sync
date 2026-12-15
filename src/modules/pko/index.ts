import { collectLayoutAnnotations } from "./layout/annotations";
import { htmlToWpsXml } from "../../utils/htmlToWps";
import { wpsXmlToCraftMarkdown } from "../../utils/craftMarkdown";
import { extractItemData } from "../zoteroItem";
import { ANALYSIS_NOTE_MARK } from "../analysis/notes";
import { layout } from "./layout";
import { extractAnnotations } from "../zoteroItem";
import { getColorSemanticMap } from "../../utils/prefs";
import type { AnalysisOutcome } from "../analysis/runner";
import { readAttachmentFingerprint } from "../analysis/evidenceFingerprint";
import { hashPkoText } from "./ingest";
import { mapAnalysisOutcome } from "./understand";
import { composePaper } from "./compose";
import {
  assemblePaper,
  fingerprintAbstractSource,
  fingerprintPaperCache,
  sectionSourceHash,
  ingestPaper,
} from "./ingest";
import type { ComposeTree, PaperKnowledgeObject } from "../../types/pko";
import { pkoStore } from "./store";

type PrepareResult = {
  pko: PaperKnowledgeObject;
  preview: ComposeTree;
};
type PreparerDependencies = {
  load: (id: string) => Promise<PaperKnowledgeObject | undefined>;
  save?: (
    pko: PaperKnowledgeObject,
    previous?: PaperKnowledgeObject,
  ) => Promise<void>;
  fingerprint: typeof fingerprintPaperCache;
  sourceFingerprint: (item: Zotero.Item) => Promise<string | undefined>;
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
    if (previous?.title === String(item.getField("title") || "")) {
      const currentFingerprint = await dependencies.fingerprint(item);
      const cached =
        currentFingerprint !== undefined
          ? previous.cacheFingerprint === currentFingerprint
          : previous.source.kind === "abstract" &&
            previous.sourceFingerprint ===
              (await dependencies.sourceFingerprint(item));
      if (cached) {
        return {
          pko: previous,
          preview: await dependencies.compose(previous, "reading-ledger"),
        };
      }
    }
    const source = await dependencies.ingest(item);
    const pko = await dependencies.assemble(item, source, previous);
    const preview = await dependencies.compose(pko, "reading-ledger");
    await dependencies.save?.(pko, previous);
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

const persistentPreparation = {
  load: (id: string) => pkoStore.load(id),
  save: async (pko: PaperKnowledgeObject, previous?: PaperKnowledgeObject) => {
    if (!previous) return pkoStore.save(pko);
    return pkoStore
      .update(
        pko.pkoId,
        (draft) => {
          if (
            draft.sourceFingerprint !== previous.sourceFingerprint ||
            draft.itemId !== previous.itemId ||
            draft.final?.locked
          )
            throw new Error(
              "PKO changed during source refresh; reload before saving",
            );
          const revision = draft.revision;
          const durableState = {
            views: draft.views,
            candidates: draft.candidates,
            versions: draft.versions,
            reauthoringOverrides: draft.reauthoringOverrides,
            final: draft.final,
            userZoneBlockIds: draft.userZoneBlockIds,
          };
          Object.assign(draft, pko);
          draft.views = durableState.views;
          draft.candidates = durableState.candidates;
          draft.versions = durableState.versions;
          draft.reauthoringOverrides = durableState.reauthoringOverrides;
          draft.final = durableState.final;
          draft.userZoneBlockIds = durableState.userZoneBlockIds;
          draft.revision = revision;
        },
        previous.revision,
      )
      .then(() => undefined);
  },
  fingerprint: fingerprintPaperCache,
  sourceFingerprint: fingerprintAbstractSource,
  ingest: ingestPaper,
  assemble: assemblePaper,
  compose: composePaper,
};

export const preparePaperKnowledge = createPaperKnowledgePreparer(
  persistentPreparation,
);
const prepareForAnalysisIndex = createPaperKnowledgePreparer({
  ...persistentPreparation,
  ingest: (item) => ingestPaper(item, false),
});

export async function recordPaperAnalysis(
  item: Zotero.Item,
  prepared: PaperKnowledgeObject,
  outcome: AnalysisOutcome,
  binding: { sectionId?: string; skillId?: string; skillVersion?: string } = {},
) {
  if (!outcome.ok || !outcome.markdown.trim()) return undefined;
  assertAnalysisTarget(item, prepared);
  const { pko } = await prepareForAnalysisIndex(item);
  const finding = await bindPaperAnalysis(pko, prepared, outcome, binding);
  if (!finding) return undefined;
  return (await pkoStore.appendFinding(
    pko.pkoId,
    pko.sourceFingerprint,
    finding,
  ))
    ? finding
    : undefined;
}

async function enrichExistingNotes(
  item: Zotero.Item,
  pko: PaperKnowledgeObject,
  tree: ComposeTree,
) {
  const notes = extractItemData(item).notes.map((note) => ({
    title: note.title || "未命名笔记",
    kind: note.content.includes(ANALYSIS_NOTE_MARK)
      ? ("analysis" as const)
      : ("ordinary" as const),
    html: note.content,
    images: note.images,
  }));
  const blocks = { ...pko.blocks };
  const ids: string[] = [];
  for (const [index, note] of notes.entries()) {
    const id = `${pko.pkoId}:note:${index + 1}`;
    const wpsXml = htmlToWpsXml(note.html);
    const md = wpsXmlToCraftMarkdown(wpsXml);
    blocks[id] = {
      blockId: id,
      sectionId: "",
      sectionPath: "",
      kind: "paragraph",
      text: md,
      html: note.html,
      md,
      noteKind: note.kind,
      noteImages: note.images,
      label: note.title,
      owner: "source",
      sourceHash: await hashPkoText(
        JSON.stringify([note.title, note.kind, note.html]),
      ),
      stale: false,
    };
    ids.push(id);
  }
  const enriched = {
    ...tree,
    slots: tree.slots.map((slot) =>
      slot.slotId !== "user-annotations"
        ? slot
        : {
            ...slot,
            blockIds: [...ids, ...slot.blockIds],
            rendered: [
              ...ids.map(
                (id) =>
                  `#### ${blocks[id].noteKind === "analysis" ? "LLM 分析" : "普通笔记"} · ${blocks[id].label}\n\n${blocks[id].md}`,
              ),
              slot.rendered,
            ]
              .filter(Boolean)
              .join("\n\n"),
          },
    ),
  };
  const slots = await Promise.all(
    enriched.slots.map(async (slot) => {
      const { digest: _digest, ...content } = slot;
      return { ...content, digest: await hashPkoText(JSON.stringify(content)) };
    }),
  );
  const withNotes = {
    ...enriched,
    slots,
    payloadDigest: await hashPkoText(
      JSON.stringify([
        enriched.pkoId,
        enriched.specId,
        slots.map((slot) => slot.digest),
      ]),
    ),
  };
  const reading = await collectLayoutAnnotations(
    withNotes,
    { ...pko, blocks },
    extractAnnotations(item),
    getColorSemanticMap(),
  );
  return { tree: reading.tree, pko: reading.pko };
}

async function composeAnalysisDraft(
  item: Zotero.Item,
  prepared: PaperKnowledgeObject,
  outcome: AnalysisOutcome,
) {
  assertAnalysisTarget(item, prepared);
  const { pko } = await prepareReadOnlyPaperKnowledge(item);
  const finding = await bindPaperAnalysis(pko, prepared, outcome);
  if (!finding)
    throw new Error(
      "Analysis source changed or produced no preview; run again",
    );
  const draft = {
    ...pko,
    findings: { ...pko.findings, [finding.id]: finding },
  };
  return { tree: await composePaper(draft, "reading-ledger"), draft };
}

export async function composeAnalysisPreview(
  ...args: Parameters<typeof composeAnalysisDraft>
) {
  return (await composeAnalysisDraft(...args)).tree;
}

export async function prepareAnalysisDistribution(
  ...[item, prepared, outcome]: Parameters<typeof composeAnalysisDraft>
) {
  const { tree, draft } = await composeAnalysisDraft(item, prepared, outcome);
  const reading = await enrichExistingNotes(item, draft, tree);
  return {
    tree: reading.tree,
    pko: reading.pko,
    plan: layout(reading.tree, reading.pko),
  };
}

export async function prepareExistingNotesDistribution(item: Zotero.Item) {
  const { pko } = await prepareReadOnlyPaperKnowledge(item);
  const tree = await composePaper(pko, "reading-ledger");
  const reading = await enrichExistingNotes(item, pko, tree);
  return {
    tree: reading.tree,
    pko: reading.pko,
    plan: layout(reading.tree, reading.pko),
  };
}

function assertAnalysisTarget(
  item: Zotero.Item,
  prepared: PaperKnowledgeObject,
) {
  if (
    prepared.pkoId !== `${item.libraryID}:${item.key}` ||
    prepared.itemId !== item.id
  )
    throw new Error("Analysis source does not match the PKO item");
}

async function bindPaperAnalysis(
  pko: PaperKnowledgeObject,
  prepared: PaperKnowledgeObject,
  outcome: AnalysisOutcome,
  binding: { sectionId?: string; skillId?: string; skillVersion?: string } = {},
) {
  if (prepared.sourceFingerprint !== pko.sourceFingerprint) return undefined;
  const sectionId = binding.sectionId ?? "";
  const sourceHash = sectionId
    ? await sectionSourceHash(prepared, sectionId)
    : prepared.sourceFingerprint;
  if (!sourceHash) return undefined;
  const attachment = pko.attachmentId
    ? Zotero.Items.get(pko.attachmentId)
    : undefined;
  return mapAnalysisOutcome(outcome, {
    ...binding,
    sectionId,
    sourceHash,
    itemId: pko.itemId,
    attachmentId: pko.attachmentId,
    attachmentFingerprint: attachment
      ? await readAttachmentFingerprint(attachment)
      : undefined,
  });
}

export const prepareReadOnlyPaperKnowledge = createPaperKnowledgePreparer({
  load: (id) => pkoStore.readOnly(id),
  fingerprint: fingerprintPaperCache,
  sourceFingerprint: fingerprintAbstractSource,
  ingest: (item) => ingestPaper(item, false),
  assemble: assemblePaper,
  compose: composePaper,
});

/** Persist the exact tree released by the approved analysis preview, with current revision checks. */
export async function initializePersistentPaperKnowledge(
  pko: PaperKnowledgeObject,
) {
  return pkoStore.initialize(pko);
}

export async function persistApprovedComposeTree(
  id: string,
  tree: ComposeTree,
) {
  const current = await pkoStore.readOnly(id);
  if (!current || tree.pkoId !== id)
    throw new Error("Approved PKO is unavailable");
  return pkoStore.update(
    id,
    (draft) => {
      if (
        draft.pkoId !== tree.pkoId ||
        draft.sourceFingerprint !== current.sourceFingerprint
      )
        throw new Error(
          "PKO source changed before approved ComposeTree persistence",
        );
      if (draft.final?.locked)
        throw new Error("Finalized PKO must be reopened as a new version");
      draft.composeTree = JSON.parse(JSON.stringify(tree));
    },
    current.revision,
  );
}
