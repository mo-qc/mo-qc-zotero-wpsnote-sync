import type { AnalysisSources, AnalysisUsage } from "./runner";

const TTL_MS = 10 * 60 * 1000;

export interface AnalysisPreviewInput {
  libraryID: number;
  itemIds: number[];
  markdown: string;
  quotes: unknown[];
  usage?: AnalysisUsage;
  sources?: AnalysisSources;
  skillId?: string;
  skillVersion?: string;
}

export interface AnalysisPreview extends AnalysisPreviewInput {
  id: string;
  payloadDigest: string;
  commitDigest: string;
  createdAt: number;
}

const previews = new Map<string, AnalysisPreview>();
const committing = new Set<string>();

function getCrypto(): Crypto {
  const g = globalThis as any;
  const win = g.Zotero?.getMainWindow?.();
  const cryptoImpl = g.crypto || win?.crypto || win?.window?.crypto;
  if (!cryptoImpl?.subtle || !cryptoImpl?.getRandomValues) {
    throw new Error("Secure preview token support is unavailable");
  }
  return cryptoImpl as Crypto;
}

async function sha256(value: string): Promise<string> {
  const bytes = new TextEncoder().encode(value);
  const digest = await getCrypto().subtle.digest("SHA-256", bytes);
  return Array.from(new Uint8Array(digest), (byte) =>
    byte.toString(16).padStart(2, "0"),
  ).join("");
}

function createId(): string {
  const bytes = new Uint8Array(16);
  getCrypto().getRandomValues(bytes);
  return `pv_${Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("")}`;
}

function canonicalPayload(preview: AnalysisPreviewInput): string {
  return JSON.stringify({
    libraryID: preview.libraryID,
    itemIds: preview.itemIds,
    markdown: preview.markdown,
    quotes: preview.quotes,
    usage: preview.usage,
    sources: preview.sources,
    skillId: preview.skillId || "",
    skillVersion: preview.skillVersion || "",
  });
}

export async function savePreview(
  input: AnalysisPreviewInput,
): Promise<AnalysisPreview> {
  if (
    !Number.isSafeInteger(input.libraryID) ||
    input.libraryID <= 0 ||
    !input.itemIds.length ||
    input.itemIds.some((id) => !Number.isSafeInteger(id) || id <= 0) ||
    !input.markdown.trim()
  ) {
    throw new Error("Analysis preview target or content is invalid");
  }
  input = JSON.parse(JSON.stringify(input)) as AnalysisPreviewInput;
  const id = createId();
  const payloadDigest = await sha256(canonicalPayload(input));
  const createdAt = Date.now();
  const preview: AnalysisPreview = {
    ...input,
    itemIds: [...input.itemIds],
    quotes: [...input.quotes],
    id,
    payloadDigest,
    commitDigest: await sha256(
      `${id}|${payloadDigest}|${input.libraryID}|${input.itemIds.join(",")}`,
    ),
    createdAt,
  };
  previews.set(id, preview);
  return JSON.parse(JSON.stringify(preview)) as AnalysisPreview;
}

export async function assertCommit(
  id: string,
  expected?: Pick<
    AnalysisPreviewInput,
    "libraryID" | "itemIds" | "skillId" | "skillVersion"
  >,
): Promise<AnalysisPreview> {
  const preview = previews.get(id);
  if (!preview || Date.now() - preview.createdAt > TTL_MS) {
    previews.delete(id);
    committing.delete(id);
    throw new Error("E001 预览凭证无效或已过期");
  }
  if (committing.has(id)) throw new Error("E003 该预览正在提交");
  if ((await sha256(canonicalPayload(preview))) !== preview.payloadDigest) {
    previews.delete(id);
    throw new Error("E002 预览内容已变化，请重新预览");
  }
  if (
    expected &&
    (expected.libraryID !== preview.libraryID ||
      expected.itemIds.join(",") !== preview.itemIds.join(",") ||
      (expected.skillId || "") !== (preview.skillId || "") ||
      (expected.skillVersion || "") !== (preview.skillVersion || ""))
  ) {
    throw new Error("E004 提交目标或技能版本已变化，请重新预览");
  }
  if (
    previews.get(id) !== preview ||
    Date.now() - preview.createdAt >= TTL_MS
  ) {
    throw new Error("E001 预览凭证无效或已过期");
  }
  if (committing.has(id)) throw new Error("E003 该预览正在提交");
  committing.add(id);
  return JSON.parse(JSON.stringify(preview)) as AnalysisPreview;
}

export function consumePreview(id: string): void {
  previews.delete(id);
  committing.delete(id);
}

export function releasePreview(id: string): void {
  committing.delete(id);
}

export function clearPreviews(): void {
  previews.clear();
  committing.clear();
}

export const PREVIEW_TTL_MS = TTL_MS;
