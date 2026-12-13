import type {
  ComposeTree,
  OriginSurface,
  PaperKnowledgeObject,
  ReauthoringCandidate,
} from "../../types/pko";
import { hashPkoText } from "./ingest";
import { pkoStore, type PkoStore } from "./store";

export interface CandidateDecision {
  id: string;
  decision: Exclude<ReauthoringCandidate["decision"], "pending">;
  origin?: OriginSurface;
  slotId?: string;
}

export function archiveVersion(
  pko: PaperKnowledgeObject,
  reason: "new-version" | "finalized" | "craft-ai" | "wps-ai" | "manual",
  candidate?: ReauthoringCandidate,
) {
  const version =
    Math.max(0, ...pko.versions.map((entry) => entry.version)) + 1;
  pko.versions.push({
    version,
    createdAt: Date.now(),
    reason,
    ...(candidate
      ? {
          originSurface: candidate.selectedOrigin,
          originAuthor: candidate.modifiedBy,
          surface: candidate.surface,
        }
      : {}),
    composeDigest: pko.composeTree?.payloadDigest ?? "",
    snapshot: JSON.parse(
      JSON.stringify({
        sourceFingerprint: pko.sourceFingerprint,
        composeTree: pko.composeTree,
        blocks: pko.blocks,
        blockOrder: pko.blockOrder,
        candidates: pko.candidates,
        reauthoringOverrides: pko.reauthoringOverrides ?? [],
        final: pko.final,
      }),
    ),
  });
  return version;
}

export async function refreshComposeDigest(tree: ComposeTree) {
  for (const slot of tree.slots) {
    const { digest: _digest, ...body } = slot;
    slot.digest = await hashPkoText(JSON.stringify(body));
  }
  tree.payloadDigest = await hashPkoText(
    JSON.stringify([
      tree.pkoId,
      tree.specId,
      tree.unprocessed,
      tree.findingStates,
      tree.quoteCitations,
      tree.slots.map((slot) => slot.digest),
    ]),
  );
  delete tree.commitDigest;
  delete tree.approvedAt;
}

/** The store commits the whole explicit selection or none of it. No remote writes. */
export async function applyCandidateDecisions(
  id: string,
  revision: number,
  decisions: readonly CandidateDecision[],
  store: PkoStore = pkoStore,
  signal?: AbortSignal,
) {
  if (
    !decisions.length ||
    new Set(decisions.map((entry) => entry.id)).size !== decisions.length
  )
    throw new Error("Select distinct candidates explicitly");
  return store.update(
    id,
    async (pko) => {
      if (signal?.aborted) return false;
      if (pko.final?.locked)
        throw new Error(
          "Create a new version before editing a finalized draft",
        );
      const tree = pko.composeTree;
      const touched = new Set<string>();
      const prepared: Array<{
        input: CandidateDecision;
        candidate: ReauthoringCandidate;
        slotId?: string;
      }> = [];
      for (const input of decisions) {
        const candidate = pko.candidates.find((entry) => entry.id === input.id);
        if (!candidate || candidate.decision !== "pending")
          throw new Error("Candidate changed; reload");
        if (!["adopt", "keep", "new-version", "skip"].includes(input.decision))
          throw new Error("Invalid decision");
        if (input.decision === "adopt" || input.decision === "new-version") {
          if (
            !input.origin ||
            !["craft-ai", "wps-ai", "manual", "zotero", "agent"].includes(
              input.origin,
            )
          )
            throw new Error("Choose the candidate source explicitly");
          if (
            !tree ||
            !candidate.blockId ||
            pko.userZoneBlockIds.includes(candidate.blockId)
          )
            throw new Error("Candidate has no editable synchronized block");
          const block = pko.blocks[candidate.blockId];
          if (!block || block.owner !== "source")
            throw new Error("Candidate must map to an unchanged source block");
          const slots = tree.slots.filter(
            (slot) =>
              slot.blockIds.includes(candidate.blockId!) &&
              (!input.slotId || slot.slotId === input.slotId),
          );
          if (
            !block ||
            !slots.length ||
            slots.some((slot) => slot.owner === "user")
          )
            throw new Error("Choose an unprotected target slot");
          const slot =
            slots.find((entry) => entry.slotId === input.slotId) ?? slots[0];
          if (slots.length > 1 && !input.slotId)
            throw new Error("Choose the target slot explicitly");
          if (
            input.decision === "adopt" &&
            touched.has(`${candidate.blockId}:${slot.slotId}`)
          )
            throw new Error(
              "Conflicting decisions for the same block and slot",
            );
          const before = candidate.beforeText;
          if (
            before === undefined ||
            (await hashPkoText(before)) !== candidate.beforeHash ||
            (await hashPkoText(candidate.afterText)) !== candidate.afterHash
          )
            throw new Error("Candidate baseline is invalid");
          const expectedBlockText = block.md ?? block.text;
          if (
            !before ||
            before !== expectedBlockText ||
            (await hashPkoText(expectedBlockText)) !== candidate.beforeHash
          )
            throw new Error(
              "Candidate does not match the exact source block; reload instead of guessing",
            );
          if (input.decision === "adopt") {
            const overrides = pko.reauthoringOverrides ?? [];
            const existingOverride = overrides.find(
              (entry) =>
                entry.blockId === block.blockId && entry.slotId === slot.slotId,
            );
            if (existingOverride)
              throw new Error(
                "This source block already has an adopted override",
              );
            touched.add(`${candidate.blockId}:${slot.slotId}`);
          }
          prepared.push({ input, candidate, slotId: slot.slotId });
        } else {
          prepared.push({ input, candidate });
        }
      }
      const versionedCandidates = prepared.filter(
        ({ input }) => input.decision === "new-version",
      );
      const versionSnapshots = new Map<
        string,
        PaperKnowledgeObject["versions"][number]["snapshot"]
      >();
      for (const { input, candidate } of versionedCandidates) {
        const archivedCandidate = {
          ...candidate,
          selectedOrigin: input.origin,
          decision: "new-version" as const,
        };
        versionSnapshots.set(
          candidate.id,
          JSON.parse(
            JSON.stringify({
              composeTree: pko.composeTree,
              blocks: pko.blocks,
              blockOrder: pko.blockOrder,
              candidates: [archivedCandidate],
              reauthoringOverrides: pko.reauthoringOverrides ?? [],
              final: pko.final,
            }),
          ),
        );
      }
      if (prepared.some(({ input }) => input.decision === "adopt"))
        archiveVersion(pko, "new-version");
      for (const { input, candidate, slotId } of prepared) {
        if (input.decision === "new-version") {
          const reason =
            input.origin === "manual"
              ? "manual"
              : input.origin === "craft-ai"
                ? "craft-ai"
                : input.origin === "wps-ai"
                  ? "wps-ai"
                  : "new-version";
          const snapshot = versionSnapshots.get(candidate.id)!;
          const version =
            Math.max(0, ...pko.versions.map((entry) => entry.version)) + 1;
          pko.versions.push({
            version,
            createdAt: Date.now(),
            reason,
            originSurface: input.origin,
            originAuthor: candidate.modifiedBy,
            composeDigest: tree?.payloadDigest ?? "",
            surface: candidate.surface,
            snapshot,
          });
        }
        if (input.decision === "adopt") {
          const overrides =
            pko.reauthoringOverrides ?? (pko.reauthoringOverrides = []);
          overrides.push({
            candidateId: candidate.id,
            blockId: candidate.blockId!,
            slotId: slotId!,
            origin: input.origin!,
            text: candidate.afterText,
            digest: candidate.afterHash,
          });
          candidate.selectedOrigin = input.origin;
          candidate.decision = "adopt";
          candidate.adoptedAs = slotId;
        }
        // 所有显式决策（含 new-version）都要落定状态，否则候选永远停在 pending
        candidate.decision = input.decision;
      }
      if (tree && touched.size) await refreshComposeDigest(tree);
      if (signal?.aborted) return false;
    },
    revision,
  );
}

