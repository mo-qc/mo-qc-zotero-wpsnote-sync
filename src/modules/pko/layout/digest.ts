import { hashPkoText } from "../ingest";
import type { layout } from "./index";

/** Fingerprint the exact target representation, not the pre-layout Compose text. */
export function digestLayoutSurface(
  plan: ReturnType<typeof layout>,
  surface: keyof ReturnType<typeof layout>["surfaces"],
  renderedBody?: string,
) {
  const target = plan.surfaces[surface];
  if (target.surface !== surface) throw new Error("Layout surface mismatch");
  return hashPkoText(
    JSON.stringify([
      plan.pkoId,
      plan.composeDigest,
      surface,
      renderedBody ?? null,
      target.documentStyling ?? null,
      target.blocks.map((block) => [
        block.idempotencyKey,
        block.role,
        block.layer,
        block.pkoBlockId ?? null,
        block.sectionId ?? null,
        block.markdown,
        block.paletteRole ?? null,
        block.explicit ?? null,
        block.needsSecondRequest ?? false,
        block.postWrite ?? [],
      ]),
    ]),
  );
}
