import type { LayoutBlock } from "../../types/layout";
import type { ComposeTree, OriginSurface, SurfaceId } from "../../types/pko";
import { isPreparedRemoteBody } from "../pko/layout/payload";
import type { AnalysisSources, AnalysisUsage } from "./runner";
import {
  prepareCraftLibraryIntent,
  libraryFields,
  type CraftLibraryIntent,
} from "../craftLibrary";
import {
  getCraftConfig,
  getCraftConfigurationRevision,
} from "../../utils/prefs";

const TTL_MS = 10 * 60 * 1000;

export interface ComposePreviewBinding {
  pkoId: string;
  payloadDigest: string;
  layoutDigest?: string;
  remoteLayoutDigests?: Partial<Record<"craft" | "wps", string>>;
  remoteTargetIds?: Partial<Record<"craft" | "wps", string>>;
  craftLibrary?: CraftLibraryIntent;
  slots: Array<{ slotId: string; blockIds: string[]; digest: string }>;
}

export interface AnalysisPreviewInput {
  libraryID: number;
  itemIds: number[];
  markdown: string;
  quotes: unknown[];
  usage?: AnalysisUsage;
  sources?: AnalysisSources;
  skillId?: string;
  skillVersion?: string;
  compose?: ComposePreviewBinding;
  finalization?: {
    surface: SurfaceId;
    origin: OriginSurface;
    revision: number;
    distribution?: "remote";
  };
}

export interface AnalysisPreview extends AnalysisPreviewInput {
  id: string;
  payloadDigest: string;
  commitDigest: string;
  createdAt: number;
}

const previews = new Map<string, AnalysisPreview>();
const committing = new Map<string, AnalysisPreview>();
const approvedPreviews = new WeakMap<AnalysisPreview, AnalysisPreview>();

export type RemoteReviewBody = Readonly<{
  surface: "craft" | "wps";
  body: string;
  digest: string;
  /** Craft 目标 documentId；与获批预览摘要一致 */
  targetId?: string;
  craftLibrary?: CraftLibraryIntent;
  /** 与 digest 同源签发的绑定元数据：写后回读用于绑定信封 */
  binding?: Readonly<{
    pkoId: string;
    composeDigest: string;
    profileId: string;
  }>;
  /** 冻结的有序块快照：必须与 body 同源 */
  blocks?: readonly LayoutBlock[];
}>;

const remoteGrants = new WeakMap<
  object,
  {
    item: Zotero.Item;
    approved: AnalysisPreview;
    validateTarget?: (surface?: RemoteReviewBody["surface"]) => Promise<void>;
    validateLibrary?: () => Promise<void>;
    targetIds?: Partial<Record<RemoteReviewBody["surface"], string>>;
    bodies: readonly RemoteReviewBody[];
    composeTree?: ComposeTree;
    finalized: boolean;
  }
>();

export function authorizeRemoteReview(
  approved: AnalysisPreview,
  item: Zotero.Item,
  bodies: readonly RemoteReviewBody[],
  validateTarget?: (surface?: RemoteReviewBody["surface"]) => Promise<void>,
  targetIds?: Partial<Record<RemoteReviewBody["surface"], string>>,
  composeTree?: ComposeTree,
): object {
  if (approved.finalization)
    throw new Error("Finalization requires a dedicated approval");
  return issueRemoteReview(
    approved,
    item,
    bodies,
    validateTarget,
    targetIds,
    composeTree,
    false,
  );
}

export function authorizeFinalizedRemoteReview(
  approved: AnalysisPreview,
  item: Zotero.Item,
  bodies: readonly RemoteReviewBody[],
  validateTarget: (surface?: RemoteReviewBody["surface"]) => Promise<void>,
  composeTree: ComposeTree,
): object {
  return issueRemoteReview(
    approved,
    item,
    bodies,
    validateTarget,
    approved.compose?.remoteTargetIds,
    composeTree,
    true,
  );
}

