export type SurfaceId =
  | "zotero"
  | "craft"
  | "wps"
  | "obsidian"
  | "docx"
  | "latex"
  | "freemind"
  | "mcp";
export type OriginSurface =
  | "craft-ai"
  | "wps-ai"
  | "manual"
  | "zotero"
  | "agent";
export type BlockKind =
  | "heading"
  | "paragraph"
  | "table"
  | "formula"
  | "figure"
  | "code"
  | "quote"
  | "list"
  | "checkbox"
  | "citation"
  | "annotation"
  | "callout"
  | "caption"
  | "separator"
  | "linkcard"
  | "image";
export type CiteState = "conservative" | "verified" | "passage" | "unverified";
export type SectionLevel = 1 | 2 | 3;

export interface PkoBlock {
  blockId: string;
  sectionId: string;
  sectionPath: string;
  kind: BlockKind;
  charStart?: number;
  charEnd?: number;
  page?: number;
  pageLabel?: string;
  text: string;
  html?: string;
  md?: string;
  assetPath?: string;
  caption?: string;
  annotationComment?: string;
  annotationType?: string;
  annotationKey?: string;
  annotationColor?: string;
  annotationGroup?: string;
  annotationTags?: string[];
  annotationPdfAnchor?: {
    attachmentKey: string;
    pageIndex: number;
    groupId?: number;
  };
  label?: string;
  equationCount?: number;
  listLevel?: number;
  listStyle?: "bullet" | "numbered";
  evidence?: {
    quoteIds: string[];
    citeState: CiteState;
    sourceFingerprint?: string;
    webSourceAnchorIds?: string[];
  };
  owner: "source" | "ai" | "user";
  sourceHash: string;
  stale: boolean;
}

export interface PkoSection {
  sectionId: string;
  parentIndex?: number;
  level: SectionLevel;
  heading: string;
  path: string;
  page?: number;
  charStart: number;
  charEnd: number;
  blockIds: string[];
  figureCount: number;
  tableCount: number;
  equationCount: number;
}

export interface PkoFigure {
  figureId: string;
  label: string;
  caption: string;
  page?: number;
  origin: "mineru-asset" | "pdf-precision-crop";
  assetPath?: string;
  cropPath?: string;
  sectionId: string;
  blockId: string;
}

export interface WebSourceAnchor {
  /** 宿主提供；单位及引用跨度语义未定义，插件只原样保留，不用于定位。 */
  offset: unknown;
  sources: unknown[];
  placement?: "end" | "inline";
  phrases?: string[];
  id?: string;
}

export interface PkoFinding {
  id: string;
  sectionId: string;
  claim: string;
  quoteIds: string[];
  citeState: CiteState;
  webAnchorIds: string[];
  quoteCitations?: unknown[];
  webSourceAnchors?: WebSourceAnchor[];
  sources?: { webPages?: number; figures?: number; artifacts?: number };
  sourceHash: string;
  model?: string;
  skillId?: string;
  skillVersion?: string;
  originSurface?: OriginSurface;
  originAt?: number;
  originAuthor?: string;
  usage?: {
    inputTokens?: number;
    outputTokens?: number;
    contextTokens?: number;
    contextWindow?: number;
    authoritative?: boolean;
  };
  createdAt: number;
  stale: boolean;
}

export interface ComposeTree {
  pkoId: string;
  specId: string;
  unprocessed?: boolean;
  findingStates?: Record<CiteState, number>;
  quoteCitations?: unknown[];
  slots: Array<{
    slotId: string;
    sectionId?: string;
    heading: string;
    owner: "ai" | "user";
    blockIds: string[];
    evidenceRefs: string[];
    rendered: string;
    digest: string;
  }>;
  payloadDigest: string;
  commitDigest?: string;
  approvedAt?: number;
}

export interface PkoFinal {
  pkoId: string;
  version: number;
  composeDigest: string;
  finalizedFrom: SurfaceId;
  originSurface: OriginSurface;
  finalizedAt: number;
  slotDigests: string[];
  locked: boolean;
}

export interface SurfaceViewState {
  surface: SurfaceId;
  target?: string;
  lastRenderedHash?: string;
  lastSyncAt?: number;
  lastReadAt?: number;
  envelopeId?: string;
  readBaseline?: import("../modules/pko/reflect").VerifiedReadBaseline;
  error?: string;
  degraded?: string[];
}

export interface ReauthoringCandidate {
  id: string;
  pkoId: string;
  blockId?: string;
  sectionId?: string;
  surface: SurfaceId;
  beforeHash: string;
  beforeText?: string;
  envelopeId?: string;
  remoteBlockId?: string;
  selectedOrigin?: OriginSurface;
  afterText: string;
  afterHash: string;
  modifiedBy?: string;
  modifiedAt?: number;
  guessedOrigin?: "ai" | "manual" | "unknown";
  decision: "pending" | "adopt" | "keep" | "new-version" | "skip";
  adoptedAs?: string;
}

export interface ReauthoringOverride {
  candidateId: string;
  blockId: string;
  slotId: string;
  origin: OriginSurface;
  text: string;
  digest: string;
}

export interface PkoVersion {
  version: number;
  noteId?: number;
  createdAt: number;
  reason:
    | "new-version"
    | "source-changed"
    | "pull-back"
    | "manual"
    | "craft-ai"
    | "wps-ai"
    | "finalized";
  originSurface?: OriginSurface;
  originAuthor?: string;
  composeDigest: string;
  surface?: SurfaceId;
  snapshot?: {
    sourceFingerprint?: string;
    composeTree?: ComposeTree;
    blocks: Record<string, PkoBlock>;
    blockOrder: string[];
    candidates: ReauthoringCandidate[];
    reauthoringOverrides?: ReauthoringOverride[];
    final?: PkoFinal;
  };
}

export interface PaperKnowledgeObject {
  pkoId: string;
  libraryID: number;
  itemId: number;
  attachmentId?: number;
  title: string;
  citeKey?: string;
  doi?: string;
  year?: number;
  source: {
    kind: "mineru-cache" | "mineru-package" | "pdf-worker" | "abstract";
    attachmentId: number;
    cacheDir?: string;
    fullMdPath?: string;
    manifestPath?: string;
    zipAttachmentId?: number;
  };
  sourceFingerprint: string;
  cacheFingerprint?: string;
  sourceMode: "mineru" | "synthetic";
  parseQueued: boolean;
  sections: PkoSection[];
  blocks: Record<string, PkoBlock>;
  blockOrder: string[];
  figures: PkoFigure[];
  tables: PkoFigure[];
  totalPages?: number;
  totalChars: number;
  manifestVersion?: number;
  findings: Record<string, PkoFinding>;
  coveredSectionIds: string[];
  noteSpecId?: string;
  composeTree?: ComposeTree;
  final?: PkoFinal;
  views: Partial<Record<SurfaceId, SurfaceViewState>>;
  candidates: ReauthoringCandidate[];
  reauthoringOverrides?: ReauthoringOverride[];
  userZoneBlockIds: string[];
  versions: PkoVersion[];
  createdAt: number;
  updatedAt: number;
  revision?: number;
}
