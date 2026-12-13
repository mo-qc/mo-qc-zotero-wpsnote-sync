/**
 * 三端回读适配层（Task 4.1）。
 *
 * 统一契约：
 *   - **必需**：块级身份（id）、文本、顺序。缺任何一项 → fail-closed，绝不猜测映射。
 *   - **可选**：writerTag / lastModifiedBy / lastModifiedAt。宿主不提供时
 *     `metadataComplete: false`，回读降级为内容 hash 比对（规格 §8.2），
 *     绝不把「不知道谁改的」推断成「AI 改的」。
 *
 * Craft 额外要求顶层几何可证明；嵌套块超出已验证基线几何时拒绝，
 * 不用递归 flatten 猜测。
 */

import type { SurfaceId } from "../../types/pko";
import type { ReadBlock } from "./reflect";

export type ReadbackFailure =
  | "not-configured"
  | "identity-missing"
  | "geometry-unverified"
  | "nested-blocks"
  | "invalid-timestamp"
  | "empty-response"
  | "host-unavailable";

export type ReadbackOutcome =
  | {
      ok: true;
      blocks: ReadBlock[];
      /** 宿主是否提供块级修改者/时间；false 表示只能按内容 hash 比对 */
      metadataComplete: boolean;
    }
  | { ok: false; reason: ReadbackFailure; detail?: string };

function fail(reason: ReadbackFailure, detail?: string): ReadbackOutcome {
  return detail ? { ok: false, reason, detail } : { ok: false, reason };
}

export function readbackFailureMessage(reason: ReadbackFailure): string {
  switch (reason) {
    case "not-configured":
      return "该端未配置连接，无法回读";
    case "identity-missing":
      return "回读结果缺少块级身份，无法证明块映射";
    case "geometry-unverified":
      return "回读的文档几何无法与已验证基线对应";
    case "nested-blocks":
      return "回读出现嵌套块，超出已验证的顶层几何";
    case "invalid-timestamp":
      return "回读的块时间戳非法，来源不可证明";
    case "empty-response":
      return "回读结果为空，无法建立基线";
    default:
      return "回读失败，宿主不可用";
  }
}

interface CraftBlockNode {
  id?: string;
  markdown?: unknown;
  content?: unknown[];
  metadata?: { lastModifiedAt?: string; lastModifiedBy?: string };
}

/**
 * Craft：只消费可证明的顶层块。任何嵌套结构、缺失 id、非法时间戳都拒绝。
 * fetchMetadata=true 不保证每块都有完整元数据，按实际返回判断。
 */
export function parseCraftBlocks(root: unknown): ReadbackOutcome {
  const node = root as CraftBlockNode & {
    type?: string;
    content?: CraftBlockNode[];
  };
  if (!node || typeof node !== "object") return fail("empty-response");
  if (node.type !== "page" || typeof node.id !== "string" || !node.id)
    return fail("identity-missing", "root");
  const content = node.content ?? [];
  if (!Array.isArray(content)) return fail("geometry-unverified");
  if (!content.length) return fail("empty-response");

  const blocks: ReadBlock[] = [];
  for (const child of content) {
    if (!child || typeof child !== "object")
      return fail("identity-missing", "child");
    // 嵌套子块没有经过已验证的顶层几何校验：拒绝而不是递归 flatten
    if (child.content != null && !Array.isArray(child.content))
      return fail("geometry-unverified");
    if (Array.isArray(child.content) && child.content.length)
      return fail("nested-blocks", String(child.id ?? ""));
    if (typeof child.id !== "string" || !child.id)
      return fail("identity-missing", "child");
    if (typeof child.markdown !== "string") return fail("geometry-unverified");
    const modifiedAt = child.metadata?.lastModifiedAt;
    if (
      modifiedAt !== undefined &&
      (typeof modifiedAt !== "string" ||
        !Number.isFinite(Date.parse(modifiedAt)))
    )
      return fail("invalid-timestamp", String(child.id));
    const modifiedBy = child.metadata?.lastModifiedBy;
    blocks.push({
      id: child.id,
      markdown: child.markdown,
      ...(modifiedAt ? { lastModifiedAt: Date.parse(modifiedAt) } : {}),
      ...(typeof modifiedBy === "string" && modifiedBy.trim()
        ? { lastModifiedBy: modifiedBy }
        : {}),
    });
  }
  return {
    ok: true,
    blocks,
    metadataComplete: blocks.every(
      (block) => !!block.lastModifiedBy && block.lastModifiedAt !== undefined,
    ),
  };
}

interface WpsBlockNode {
  id?: string;
  text?: string;
}

/**
 * WPS：宿主不提供块级修改者/时间（规格 §8.2），因此 metadataComplete 恒为 false，
 * 回读只能按内容 hash 比对。块身份或文本缺失仍然 fail-closed。
 */
export function parseWpsBlocks(
  nodes: readonly WpsBlockNode[],
): ReadbackOutcome {
  if (!Array.isArray(nodes) || !nodes.length) return fail("empty-response");
  const blocks: ReadBlock[] = [];
  for (const node of nodes) {
    if (!node || typeof node !== "object" || !node.id) {
      return fail("identity-missing", "wps");
    }
    if (typeof node.text !== "string") {
      return fail("empty-response", node.id);
    }
    blocks.push({ id: node.id, markdown: node.text });
  }
  return { ok: true, blocks, metadataComplete: false };
}

/**
 * Zotero：本地笔记以 selfSave token 区分插件自身写入，配合 userZoneBlockIds。
 * 宿主提供修改时间但不提供 writerTag，故 metadataComplete 为 false。
 */
export function parseZoteroBlocks(
  nodes: readonly { id?: string; html?: string; modifiedAt?: number }[],
): ReadbackOutcome {
  if (!Array.isArray(nodes) || !nodes.length) return fail("empty-response");
  const blocks: ReadBlock[] = [];
  for (const node of nodes) {
    if (!node || typeof node !== "object" || !node.id) {
      return fail("identity-missing", "zotero");
    }
    if (typeof node.html !== "string") {
      return fail("empty-response", node.id);
    }
    blocks.push({
      id: node.id,
      markdown: node.html,
      ...(Number.isFinite(node.modifiedAt)
        ? { lastModifiedAt: node.modifiedAt }
        : {}),
    });
  }
  return { ok: true, blocks, metadataComplete: false };
}

/** 供上层统一调度：按端选择解析器，任何不满足契约的结果都不进入候选。 */
export function parseReadback(
  surface: SurfaceId,
  payload: unknown,
): ReadbackOutcome {
  switch (surface) {
    case "craft":
      return parseCraftBlocks(payload);
    case "wps":
      return parseWpsBlocks(payload as WpsBlockNode[]);
    case "zotero":
      return parseZoteroBlocks(
        payload as { id?: string; html?: string; modifiedAt?: number }[],
      );
    default:
      return fail("host-unavailable", String(surface));
  }
}