export function canRestoreVersion(
  pko: PaperKnowledgeObject,
  version: PaperKnowledgeObject["versions"][number],
) {
  const snapshot = version.snapshot;
  const tree = snapshot?.composeTree;
  if (
    version.reason !== "finalized" ||
    !snapshot?.sourceFingerprint ||
    snapshot.sourceFingerprint !== pko.sourceFingerprint ||
    !tree ||
    tree.pkoId !== pko.pkoId ||
    !version.composeDigest ||
    tree.payloadDigest !== version.composeDigest
  )
    return false;
  const isProtected = (slot: ComposeTree["slots"][number]) =>
    slot.owner === "user" ||
    slot.blockIds.some((id) => pko.userZoneBlockIds.includes(id));
  return (
    JSON.stringify(tree.slots.filter(isProtected)) ===
      JSON.stringify((pko.composeTree?.slots ?? []).filter(isProtected)) &&
    tree.slots.every((slot) =>
      slot.blockIds.every((id) => {
        const current = pko.blocks[id];
        const archived = snapshot.blocks[id];
        return (
          !!current &&
          !!archived &&
          JSON.stringify(current) === JSON.stringify(archived)
        );
      }),
    ) &&
    // A restore must not silently undo a newer adoption or resurrect an override.
    JSON.stringify(snapshot.reauthoringOverrides ?? []) ===
      JSON.stringify(pko.reauthoringOverrides ?? [])
  );
}

/** Restore an approved tree as a new local draft, never an approval. */
export function restoreDraftVersion(
  id: string,
  revision: number,
  version: number,
  store: PkoStore = pkoStore,
) {
  return store.update(
    id,
    async (pko) => {
      const entry = pko.versions.find(
        (candidate) => candidate.version === version,
      );
      if (!entry || !canRestoreVersion(pko, entry))
        throw new Error(
          "Historical version is incompatible with the current draft",
        );
      const tree: ComposeTree = JSON.parse(
        JSON.stringify(entry.snapshot!.composeTree),
      );
      await refreshComposeDigest(tree);
      archiveVersion(pko, "new-version");
      pko.composeTree = tree;
      delete pko.final;
    },
    revision,
  );
}

export function startNewVersion(
  id: string,
  revision: number,
  store: PkoStore = pkoStore,
) {
  return store.update(
    id,
    (pko) => {
      archiveVersion(pko, "new-version");
      delete pko.final;
      if (pko.composeTree) {
        delete pko.composeTree.commitDigest;
        delete pko.composeTree.approvedAt;
      }
    },
    revision,
  );
}
