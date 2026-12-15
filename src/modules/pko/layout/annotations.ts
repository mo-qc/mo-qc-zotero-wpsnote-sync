import type {
  ComposeTree,
  PaperKnowledgeObject,
  PkoBlock,
} from "../../../types/pko";
import type {
  ZoteroAnnotation,
  ZoteroItemData,
  ZoteroNote,
} from "../../../utils/xmlBuilder";
import { htmlToWpsXml } from "../../../utils/htmlToWps";
import { wpsXmlToCraftMarkdown } from "../../../utils/craftMarkdown";
import { hashPkoText } from "../ingest";

/** Ephemeral presentation inputs; never mutate the cached PKO or approval tree. */
export async function collectLayoutAnnotations(
  tree: ComposeTree,
  pko: PaperKnowledgeObject,
  annotations: readonly ZoteroAnnotation[],
  colorSemantics: Record<string, string> = {},
) {
  const blocks = { ...pko.blocks };
  const ids: string[] = [];
  const refreshedIds: string[] = [];
  const protectedIds = new Set(pko.userZoneBlockIds);
  for (const annotation of annotations) {
    if (!/^[a-z0-9]{8}$/i.test(annotation.key)) continue;
    const blockId = `${pko.pkoId}:annotation:${annotation.key}`;
    if (protectedIds.has(blockId)) continue;
    const shade = annotation.color?.trim().toLowerCase() ?? "";
    const annotationColor = /^#[0-9a-f]{6}$/.test(shade) ? shade : undefined;
    const fields = {
      annotationColor,
      annotationGroup: annotationColor
        ? colorSemantics[annotationColor]?.trim()
        : undefined,
      text: annotation.text,
      annotationComment: annotation.comment,
      annotationType: annotation.type,
      annotationKey: annotation.key,
      annotationTags: [...annotation.tags],
      annotationPdfAnchor: annotation.pdfAnchor && { ...annotation.pdfAnchor },
      pageLabel: annotation.pageLabel,
    };
    const block: PkoBlock = {
      ...fields,
      blockId,
      sectionId: "",
      sectionPath: "",
      kind: "annotation",
      owner: "source",
      stale: false,
      sourceHash: await hashPkoText(JSON.stringify(fields)),
    };
    const previous = blocks[blockId];
    if (!previous || previous.sourceHash !== block.sourceHash) {
      blocks[blockId] = block;
      ids.push(blockId);
    }
    refreshedIds.push(blockId);
  }
  let annotationsChanged = ids.length > 0;
  const slots = await Promise.all(
    tree.slots.map(async (slot) => {
      if (slot.slotId !== "user-annotations") return slot;
      const isRefreshable = (id: string) =>
        id.startsWith(`${pko.pkoId}:annotation:`) && !protectedIds.has(id);
      const previousAnnotationIds = slot.blockIds.filter(isRefreshable);
      const preservedIds = slot.blockIds.filter((id) => !isRefreshable(id));
      const nextIds = [...preservedIds, ...refreshedIds];
      const listChanged =
        previousAnnotationIds.length !== refreshedIds.length ||
        previousAnnotationIds.some((id, index) => id !== refreshedIds[index]);
      if (!listChanged && ids.length === 0) return slot;
      annotationsChanged ||= listChanged;
      return {
        ...slot,
        blockIds: nextIds,
        digest: await hashPkoText(
          JSON.stringify([
            slot.digest,
            nextIds.map((id) => [id, blocks[id]?.sourceHash ?? null]),
          ]),
        ),
      };
    }),
  );
  const renderedSlots = await Promise.all(
    slots.map(async (slot) => {
      if (slot.slotId !== "user-annotations") return slot;
      const selected = slot.blockIds.flatMap((id) => {
        const block = blocks[id];
        return block && !block.stale ? [block] : [];
      });
      const rendered = selected
        .map((block) => {
          const parts = [block.md ?? block.text];
          if (block.noteKind) {
            const kind =
              block.noteKind === "analysis" ? "LLM 分析" : "普通笔记";
            parts.unshift(`#### ${kind} · ${block.label || "未命名笔记"}\n`);
          }
          if (block.annotationComment?.trim())
            parts.push(`💬 ${block.annotationComment.trim()}`);
          const metadata = [
            block.pageLabel?.trim() ? `第 ${block.pageLabel.trim()} 页` : "",
            block.annotationType?.trim() ?? "",
            ...(block.annotationTags ?? [])
              .map((tag) => tag.trim())
              .filter(Boolean),
          ].filter(Boolean);
          if (metadata.length) parts.push(`📄 ${metadata.join(" · ")}`);
          return parts.filter(Boolean).join("\n");
        })
        .join("\n\n");
      if (rendered === slot.rendered) return slot;
      const { digest: _digest, ...content } = slot;
      const updated = { ...content, rendered };
      const digest = await hashPkoText(JSON.stringify(updated));
      annotationsChanged = true;
      return { ...updated, digest };
    }),
  );
  const { commitDigest: _commit, approvedAt: _approved, ...draft } = tree;
  return {
    pko: { ...pko, blocks },
    tree: {
      ...draft,
      slots: renderedSlots,
      payloadDigest: annotationsChanged
        ? await hashPkoText(
            JSON.stringify([
              tree.payloadDigest,
              renderedSlots.map((slot) => slot.digest),
            ]),
          )
        : tree.payloadDigest,
    },
  };
}
