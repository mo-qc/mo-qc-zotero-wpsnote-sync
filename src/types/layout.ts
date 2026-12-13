import type { SurfaceId } from "./pko";

export interface LayoutPlan {
  pkoId: string;
  composeDigest: string;
  surfaces: Partial<Record<SurfaceId, SurfaceLayout>>;
}

export interface SurfaceLayout {
  surface: SurfaceId;
  documentStyling?: Record<string, unknown>;
  blocks: LayoutBlock[];
  envelope: ReauthoringEnvelope;
  diagnostics: string[];
}

export interface LayoutBlock {
  role: string;
  idempotencyKey: string;
  pkoBlockId?: string;
  sectionId?: string;
  markdown: string;
  paletteRole?: keyof PresentationProfile["palette"];
  explicit?: Record<string, unknown>;
  layer: "L1" | "L2" | "L3";
  needsSecondRequest?: boolean;
  postWrite?: Array<{
    op: "put" | "upload" | "comment" | "link-check";
    payload: unknown;
  }>;
}

export interface ReauthoringEnvelope {
  envelopeId: string;
  pkoId: string;
  composeDigest: string;
  surfaces: SurfaceId[];
  zones: { syncStart: number; anchor: number; userStart: number };
  blockMap: Record<string, string>;
  writerTag: string;
  writtenAt: number;
  layoutProfileId: string;
}

export type ColorPair = readonly [light: string, dark: string];
export interface PresentationProfile {
  id: string;
  palette: Readonly<
    Record<
      | "title"
      | "abstract"
      | "notes"
      | "annotations"
      | "analysis"
      | "details"
      | "caption"
      | "meta"
      | "count"
      | "difference",
      ColorPair
    >
  >;
}
