import type {
  LayoutPlan,
  PresentationProfile,
  SurfaceLayout,
} from "../../../types/layout";
import type { ComposeTree } from "../../../types/pko";
import { semanticXmlToZoteroHtml } from "../../../utils/semanticRender";
import { buildCraftLayout } from "./craft";
import { renderWpsLayout } from "./wps";
import { defaultPresentationProfile } from "./profile";

type ReadingSurface = "craft" | "wps" | "zotero";
type DraftSurface = Omit<SurfaceLayout, "envelope">;

/** A pure plan has no persisted envelope until the writer verifies remote IDs. */
export function layout(
  tree: ComposeTree,
  pko: Parameters<typeof buildCraftLayout>[1],
  profile: PresentationProfile = defaultPresentationProfile,
): Pick<LayoutPlan, "pkoId" | "composeDigest"> & {
  profileId: string;
  surfaces: Record<ReadingSurface, DraftSurface>;
} {
  const craft = buildCraftLayout(tree, pko, profile);
  function adapt(surface: "wps" | "zotero"): DraftSurface {
    return {
      surface,
      blocks: craft.blocks.map(
        ({
          needsSecondRequest: _needs,
          postWrite: _post,
          explicit: _explicit,
          ...block
        }) => ({
          ...block,
          idempotencyKey: `${block.idempotencyKey.slice(0, -5)}${surface}`,
        }),
      ),
      diagnostics: [...craft.diagnostics],
    };
  }
  return {
    pkoId: tree.pkoId,
    composeDigest: tree.payloadDigest,
    profileId: profile.id,
    surfaces: { craft, wps: adapt("wps"), zotero: adapt("zotero") },
  };
}

export function renderZoteroLayout(
  ...args: Parameters<typeof renderWpsLayout>
) {
  const { xml, diagnostics } = renderWpsLayout(...args);
  return { html: semanticXmlToZoteroHtml(xml), diagnostics };
}
