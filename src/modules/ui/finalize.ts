import type { OriginSurface, SurfaceId } from "../../types/pko";
import { finalizePaper } from "../pko/final";

/** Compatibility export; approval validation and local finalization have one implementation. */
export function finalizeApprovedDraft(
  id: string,
  revision: number,
  previewId: string,
  surface: SurfaceId,
  origin: OriginSurface,
  signal?: AbortSignal,
) {
  return finalizePaper(
    id,
    revision,
    previewId,
    surface,
    origin,
    undefined,
    signal,
  );
}
