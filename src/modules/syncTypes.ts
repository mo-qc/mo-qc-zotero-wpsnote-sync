/**
 * 同步协议共享类型：WPS（syncEngine）与 Craft（craftSync）实现的公共契约。
 *
 * 独立成模块后两个实现只需 import type 引用此处，互相不再有运行时依赖。
 */
import type { McpInterfaceType } from "./wpsMcpClient";
import type { ExtractOptions } from "./zoteroItem";
import type { SyncMappingEntry } from "./syncMapping";
import type { CraftLibraryResult } from "./craftLibrary";
import type { ReauthoringEnvelope } from "../types/layout";

export type ConflictResolution = "overwrite" | "skip" | "create-copy";

/** 冲突来源：item = Zotero 侧变更；wps/craft = 远端手改；both = 双端同时改 */
export type ConflictKind = "item" | "wps" | "craft" | "both";

export interface SyncOptions {
  /** A fixed item selection supplied by a UI command. */
  items?: Zotero.Item[];
  pane?: ReturnType<typeof Zotero.getActiveZoteroPane> | null;
  /** Set false to bypass Collection routing, for example for a standalone sync probe. */
  indexCraft?: boolean;
  /** @deprecated This flag has no effect. */
  directCraft?: boolean;
  /** If supplied, synchronize only this subset of enabled destinations. */
  targets?: readonly ("wps" | "craft")[];
  remoteReview?: object;
  reviewItem?: (
    item: Zotero.Item,
  ) => Promise<{ remoteReview: object; dispose(): void } | undefined>;
  interfaceType?: McpInterfaceType;
  endpoint?: string;
  apiKey?: string;
  addTags?: string[];
  updateExisting?: boolean;
  incrementalSync?: boolean;
  confirmCraftOverwrite?: (title: string) => Promise<boolean>;
  confirmCraftRecovery?: (title: string) => Promise<boolean>;
  confirmWpsReplacement?: (title: string) => Promise<boolean>;
  promptOnConflict?: boolean;
  titleTemplate?: string;
  bodyTemplate?: string;
  /** Select a full-text source by attachment key, or explicitly omit it. */
  paperSource?: string | null;
  include?: ExtractOptions;
  excludeNoteIds?: readonly number[];
  concurrency?: number;
  onTargetProgress?: (
    target: "wps" | "craft",
    stage: "running" | "done" | "partial" | "failed",
  ) => void;
  onProgress?: (current: number, total: number, title: string) => void;
  onConflict?: (
    item: Zotero.Item,
    title: string,
    mapping: SyncMappingEntry,
    kind?: ConflictKind,
  ) => Promise<ConflictResolution>;
  signal?: AbortSignal;
}

export type SyncErrorType = "network" | "mcp" | "image" | "other";

/** 双目标下每个目标的独立结果（避免聚合后丢失 Craft 的 docId / URL） */
export type SyncOutcome = "success" | "failed" | "unknown" | "not-attempted";

export interface TargetSyncResult {
  craftLibrary?: CraftLibraryResult;
  outcome?: SyncOutcome;
  readback?: "reachable" | "unavailable" | "no-target";
  target: "wps" | "craft";
  partial?: boolean;
  unchanged?: boolean;
  success: boolean;
  /** WPS noteId 或 Craft documentId */
  noteId?: string;
  noteUrl?: string;
  error?: string;
  warning?: string;
  paper?: { images: number; missing: number };
}

export interface SyncResult {
  craftLibrary?: CraftLibraryResult;
  outcome?: SyncOutcome;
  readback?: "reachable" | "unavailable" | "no-target";
  /** Craft 获批同步写后绑定的再加工信封（严格回读通过后才有） */
  craftEnvelope?: ReauthoringEnvelope;
  success: boolean;
  itemKey: string;
  title: string;
  noteId?: string;
  noteUrl?: string;
  noteModified?: string;
  error?: string;
  errorType?: SyncErrorType;
  errorCode?: number | string;
  /**
   * 正文已写入但图片/标签等附属内容未推全时的提示。
   * 出现该标记时不提交完整内容基准，下次同步会重试剩余部分。
   */
  partialWarning?: string;
  paper?: TargetSyncResult["paper"];
  /** WPS 分区 marker 块 id（本次写入后记录，随 recordSyncResult 落映射） */
  wpsMarkerBlockId?: string;
  /** 已执行端的独立结果 */
  targetResults?: TargetSyncResult[];
  /** A content-hash match skipped remote writes for this target. */
  unchanged?: boolean;
}