function issueRemoteReview(
  approved: AnalysisPreview,
  item: Zotero.Item,
  bodies: readonly RemoteReviewBody[],
  validateTarget:
    | ((surface?: RemoteReviewBody["surface"]) => Promise<void>)
    | undefined,
  targetIds: ComposePreviewBinding["remoteTargetIds"],
  composeTree: ComposeTree | undefined,
  finalized: boolean,
): object {
  const stored = approvedPreviews.get(approved);
  const digests = stored?.compose?.remoteLayoutDigests;
  const treeSlots = composeTree?.slots.map(({ slotId, blockIds, digest }) => ({
    slotId,
    blockIds,
    digest,
  }));
  const approvedSlots = stored?.compose?.slots;
  // composeTree 是可选参数：不传表示调用方没有可校验的 Compose 树（旧路径 /
  // 仅正文审批），此时跳过槽位摘要比对；一旦传入就必须精确匹配，
  // 否则等于允许把别人的槽位摘要绑到本次批准上。
  const treeMatchesApproval = !composeTree
    ? true
    : Boolean(
        stored?.compose?.pkoId === composeTree.pkoId &&
        stored.compose.payloadDigest === composeTree.payloadDigest &&
        approvedSlots &&
        JSON.stringify(approvedSlots) === JSON.stringify(treeSlots),
      );
  if (
    !stored ||
    (finalized
      ? stored.finalization?.distribution !== "remote"
      : Boolean(stored.finalization)) ||
    committing.get(stored.id) !== approved ||
    Date.now() >= stored.createdAt + TTL_MS ||
    stored.libraryID !== item.libraryID ||
    stored.itemIds.length !== 1 ||
    stored.itemIds[0] !== item.id ||
    !digests ||
    !treeMatchesApproval ||
    (finalized &&
      (!composeTree ||
        !validateTarget ||
        bodies.some(
          (body) =>
            body.surface === stored.finalization?.surface ||
            body.targetId === undefined ||
            body.binding?.pkoId !== composeTree.pkoId ||
            body.binding.composeDigest !== composeTree.payloadDigest,
        ))) ||
    !bodies.length ||
    bodies.length !== Object.keys(digests).length ||
    new Set(bodies.map((b) => b.surface)).size !== bodies.length ||
    bodies.some(
      (b) =>
        (stored.compose?.remoteTargetIds?.[b.surface] ?? "") !==
          (targetIds?.[b.surface] ?? "") ||
        (b.targetId ?? "") !== (targetIds?.[b.surface] ?? "") ||
        (b.surface === "wps" && Boolean(b.craftLibrary)) ||
        (b.surface === "craft" &&
          JSON.stringify(canonicalLibrary(b.craftLibrary)) !==
            JSON.stringify(canonicalLibrary(stored.compose?.craftLibrary))) ||
        !isPreparedRemoteBody(b) ||
        !b.body.trim() ||
        !b.binding?.pkoId ||
        !b.binding.composeDigest ||
        !b.binding.profileId ||
        !b.blocks?.length ||
        digests[b.surface] !== b.digest ||
        (b.surface === "craft" &&
          b.blocks.map((block) => block.markdown).join("\n\n") !== b.body),
    )
  ) {
    throw new Error("Remote review approval mismatch");
  }
  const library = bodies.find((body) => body.surface === "craft")?.craftLibrary;
  if (stored.compose?.craftLibrary && !library)
    throw new Error("Remote library approval mismatch");
  const libraryConfig = library && JSON.stringify(getCraftConfig());
  const libraryRevision = library && getCraftConfigurationRevision();
  const validateLibrary = library
    ? async () => {
        if (
          item.deleted ||
          getCraftConfigurationRevision() !== libraryRevision ||
          JSON.stringify(getCraftConfig()) !== libraryConfig ||
          JSON.stringify(canonicalLibrary(prepareCraftLibraryIntent(item))) !==
            JSON.stringify(canonicalLibrary(library))
        )
          throw new Error(
            "Remote library destination or metadata changed; review again",
          );
      }
    : undefined;
  approvedPreviews.delete(approved);
  const grant = {};
  remoteGrants.set(grant, {
    item,
    approved,
    finalized,
    validateTarget,
    validateLibrary,
    targetIds: { ...targetIds },
    bodies: [...bodies],
    composeTree: composeTree && JSON.parse(JSON.stringify(composeTree)),
  });
  return grant;
}

