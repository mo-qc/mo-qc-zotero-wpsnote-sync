import { config } from "../../../package.json";
import type {
  PaperKnowledgeObject,
  PkoBlock,
  PkoFigure,
  PkoSection,
} from "../../types/pko";
import {
  findPdfAttachment,
  mineruMarkdownPath,
  readPaperBody,
} from "../analysis/paperBody";
import { parseBlocks, resolveSections } from "./structure";

export async function hashPkoText(value: string): Promise<string> {
  const crypto = globalThis.crypto ?? Zotero.getMainWindow()?.crypto;
  const digest = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(value),
  );
  return Array.from(new Uint8Array(digest), (byte) =>
    byte.toString(16).padStart(2, "0"),
  ).join("");
}

async function statFile(path: string) {
  try {
    const stat = await IOUtils.stat(path);
    return [stat.size, stat.lastModified];
  } catch (error) {
    if ((error as { name?: string })?.name === "NotFoundError")
      return undefined;
    throw error;
  }
}

export async function fingerprintPaperCache(item: Zotero.Item) {
  const pdf = findPdfAttachment(item);
  const pdfPath = await pdf?.getFilePathAsync();
  if (!pdf || !pdfPath) return undefined;
  const fullMdPath = mineruMarkdownPath(pdf.id);
  const cacheDir = PathUtils.parent(fullMdPath);
  if (!cacheDir) return undefined;
  try {
    const [pdfStat, markdown, manifest] = await Promise.all([
      statFile(pdfPath),
      statFile(fullMdPath),
      statFile(PathUtils.join(cacheDir, "manifest.json")),
    ]);
    if (!pdfStat || !markdown) return undefined;
    return await hashPkoText(
      JSON.stringify([
        pdf.id,
        pdfPath,
        pdfStat,
        fullMdPath,
        markdown,
        manifest,
      ]),
    );
  } catch {
    return undefined;
  }
}

/**
 * 摘要来源的轻量指纹：只读 PDF 元数据和条目摘要，不进入正文回退链。
 * 公式与 ingestPaper 的 sourceFingerprint 保持一致。
 */
export async function fingerprintAbstractSource(item: Zotero.Item) {
  const pdf = findPdfAttachment(item);
  const pdfPath = await pdf?.getFilePathAsync();
  const pdfStat = pdfPath
    ? await statFile(pdfPath).catch(() => undefined)
    : undefined;
  const plain = String(
    (item as any).attachmentText || item.getField?.("abstractNote") || "",
  ).trim();
  if (!plain) return undefined;
  return hashPkoText(`${pdfStat?.[0] ?? 0}:${pdfStat?.[1] ?? 0}:${plain}`);
}

export async function ingestPaper(item: Zotero.Item, allowQueue = true) {
  const pdf = findPdfAttachment(item);
  const beforeCache = await fingerprintPaperCache(item);
  const body = await readPaperBody(item, {
    includeManifest: true,
    convert:
      allowQueue &&
      Zotero.Prefs.get(`${config.prefsPrefix}.pkoAutoQueue`, true) === true,
  });
  let manifest: unknown;
  try {
    if (body.manifestText) manifest = JSON.parse(body.manifestText);
  } catch (error) {
    ztoolkit.log("PKO: invalid MinerU manifest", error);
  }
  const layout = resolveSections(body.text, manifest);
  const pdfPath = await pdf?.getFilePathAsync();
  const pdfStat = pdfPath
    ? await statFile(pdfPath).catch(() => undefined)
    : undefined;
  const sourceFingerprint = await hashPkoText(
    `${pdfStat?.[0] ?? 0}:${pdfStat?.[1] ?? 0}:${body.text}`,
  );
  const afterCache =
    body.kind === "mineru-cache" && beforeCache
      ? await fingerprintPaperCache(item)
      : undefined;
  const kind: PaperKnowledgeObject["source"]["kind"] =
    body.kind === "mineru-cache" || body.kind === "mineru-package"
      ? body.kind
      : body.kind === "pdf-text"
        ? "pdf-worker"
        : "abstract";
  const source: PaperKnowledgeObject["source"] = {
    kind,
    attachmentId: body.attachmentId ?? 0,
    cacheDir: body.markdownPath
      ? (PathUtils.parent(body.markdownPath) ?? undefined)
      : undefined,
    fullMdPath: body.markdownPath,
    manifestPath: body.manifestPath,
    zipAttachmentId: body.zipAttachmentId,
  };
  return {
    ...layout,
    source,
    sourceFingerprint,
    cacheFingerprint: beforeCache === afterCache ? afterCache : undefined,
    markdown: body.text,
    totalPages: body.pages || undefined,
    parseQueued: body.conversionQueued === true,
  };
}

