import { normalizeCraftMarkdownForWrite } from "../utils/craftMarkdown";
import { isMineruPackage, mineruMarkdownPath } from "./analysis/paperBody";
import { markdownToWpsXml } from "../utils/markdown";
import {
  getAllMappings,
  mappingKeyFor,
  type MappingTarget,
} from "./syncMapping";
import { PARTITION_PHRASE } from "../utils/partition";

const textLimit = 4 * 1024 * 1024;
const imageLimit = 8 * 1024 * 1024;
const totalImageLimit = 64 * 1024 * 1024;

export interface PaperSource {
  key: string;
  label: string;
  kind: "cache" | "zip" | "attachment";
  path: string;
  entry?: string;
}

export type PaperImage = {
  bytes: Uint8Array;
  mime: string;
  extension: string;
  alt: string;
};

export type PaperPart = { markdown: string } | { image: PaperImage };

export interface SyncPaper {
  parts: PaperPart[];
  key: string;
  digest: string;
  missing: number;
  images: number;
  availableImages: string[];
}

interface SourceMetadata {
  kind?: string;
  parentItemKey?: string;
  attachmentKey?: string;
  sourceAttachmentKey?: string;
}

function parseMetadata(text: string | undefined): SourceMetadata | undefined {
  try {
    return text ? JSON.parse(text) : undefined;
  } catch {
    return undefined;
  }
}

function openZip(path: string) {
  const zip = Components.classes[
    "@mozilla.org/libjar/zip-reader;1"
  ].createInstance(Components.interfaces.nsIZipReader);
  zip.open(Zotero.File.pathToFile(path));
  return zip;
}

function zipBytes(zip: ReturnType<typeof openZip>, name: string, max: number) {
  if (!zip.hasEntry(name) || zip.getEntry(name).realSize > max)
    return undefined;
  const stream = zip.getInputStream(name);
  try {
    const input = Components.classes[
      "@mozilla.org/binaryinputstream;1"
    ].createInstance(Components.interfaces.nsIBinaryInputStream);
    input.setInputStream(stream);
    return Uint8Array.from(input.readByteArray(stream.available()));
  } finally {
    stream.close();
  }
}

function zipMetadata(zip: ReturnType<typeof openZip>, name: string) {
  const bytes = zipBytes(zip, name, 64 * 1024);
  return parseMetadata(bytes && new TextDecoder().decode(bytes));
}

function findZipSources(
  path: string,
  itemKey: string,
  pdfs: Map<string, Zotero.Item>,
): PaperSource[] {
  const zip = openZip(path);
  try {
    const entries = zip.findEntries("*full.md");
    const matches: PaperSource[] = [];
    while (entries.hasMore()) {
      const entry = entries.getNext();
      if (
        !/^(?:[\w.-]+\/)?full\.md$/.test(entry) ||
        /^(?:\.|\.\.)\//.test(entry)
      )
        continue;
      const prefix = entry.slice(0, -"full.md".length);
      const metadata =
        zipMetadata(zip, prefix + "_llm_sync.json") ??
        zipMetadata(zip, prefix + "_llm_source.json");
      if (
        metadata?.parentItemKey !== itemKey ||
        ![
          "llm-for-zotero/mineru-cache",
          "llm-for-zotero/mineru-cache-source",
        ].includes(metadata.kind || "")
      )
        continue;
      const pdf = pdfs.get(
        metadata.sourceAttachmentKey || metadata.attachmentKey || "",
      );
      if (pdf)
        matches.push({
          key: pdf.key,
          label: pdf.attachmentFilename || pdf.key,
          kind: "zip",
          path,
          entry,
        });
    }
    return matches;
  } finally {
    zip.close();
  }
}