const releasedBodies = new WeakMap<
  RemoteReviewBody,
  {
    approved: AnalysisPreview;
    validateTarget?: (surface?: RemoteReviewBody["surface"]) => Promise<void>;
    validateLibrary?: () => Promise<void>;
  }
>();

/**
 * 取一次性的「首写前复核」闭包：writer 在真正发出第一个写请求前调用，
 * 复核审批寿命并重验目标端快照。闭包持有 release 引用，在
 * readReleasedBody 消费该正文之后仍可使用；审批被撤销/过期时零写退出。
 */
export function remoteSurfaceValidator(
  body: RemoteReviewBody,
  target: RemoteReviewBody["surface"],
): () => Promise<void> {
  const release = releasedBodies.get(body);
  if (!release || body.surface !== target)
    throw new Error("Remote review body is not authorized");
  const { approved, validateTarget } = release;
  return async () => {
    if (
      committing.get(approved.id) !== approved ||
      Date.now() >= approved.createdAt + TTL_MS
    )
      throw new Error("Remote review approval expired");
    await validateTarget?.(target);
    if (
      committing.get(approved.id) !== approved ||
      Date.now() >= approved.createdAt + TTL_MS
    )
      throw new Error("Remote review approval expired");
  };
}

export function remoteLibraryValidator(
  body: RemoteReviewBody,
): () => Promise<void> {
  const release = releasedBodies.get(body);
  if (
    !release ||
    body.surface !== "craft" ||
    !body.craftLibrary ||
    !release.validateLibrary
  )
    throw new Error("Remote library review is not authorized");
  const { approved, validateLibrary } = release;
  return async () => {
    const assertActive = () => {
      if (
        committing.get(approved.id) !== approved ||
        Date.now() >= approved.createdAt + TTL_MS
      )
        throw new Error("Remote library review approval expired");
    };
    assertActive();
    await validateLibrary();
    assertActive();
  };
}

export function revokeReleasedBodies(
  bodies: readonly RemoteReviewBody[],
): void {
  for (const body of bodies) releasedBodies.delete(body);
}

export async function readReleasedBody(
  body: RemoteReviewBody,
  target: RemoteReviewBody["surface"],
): Promise<string> {
  const release = releasedBodies.get(body);
  const approved = release?.approved;
  releasedBodies.delete(body);
  if (
    body.surface !== target ||
    !approved ||
    committing.get(approved.id) !== approved ||
    Date.now() >= approved.createdAt + TTL_MS
  )
    throw new Error("Remote review body is not authorized");
  await release?.validateTarget?.(target);
  if (
    committing.get(approved.id) !== approved ||
    Date.now() >= approved.createdAt + TTL_MS
  )
    throw new Error("Remote review approval expired");
  return body.body;
}

export async function takeRemoteReview(
  grant: object,
  item: Zotero.Item,
  targets: readonly string[],
): Promise<
  Array<
    RemoteReviewBody & { approvedComposeTree?: ComposeTree; finalized: boolean }
  >
> {
  const review = remoteGrants.get(grant);
  remoteGrants.delete(grant);
  if (
    !review ||
    review.item !== item ||
    committing.get(review.approved.id) !== review.approved ||
    Date.now() >= review.approved.createdAt + TTL_MS ||
    new Set(targets).size !== targets.length ||
    review.bodies.length !== targets.length ||
    !targets.every((target) =>
      review.bodies.some((body) => body.surface === target),
    )
  ) {
    throw new Error("Remote review target changed; review again");
  }
  await review.validateTarget?.();
  if (
    committing.get(review.approved.id) !== review.approved ||
    Date.now() >= review.approved.createdAt + TTL_MS
  ) {
    throw new Error("Remote review approval expired");
  }
  return review.bodies.map((body) => {
    const released = Object.freeze({
      ...body,
      finalized: review.finalized,
      approvedComposeTree:
        review.composeTree && JSON.parse(JSON.stringify(review.composeTree)),
    });
    releasedBodies.set(released, review);
    return released;
  });
}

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
    compose: canonicalCompose(preview.compose),
    finalization: preview.finalization && [
      preview.finalization.surface,
      preview.finalization.origin,
      preview.finalization.revision,
      preview.finalization.distribution ?? null,
    ],
  });
}

