import type { LayoutBlock } from "../../../types/layout";
import type { CraftLibraryIntent } from "../../craftLibrary";
import { PARTITION_PHRASE } from "../../../utils/partition";
import { digestLayoutSurface } from "./digest";
import type { layout } from "./index";
import { renderWpsLayout } from "./wps";

const preparedBodies = new WeakSet<object>();

export function isPreparedRemoteBody(body: object): boolean {
  return preparedBodies.has(body);
}

/** Prepare the primary body for review, never a permission to write. */
export async function prepareRemoteLayoutPayload(
  plan: ReturnType<typeof layout>,
  surface: "craft" | "wps",
  ...presentation: [
    theme?: Parameters<typeof renderWpsLayout>[1],
    profile?: Parameters<typeof renderWpsLayout>[2],
  ]
) {
  const target = plan.surfaces[surface];
  if (target.surface !== surface) throw new Error("Layout surface mismatch");
  if (
    !plan.pkoId.trim() ||
    !plan.composeDigest.trim() ||
    !plan.profileId?.trim()
  )
    throw new Error("Layout binding metadata is incomplete");
  if (
    target.blocks.some(
      ({ role, markdown }) =>
        role === "anchor" || markdown.includes(PARTITION_PHRASE),
    )
  ) {
    throw new Error("Remote layout contains a partition marker");
  }
  const body =
    surface === "craft"
      ? target.blocks.map(({ markdown }) => markdown).join("\n\n")
      : renderWpsLayout(target.blocks, ...presentation).xml;
  if (!body.trim()) throw new Error("Empty remote layout body");
  const payload = Object.freeze({
    surface,
    body,
    digest: await digestLayoutSurface(plan, surface, body),
    // 供写后结构化回读绑定信封：绑定元数据与冻结的块快照随正文一起签发，
    // 授权链路只认与 digest 同源的成对载荷。
    binding: Object.freeze({
      pkoId: plan.pkoId,
      composeDigest: plan.composeDigest,
      profileId: plan.profileId,
    }),
    blocks: Object.freeze(
      target.blocks.map((block: LayoutBlock) => Object.freeze({ ...block })),
    ),
  });
  preparedBodies.add(payload);
  return payload;
}

/** Attach the approved remote document identity without changing the rendered-body digest. */
export function bindRemoteTarget<T extends { surface: string }>(
  body: T,
  targetId: string,
  craftLibrary?: CraftLibraryIntent,
): T & { targetId: string; craftLibrary?: CraftLibraryIntent } {
  if (!isPreparedRemoteBody(body))
    throw new Error("Remote layout body was not prepared");
  if (craftLibrary && body.surface !== "craft")
    throw new Error("Craft library intent requires a Craft body");
  const library =
    craftLibrary &&
    Object.freeze({
      config: Object.freeze({
        ...craftLibrary.config,
        fields: Object.freeze({ ...craftLibrary.config.fields }),
      }),
      title: craftLibrary.title,
      values: Object.freeze({ ...craftLibrary.values }),
      ...(craftLibrary.tagNames
        ? { tagNames: Object.freeze([...craftLibrary.tagNames]) }
        : {}),
    });
  const bound = Object.freeze({
    ...body,
    targetId: String(targetId || ""),
    ...(library ? { craftLibrary: library } : {}),
  });
  preparedBodies.add(bound);
  return bound;
}