export async function findPaperSources(
  item: Zotero.Item,
): Promise<PaperSource[]> {
  const attachments = (item.getAttachments?.() || [])
    .map((id) => Zotero.Items.get(id))
    .filter((item): item is Zotero.Item => !!item);
  const pdfs = new Map(
    attachments.filter((a) => a.isPDFAttachment?.()).map((a) => [a.key, a]),
  );
  const cached: PaperSource[] = [];
  const packaged: PaperSource[] = [];
  for (const [key, pdf] of pdfs) {
    const path = mineruMarkdownPath(pdf.id);
    try {
      const metadata = parseMetadata(
        await IOUtils.readUTF8(
          PathUtils.join(PathUtils.parent(path)!, "_llm_source.json"),
        ),
      );
      if (
        metadata?.attachmentKey === key &&
        metadata.parentItemKey === item.key &&
        (await IOUtils.exists(path))
      ) {
        cached.push({
          key,
          path,
          kind: "cache",
          label: pdf.attachmentFilename || key,
        });
      }
    } catch {
      // Missing cache is normal on a second device.
    }
  }
  for (const attachment of attachments) {
    const zip = isMineruPackage(attachment);
    if (!zip && !/\.md$/i.test(attachment.attachmentFilename || "")) continue;
    try {
      const path = await attachment.getFilePathAsync();
      if (!path) continue;
      if (zip) packaged.push(...findZipSources(path, item.key, pdfs));
      else
        cached.push({
          key: attachment.key,
          path,
          kind: "attachment",
          label: attachment.attachmentFilename || attachment.key,
        });
    } catch {
      // Discovery should still list other readable sources.
    }
  }
  return [...cached, ...packaged];
}