async function resolveAsset(cacheDir: string | undefined, relative: unknown) {
  if (!cacheDir || typeof relative !== "string") return undefined;
  const parts = relative.split("/");
  if (
    parts.some(
      (part) =>
        !part ||
        part === ".." ||
        part === "." ||
        /[\\:]/.test(part) ||
        Array.from(part).some((char) => char.charCodeAt(0) < 32),
    )
  )
    return undefined;
  const pathApi = (
    globalThis as typeof globalThis & {
      PathUtils?: { join: (base: string, ...parts: string[]) => string };
    }
  ).PathUtils;
  const ioApi = (
    globalThis as typeof globalThis & {
      IOUtils?: { exists: (path: string) => Promise<boolean> };
    }
  ).IOUtils;
  if (!pathApi || !ioApi) return undefined;
  const path = pathApi.join(cacheDir, ...parts);
  return (await ioApi.exists(path)) ? path : undefined;
}

function blockSignature(block: PkoBlock) {
  return JSON.stringify([
    block.kind,
    block.sourceHash,
    block.page,
    block.label,
    block.caption,
    block.assetPath,
  ]);
}

export async function sectionSourceHash(
  pko: PaperKnowledgeObject,
  sectionId: string,
) {
  const section = pko.sections.find((entry) => entry.sectionId === sectionId);
  if (!section) return undefined;
  return hashPkoText(
    JSON.stringify(
      section.blockIds.map((id) => blockSignature(pko.blocks[id])),
    ),
  );
}