function canonicalLibrary(library?: CraftLibraryIntent) {
  if (!library) return null;
  return [
    library.config.enabled,
    library.config.collectionId,
    libraryFields.map((field) => library.config.fields[field] ?? null),
    library.title,
    libraryFields.map((field) => library.values[field]),
    library.tagNames ?? null,
  ];
}

function canonicalCompose(compose?: ComposePreviewBinding) {
  if (!compose) return undefined;
  return [
    compose.pkoId,
    compose.payloadDigest,
    compose.layoutDigest ?? null,
    compose.remoteLayoutDigests?.craft ?? null,
    compose.remoteLayoutDigests?.wps ?? null,
    compose.remoteTargetIds?.craft ?? null,
    compose.remoteTargetIds?.wps ?? null,
    canonicalLibrary(compose.craftLibrary),
    compose.slots.map(({ slotId, blockIds, digest }) => [
      slotId,
      blockIds,
      digest,
    ]),
  ];
}

function hashCommit(
  id: string,
  payloadDigest: string,
  { libraryID, itemIds }: Pick<AnalysisPreviewInput, "libraryID" | "itemIds">,
): Promise<string> {
  return sha256(`${id}|${payloadDigest}|${libraryID}|${itemIds.join(",")}`);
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
    commitDigest: await hashCommit(id, payloadDigest, input),
    createdAt,
  };
  previews.set(id, preview);
  return JSON.parse(JSON.stringify(preview)) as AnalysisPreview;
}

export async function assertCommit(
  id: string,
  expected?: Pick<
    AnalysisPreviewInput,
    "libraryID" | "itemIds" | "skillId" | "skillVersion" | "compose"
  > & { commitDigest?: string },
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
  // expected.compose 未提供表示调用方不比对槽位（只验凭证本身）；
  // 一旦提供就必须逐槽一致，否则等于允许把别人的槽位摘要绑到本次批准上。
  if (
    expected?.compose !== undefined &&
    JSON.stringify(canonicalCompose(expected.compose)) !==
      JSON.stringify(canonicalCompose(preview.compose))
  ) {
    throw new Error("E004 预览槽位已变化，请重新预览");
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
  const commitDigest = await hashCommit(id, preview.payloadDigest, preview);
  // 提供了 compose 绑定或 commitDigest 时必须精确匹配（防伪造槽位绑定）；
  // 两者都没提供则只验凭证自身摘要。
  const requiresDigest =
    expected?.compose !== undefined || expected?.commitDigest !== undefined;
  if (
    commitDigest !== preview.commitDigest ||
    (requiresDigest && expected?.commitDigest !== commitDigest)
  ) {
    throw new Error("E002 批准凭证已变化，请重新预览");
  }
  if (
    previews.get(id) !== preview ||
    Date.now() - preview.createdAt >= TTL_MS
  ) {
    throw new Error("E001 预览凭证无效或已过期");
  }
  if (committing.has(id)) throw new Error("E003 该预览正在提交");
  const approved = Object.freeze(
    JSON.parse(JSON.stringify(preview)) as AnalysisPreview,
  );
  committing.set(id, approved);
  approvedPreviews.set(approved, preview);
  return approved;
}

export function assertActiveApproval(approved: AnalysisPreview): void {
  if (
    committing.get(approved.id) !== approved ||
    Date.now() >= approved.createdAt + TTL_MS
  )
    throw new Error("Preview approval expired or revoked");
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