export function localImageParts(url: string): string[] | undefined {
  try {
    const parts = decodeURIComponent(url.replace(/^<|>$/g, ""))
      .replace(/^\.\//, "")
      .split("/");
    return parts.every(
      (part) =>
        part &&
        part !== "." &&
        part !== ".." &&
        !/[\\:?#]/.test(part) &&
        Array.from(part).every((char) => char.charCodeAt(0) >= 32),
    )
      ? parts
      : undefined;
  } catch {
    return undefined;
  }
}

function detectImage(bytes: Uint8Array) {
  if (
    bytes[0] === 0x89 &&
    bytes[1] === 0x50 &&
    bytes[2] === 0x4e &&
    bytes[3] === 0x47
  )
    return { mime: "image/png", extension: "png" };
  if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff)
    return { mime: "image/jpeg", extension: "jpg" };
  if (
    String.fromCharCode(...bytes.subarray(0, 4)) === "RIFF" &&
    String.fromCharCode(...bytes.subarray(8, 12)) === "WEBP"
  )
    return { mime: "image/webp", extension: "webp" };
  return undefined;
}

async function readBoundedFile(path: string, max: number) {
  const stat = await IOUtils.stat(path);
  if (stat.type !== "regular" || (stat.size ?? Infinity) > max)
    return undefined;
  const bytes = await IOUtils.read(path, { maxBytes: max + 1 });
  return bytes.byteLength <= max ? bytes : undefined;
}

async function readRelativeImage(root: string, parts: string[]) {
  let path = root;
  for (const part of parts) {
    path = PathUtils.join(path, part);
    if (Zotero.File.pathToFile(path).isSymlink()) return undefined;
  }
  return readBoundedFile(path, imageLimit);
}

export async function splitPaperImages(
  markdown: string,
  readImage: (parts: string[]) => Promise<Uint8Array | undefined>,
): Promise<Omit<SyncPaper, "key" | "digest">> {
  const parts: PaperPart[] = [];
  let pending: string[] = [];
  let missing = 0;
  let images = 0;
  let totalBytes = 0;
  const availableImages = new Set<string>();
  let fence = "";
  const flush = () => {
    const text = pending.join("\n").trim();
    if (text) parts.push({ markdown: text });
    pending = [];
  };
  const lines = markdown.split(/\r?\n/);
  const definition = /^ {0,3}\[([^\]]+)\]:\s*(<[^>]+>|\S+)/;
  const referenceKey = (value: string) =>
    value.trim().replace(/\s+/g, " ").toLowerCase();
  const references = new Map<string, string>();
  const literal = lines.map((line) => {
    const marker = /^ {0,3}(`{3,}|~{3,})(.*)$/.exec(line);
    if (marker) {
      if (!fence) fence = marker[1];
      else if (marker[1].startsWith(fence) && !marker[2].trim()) fence = "";
      return true;
    }
    return !!fence;
  });
  for (const [index, line] of lines.entries()) {
    const ref = !literal[index] && definition.exec(line);
    if (ref && !references.has(referenceKey(ref[1])))
      references.set(referenceKey(ref[1]), ref[2]);
  }
  const imagePattern =
    /(?<ticks>`+)(?!`)[\s\S]*?(?<!`)\k<ticks>(?!`)|(?<![\\])!\[(?<alt>[^\]]*)\](?:\(\s*(?<path><[^>]+>|(?:[^()\s]|\([^()]*\))+)(?:\s+["'][^"']*["'])?\s*\)|\[(?<ref>[^\]]*)\])?|<img\b[^>]*>/gi;

  const imageReferences = new Set<string>();
  const textReferences = new Set<string>();
  for (const [index, line] of lines.entries()) {
    if (literal[index] || definition.test(line)) continue;
    const prose = line.replace(imagePattern, (...args) => {
      const groups = args.at(-1) as {
        alt?: string;
        ref?: string;
        path?: string;
      };
      if (groups.alt !== undefined && !groups.path) {
        const key = referenceKey(groups.ref || groups.alt);
        if (references.has(key)) imageReferences.add(key);
      }
      return "";
    });
    for (const link of prose.matchAll(/\[([^\]]+)\](?:\[([^\]]*)\])?(?!\()/g))
      textReferences.add(referenceKey(link[2] || link[1]));
  }
  for (const [index, line] of lines.entries()) {
    if (literal[index]) {
      pending.push(line);
      continue;
    }
    const definitionMatch = definition.exec(line);
    if (definitionMatch) {
      const key = referenceKey(definitionMatch[1]);
      if (!imageReferences.has(key) || textReferences.has(key))
        pending.push(line);
      continue;
    }
    let position = 0;
    for (const match of line.matchAll(imagePattern)) {
      if (match.groups?.ticks) continue;
      const alt =
        match.groups?.alt ??
        /\balt\s*=\s*["']([^"']*)["']/i.exec(match[0])?.[1] ??
        "";
      const src = /\bsrc\s*=\s*["']([^"']+)["']/i.exec(match[0])?.[1];
      const lookup = references.get(referenceKey(match.groups?.ref || alt));
      if (
        !match.groups?.path &&
        match.groups?.ref === undefined &&
        !lookup &&
        !/^<img\b/i.test(match[0])
      )
        continue;
      const before = line.slice(position, match.index);
      if (before.trim()) pending.push(before);
      position = match.index + match[0].length;
      const local = localImageParts(match.groups?.path ?? src ?? lookup ?? "");
      const bytes = local && (await readImage(local).catch(() => undefined));
      const type = bytes && detectImage(bytes);
      if (!bytes || !type || totalBytes + bytes.length > totalImageLimit) {
        missing++;
        pending.push(
          alt ? "[图片不可用] " + alt.replace(/[<>]/g, "") : "[图片不可用]",
        );
        continue;
      }
      flush();
      totalBytes += bytes.byteLength;
      images++;
      availableImages.add(local!.join("/"));
      parts.push({ image: { bytes, ...type, alt } });
    }
    pending.push(line.slice(position));
  }
  flush();
  return { parts, missing, images, availableImages: [...availableImages] };
}

async function digest(bytes: Uint8Array) {
  const crypto = globalThis.crypto ?? Zotero.getMainWindow()?.crypto;
  const sum = await crypto.subtle.digest("SHA-256", Uint8Array.from(bytes));
  return Array.from(new Uint8Array(sum), (byte) =>
    byte.toString(16).padStart(2, "0"),
  ).join("");
}

export async function readSyncPaper(source: PaperSource): Promise<SyncPaper> {
  const zip = source.kind === "zip" ? openZip(source.path) : undefined;
  try {
    const bytes = zip
      ? zipBytes(zip, source.entry!, textLimit)
      : await readBoundedFile(source.path, textLimit);
    const markdown =
      bytes && new TextDecoder("utf-8", { fatal: true }).decode(bytes);
    if (!markdown?.trim() || markdown.includes(PARTITION_PHRASE))
      throw new Error("文献原文为空、超出限制或包含同步分隔标记");
    const prefix = source.entry?.slice(0, -"full.md".length) ?? "";
    const parsed = await splitPaperImages(markdown, async (parts) =>
      zip
        ? zipBytes(zip, prefix + parts.join("/"), imageLimit)
        : readRelativeImage(PathUtils.parent(source.path)!, parts),
    );
    const images = await Promise.all(
      parsed.parts.flatMap((part) =>
        "image" in part ? [digest(part.image.bytes)] : [],
      ),
    );
    const fingerprint = await digest(
      new TextEncoder().encode(
        JSON.stringify([source.key, markdown, images, parsed.missing]),
      ),
    );
    return { ...parsed, key: source.key, digest: fingerprint };
  } finally {
    zip?.close();
  }
}

/** Use the same cache/package fallback when previewing and writing. */
export async function readBestPaper(
  sources: PaperSource[],
  key: string,
): Promise<SyncPaper | undefined> {
  let incomplete: SyncPaper | undefined;
  for (const source of sources.filter((source) => source.key === key)) {
    try {
      const paper = await readSyncPaper(source);
      if (!paper.missing) return paper;
      if (!incomplete || paper.missing < incomplete.missing) incomplete = paper;
    } catch {
      // A sibling cache or package may still be readable.
    }
  }
  return incomplete;
}

export function wouldLosePaperImages(
  prior: string | null | undefined,
  knownImages: readonly string[] | undefined,
  paper: Pick<SyncPaper, "key" | "missing" | "availableImages"> | undefined,
) {
  if (!prior) return false;
  if (!paper) return true;
  if (!paper.missing) return false;
  if (prior !== paper.key || !knownImages) return true;
  const available = new Set(paper.availableImages);
  return knownImages.some((image) => !available.has(image));
}

export async function prepareSyncPaper(
  item: Zotero.Item,
  target: MappingTarget,
  enabled: boolean,
  requested?: string | null,
): Promise<{
  paper?: SyncPaper;
  selection?: string | null;
  warning?: string;
  blocked?: string;
}> {
  const mapping = getAllMappings()[mappingKeyFor(item)];
  const prior = mapping?.paperSources?.[target];
  const desired = requested === undefined ? prior : requested;
  if (desired === null) return { selection: null };
  if (desired === undefined && !enabled) return {};
  const sources = await findPaperSources(item);
  const distinct = [
    ...new Map(sources.map((source) => [source.key, source])).values(),
  ];
  const key =
    desired ??
    (distinct.length === 1 && distinct[0].kind !== "attachment"
      ? distinct[0].key
      : undefined);
  const paper = key ? await readBestPaper(sources, key) : undefined;
  if (wouldLosePaperImages(prior, mapping?.paperMedia?.[target], paper))
    return {
      blocked: "已同步的文献原文或配图暂时无法完整读取，远端正文已保留。",
    };
  if (paper)
    return {
      paper,
      selection: paper.key,
      ...(paper.missing
        ? {
            warning:
              "文献原文有 " +
              paper.missing +
              " 张图片无法读取，已同步可用内容。",
          }
        : {}),
    };
  return {
    warning:
      distinct.length > 1 || distinct[0]?.kind === "attachment"
        ? "文献原文需要选择来源，请使用「选择文献原文并同步」。"
        : "没有可读取的文献原文，本次同步其余内容。",
  };
}

export function formatPaperText(text: string, target: MappingTarget) {
  return target === "craft"
    ? text
    : markdownToWpsXml(normalizeCraftMarkdownForWrite(text), true);
}

export function wpsImageSource(image: PaperImage) {
  let binary = "";
  for (let start = 0; start < image.bytes.length; start += 8192)
    binary += String.fromCharCode(...image.bytes.subarray(start, start + 8192));
  return "data:" + image.mime + ";base64," + btoa(binary);
}

export function paperHeading(target: MappingTarget) {
  const text = Zotero.locale?.startsWith("zh") ? "文献原文" : "Full text";
  return target === "craft" ? "## " + text : "<h2>" + text + "</h2>";
}