export async function assemblePaper(
  item: Zotero.Item,
  input: Awaited<ReturnType<typeof ingestPaper>>,
  previous?: PaperKnowledgeObject,
): Promise<PaperKnowledgeObject> {
  const pkoId = `${item.libraryID}:${item.key}`;
  if (previous && previous.pkoId !== pkoId)
    throw new Error("PKO item mismatch");
  const now = Date.now();
  const sections: PkoSection[] = [];
  const blocks: Record<string, PkoBlock> = {};
  const blockOrder: string[] = [];
  const figures: PkoFigure[] = [];
  const tables: PkoFigure[] = [];
  const unchanged = new Set<string>();
  for (const entry of input.sections) {
    const { figures: figureMeta, tables: tableMeta, ...section } = entry;
    const before = previous?.sections.find(
      (old) => old.sectionId === section.sectionId && old.path === section.path,
    );
    const blockIds: string[] = [];
    function add(block: PkoBlock) {
      blocks[block.blockId] = block;
      blockIds.push(block.blockId);
      blockOrder.push(block.blockId);
    }
    const base = {
      sectionId: section.sectionId,
      sectionPath: section.path,
      page: section.page,
      owner: "source" as const,
      stale: false,
    };
    const parsed = parseBlocks(
      input.markdown.slice(section.charStart, section.charEnd),
      section.charStart,
    );
    for (const block of parsed) {
      add({
        ...base,
        ...block,
        blockId: `${pkoId}:${section.sectionId}:${blockIds.length}`,
        text: block.md,
        sourceHash: await hashPkoText(block.md),
      });
    }
    const addResources = async (
      entries: unknown[],
      target: PkoFigure[],
      kind: "figure" | "table",
    ) => {
      for (const entry of entries) {
        if (!entry || typeof entry !== "object") continue;
        const { path, label, caption, page } = entry as Record<string, unknown>;
        if (typeof label !== "string" || typeof caption !== "string") continue;
        const assetPath = await resolveAsset(input.source.cacheDir, path);
        const blockId = `${pkoId}:${section.sectionId}:${blockIds.length}`;
        const pageNumber = typeof page === "number" ? page : section.page;
        const text = caption || label;
        add({
          ...base,
          blockId,
          kind,
          text,
          label,
          caption,
          page: pageNumber,
          assetPath,
          sourceHash: await hashPkoText(text),
        });
        target.push({
          figureId: blockId,
          label,
          caption,
          page: pageNumber,
          assetPath,
          origin: "mineru-asset",
          sectionId: section.sectionId,
          blockId,
        });
      }
    };
    const figureStart = figures.length;
    const tableStart = tables.length;
    await addResources(figureMeta, figures, "figure");
    await addResources(tableMeta, tables, "table");
    sections.push({
      ...section,
      blockIds,
      figureCount: figures.length - figureStart,
      tableCount: tables.length - tableStart,
    });
    if (!previous) continue;
    const oldSignatures: string[] = [];
    const matched = new Map<string, boolean[]>();
    for (const id of before?.blockIds ?? []) {
      const old = previous.blocks[id];
      if (!old) continue;
      const signature = blockSignature(old);
      oldSignatures.push(signature);
      const flags = matched.get(signature) ?? [];
      flags.push(old.stale);
      matched.set(signature, flags);
    }
    const signatures = blockIds.map((id) => {
      const block = blocks[id];
      const signature = blockSignature(block);
      block.stale = matched.get(signature)?.shift() ?? true;
      return signature;
    });
    if (
      before &&
      before.blockIds.length === oldSignatures.length &&
      oldSignatures.length === signatures.length &&
      signatures.every((signature, index) => signature === oldSignatures[index])
    ) {
      unchanged.add(section.sectionId);
    }
  }
  for (const id of previous?.userZoneBlockIds ?? []) {
    const block = previous?.blocks[id];
    if (block?.owner === "user") {
      if (blocks[id]) throw new Error("PKO source block overlaps user content");
      blocks[id] = block;
      blockOrder.push(id);
    }
  }
  const findings = Object.fromEntries(
    Object.entries(previous?.findings ?? {}).map(([id, finding]) => [
      id,
      (
        finding.sectionId
          ? unchanged.has(finding.sectionId)
          : previous?.sourceFingerprint === input.sourceFingerprint &&
            previous.sections.length === sections.length &&
            unchanged.size === sections.length
      )
        ? finding
        : { ...finding, stale: true },
    ]),
  );
  return {
    ...previous,
    pkoId,
    libraryID: item.libraryID,
    itemId: item.id,
    title: String(item.getField("title") || ""),
    attachmentId: input.source.attachmentId || undefined,
    source: input.source,
    sourceMode: input.sourceMode,
    parseQueued: input.parseQueued,
    sourceFingerprint: input.sourceFingerprint,
    cacheFingerprint: input.cacheFingerprint,
    totalChars: input.markdown.length,
    totalPages: input.totalPages,
    manifestVersion: input.sourceMode === "mineru" ? 3 : undefined,
    sections,
    blocks,
    blockOrder,
    figures,
    tables,
    findings,
    coveredSectionIds: (previous?.coveredSectionIds ?? []).filter((id) =>
      unchanged.has(id),
    ),
    views: previous?.views ?? {},
    candidates: previous?.candidates ?? [],
    userZoneBlockIds: previous?.userZoneBlockIds ?? [],
    versions: previous?.versions ?? [],
    createdAt: previous?.createdAt ?? now,
    updatedAt: now,
  };
}
