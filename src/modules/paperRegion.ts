import { computeContentHash } from "../utils/contentHash";
import type { PaperImage } from "./syncPaper";

export type RegionPart<Image = PaperImage> =
  | { text: string }
  | { image: Image };
type Block = { id: string };
type Snapshot = [id: string, fingerprint: string];

export interface PaperRegionProgress {
  markerId: string;
  old: Snapshot[];
  written: Snapshot[];
  next: number;
  cleaning?: boolean;
  acknowledgedImageId?: string;
}

export interface PaperRegionWriter<B extends Block, Image = PaperImage> {
  read(): Promise<B[]>;
  isMarker(block: B): boolean;
  fingerprint(block: B): string;
  matchesText(text: string, blocks: B[]): boolean;
  isImage(block: B): boolean;
  insertText(text: string, markerId: string): Promise<unknown>;
  insertImage(image: Image, markerId: string): Promise<string | undefined>;
  remove(ids: string[]): Promise<unknown>;
}

export async function replacePaperRegion<B extends Block, Image>(
  writer: PaperRegionWriter<B, Image>,
  parts: RegionPart<Image>[],
  markerId: string,
  progress: PaperRegionProgress | undefined,
  save: (value: PaperRegionProgress) => void,
  beforeWrite: () => Promise<void>,
  authorize: (old: B[]) => Promise<void>,
) {
  const conflict = () => new Error("文献原文写入待核对，已保留远端内容。");
  const snapshot = (blocks: B[]): Snapshot[] =>
    blocks.map((block) => [block.id, writer.fingerprint(block)]);
  const same = (left: Snapshot[], right: Snapshot[]) =>
    JSON.stringify(left) === JSON.stringify(right);
  const read = async () => {
    const all = await writer.read();
    const index = all.findIndex((block) => block.id === markerId);
    if (
      index < 0 ||
      !writer.isMarker(all[index]) ||
      all.filter(writer.isMarker).length !== 1 ||
      new Set(all.map((block) => block.id)).size !== all.length
    )
      throw conflict();
    return all.slice(0, index);
  };
  const initial = await read();
  if (!progress) {
    await authorize(initial);
    progress = { markerId, old: snapshot(initial), written: [], next: 0 };
    save(progress);
  }
  if (progress.markerId !== markerId || progress.next > parts.length)
    throw conflict();

  for (let index = progress.next; index < parts.length; index++) {
    const expected = [...progress.old, ...progress.written];
    const blockPart = parts[index];
    let remote = await read();
    if (!same(snapshot(remote.slice(0, expected.length)), expected))
      throw conflict();
    let added = remote.slice(expected.length);
    let imageId: string | undefined = progress.acknowledgedImageId;
    let imageAcknowledged = Boolean(imageId);
    if (!added.length) {
      if (imageAcknowledged) throw conflict();
      await beforeWrite();
      if (!same(snapshot(await read()), expected)) throw conflict();
      if ("text" in blockPart)
        await writer.insertText(blockPart.text, markerId);
      else {
        imageId = await writer.insertImage(blockPart.image, markerId);
        imageAcknowledged = true;
        if (imageId) {
          progress = { ...progress, acknowledgedImageId: imageId };
          save(progress);
        }
      }
      remote = await read();
      if (!same(snapshot(remote.slice(0, expected.length)), expected))
        throw conflict();
      added = remote.slice(expected.length);
    }
    const verified =
      "text" in blockPart
        ? added.length > 0 && writer.matchesText(blockPart.text, added)
        : added.length === 1 &&
          imageAcknowledged &&
          (!imageId || imageId === added[0].id) &&
          writer.isImage(added[0]);
    if (!verified) throw conflict();
    progress = {
      ...progress,
      written: [...progress.written, ...snapshot(added)],
      next: index + 1,
      acknowledgedImageId: undefined,
    };
    save(progress);
  }

  const oldIds = new Set(progress.old.map(([id]) => id));
  const check = async () => {
    const blocks = await read();
    const current = snapshot(blocks);
    const retained = new Set(current.map(([id]) => id));
    const old = progress!.old.filter(
      ([id]) => !progress!.cleaning || retained.has(id),
    );
    if (!same(current, [...old, ...progress!.written])) throw conflict();
    return {
      blocks,
      remaining: current.filter(([id]) => oldIds.has(id)).map(([id]) => id),
    };
  };

  let verified = await check();
  if (!progress.cleaning) {
    progress = { ...progress, cleaning: true };
    save(progress);
  }
  while (verified.remaining.length) {
    await beforeWrite();
    const batch = (await check()).remaining.slice(0, 50);
    if (batch.length) await writer.remove(batch);
    verified = await check();
    if (batch.some((id) => verified.remaining.includes(id))) throw conflict();
  }
  return verified.blocks;
}

export function wpsRegionBlocks(xml: string) {
  const parser = new DOMParser();
  const root = parser.parseFromString(
    "<zws-root>" + xml + "</zws-root>",
    "text/xml",
  ).documentElement;
  if (root?.localName !== "zws-root") throw new Error("WPS 回读 XML 无法解析");
  return Array.from(root.children).map((node) => ({
    id: node.getAttribute("id") || "",
    node,
  }));
}

function xmlShape(node: Element): unknown {
  const attrs = [
    "formula",
    "href",
    "listType",
    "lang",
    "colspan",
    "rowspan",
  ].map((name) => node.getAttribute(name) ?? "");
  const inline = (child: Node): unknown[] => {
    if (child.nodeType !== 1) return [child.textContent || ""];
    const element = child as Element;
    if (
      element.localName === "tag" ||
      (element.localName === "a" &&
        /^zotero:/i.test(element.getAttribute("href") || ""))
    )
      return Array.from(element.childNodes).flatMap((node) =>
        node ? inline(node) : [],
      );
    return [xmlShape(element)];
  };
  const content: unknown[] = [];
  for (const child of Array.from(node.childNodes).flatMap((node) =>
    node ? inline(node) : [],
  )) {
    const previous = content.at(-1);
    if (typeof child === "string" && typeof previous === "string")
      content[content.length - 1] = previous + child;
    else content.push(child);
  }
  return [
    node.localName.toLowerCase(),
    attrs,
    content
      .map((value) =>
        typeof value === "string" ? value.replace(/\s+/g, " ").trim() : value,
      )
      .filter((value) => value !== ""),
  ];
}

export function wpsReadableShape(nodes: Element[]) {
  return JSON.stringify(nodes.map(xmlShape));
}

export function xmlBlockFingerprint(node: Element) {
  return computeContentHash(new XMLSerializer().serializeToString(node));
}

export function splitWpsRegionText(xml: string): string[] {
  const chunks: string[] = [];
  let current = "";
  const serializer = new XMLSerializer();
  for (const { node } of wpsRegionBlocks(xml)) {
    const block = serializer.serializeToString(node);
    if (current && current.length + block.length > 12_000) {
      chunks.push(current);
      current = "";
    }
    current += block;
  }
  if (current) chunks.push(current);
  return chunks;
}
