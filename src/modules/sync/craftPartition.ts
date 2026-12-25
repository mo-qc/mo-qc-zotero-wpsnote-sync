import {
  buildDiffPlan,
  normalizeBlockMd,
  splitTopLevelBlocks,
} from "../../utils/blockDiff";
import { computeContentHash } from "../../utils/contentHash";
import { getString } from "../../utils/locale";
import { splitTableRow } from "../../utils/markdown";
import { PARTITION_PHRASE } from "../../utils/partition";
import { CraftError, type CraftClient, type CraftBlock } from "../craftClient";

export const PARTITION_MARKER_MARKDOWN = `---\n\n**✍️ ${PARTITION_PHRASE}**（Zotero 同步不会覆盖此区域）`;

export function partitionFingerprint(blocks: readonly CraftBlock[]): string {
  const shape = (block: CraftBlock): unknown => [
    block.id,
    block.type || "",
    block.markdown || "",
    (block.content || []).map(shape),
  ];
  return computeContentHash(JSON.stringify(blocks.map(shape)));
}

function normalizeCraftTableCell(value: string): string {
  const normalizeText = (text: string) =>
    text
      .replace(/&amp;/gi, "&")
      .replace(/&lt;/gi, "<")
      .replace(/&gt;/gi, ">")
      .replace(/\\+_/g, "_");
  const link = /^\[([^\]]+)\]\(((?:https?:\/\/|zotero:\/\/)[^)]*)\)$/i.exec(
    value.trim(),
  );
  if (link && normalizeText(link[1]) === normalizeText(link[2]))
    return normalizeText(link[1]);
  return normalizeText(value);
}

export function normalizeCraftTableMarkdown(markdown: string): string {
  return normalizeBlockMd(markdown)
    .split("\n")
    .map((line) => splitTableRow(line).map(normalizeCraftTableCell).join("|"))
    .join("\n");
}

export async function hasCraftTableHeaders(
  client: CraftClient,
  docId: string,
  markerId: string,
  expected: readonly string[],
): Promise<boolean> {
  const blocks = (await client.fetchCompleteBlocks(docId)).content || [];
  const markerIndex = blocks.findIndex((block) => block.id === markerId);
  if (markerIndex < 0) return false;
  const tables = blocks
    .slice(0, markerIndex)
    .filter((block) => block.type === "table");
  return (
    tables.length === expected.length &&
    tables.every(
      (block, index) =>
        normalizeCraftTableMarkdown(block.markdown || "") ===
          normalizeCraftTableMarkdown(expected[index]) &&
        block.tableFormatting?.headerRow === true,
    )
  );
}

/** Replace only the verified region above the marker, inserting before removing old blocks. */
export async function replaceDocumentContent(
  client: CraftClient,
  docId: string,
  markdown: string,
  markerBlockId?: string,
  initialize = false,
  ownership?: string,
  beforeFirstWrite?: (verifiedOwnership?: string) => Promise<void>,
  replaceAllManaged = false,
  confirmOverwrite?: () => Promise<boolean>,
): Promise<{ markerBlockId?: string; ownership?: string }> {
  const root = await client.fetchCompleteBlocks(docId);
  const blocks = (root.content || []).filter((b) => b.id && b.id !== docId);

  // ID 不是归属证明；分区短语不唯一时也不猜测边界。
  const candidates = blocks.filter((block) =>
    String(block.markdown || "").includes(PARTITION_PHRASE),
  );
  if (
    candidates.length > 1 ||
    (markerBlockId && candidates[0]?.id !== markerBlockId)
  ) {
    throw new CraftError(
      "Craft 同步锚点不唯一或与已登记锚点不符，已停止写入。",
      0,
      "CRAFT_ANCHOR_REQUIRED",
    );
  }
  const markerIdx =
    candidates.length === 1 ? blocks.indexOf(candidates[0]) : -1;
  const marker = markerIdx >= 0 ? blocks[markerIdx] : undefined;

  if (marker) {
    const expected = blocks.slice(0, markerIdx);
    const observedOwnership = partitionFingerprint(expected);
    if (
      ownership !== observedOwnership &&
      !(markerBlockId === marker.id && (await confirmOverwrite?.()))
    ) {
      throw new CraftError(
        ownership
          ? getString("err-craft-partition-edited")
          : getString("err-craft-partition-unverified"),
        0,
        "CRAFT_OWNERSHIP_CONFLICT",
      );
    }
    // P1 块级增量：PUT 变更块（保留 id）、删多余、插缺失；匹配率不足回退全量
    const writeConflict = () =>
      new CraftError(
        "Craft 受管区或写入回读已变化，已停止后续写入。",
        0,
        "CRAFT_OWNERSHIP_CONFLICT",
      );
    const checkRegion = async (possiblyDeleted: string[] = []) => {
      const current = (await client.fetchCompleteBlocks(docId)).content || [];
      const anchors = current.filter((block) =>
        block.markdown?.includes(PARTITION_PHRASE),
      );
      if (anchors.length !== 1 || anchors[0].id !== marker.id)
        throw writeConflict();
      const ids = new Set(current.map((block) => block.id));
      const missing = new Set(possiblyDeleted.filter((id) => !ids.has(id)));
      const region = current.slice(0, current.indexOf(anchors[0]));
      if (
        partitionFingerprint(region) !==
        partitionFingerprint(expected.filter((block) => !missing.has(block.id)))
      ) {
        throw writeConflict();
      }
      return possiblyDeleted.filter((id) => ids.has(id));
    };
    const insert = async (text: string, anchor: string) => {
      await checkRegion();
      const result = await client.insertBlocks(docId, text, {
        position: "before",
        siblingId: anchor,
      });
      if (!result.items.length || result.items.some((block) => !block.id))
        throw writeConflict();
      const index =
        anchor === marker.id
          ? expected.length
          : expected.findIndex((block) => block.id === anchor);
      expected.splice(index, 0, ...result.items);
      await checkRegion();
    };
    const remove = async (ids: string[]) => {
      for (let index = 0; index < ids.length; index += 100) {
        await checkRegion();
        const batch = ids.slice(index, index + 100);
        try {
          await client.deleteBlocks(batch);
        } catch {
          const remaining = await checkRegion(batch);
          if (remaining.length) {
            try {
              await client.deleteBlocks(remaining);
            } catch {
              throw new CraftError(
                `Craft 旧块清理失败（${remaining.length} 块滞留），已保留同步进度。`,
                0,
                "DELETE_LEFTOVER",
              );
            }
          }
        }
        for (const id of batch)
          expected.splice(
            expected.findIndex((block) => block.id === id),
            1,
          );
      }
      return partitionFingerprint(expected);
    };
    const remote = expected.map((b) => ({
      id: b.id,
      markdown: String(b.markdown || ""),
      type: b.type,
    }));
    const rendered = splitTopLevelBlocks(markdown);
    const plan = replaceAllManaged ? null : buildDiffPlan(remote, rendered);

    let useDiff = Boolean(plan);
    if (plan) {
      if (plan.puts.length || plan.inserts.length || plan.deletes.length)
        await beforeFirstWrite?.(observedOwnership);
      if (plan.puts.length) {
        await checkRegion();
        try {
          const update = await client.updateBlocks(plan.puts);
          for (const { id } of plan.puts) {
            const previous = expected.findIndex((block) => block.id === id);
            const written = update.items.find((block) => block.id === id);
            if (!written) throw writeConflict();
            expected[previous] = written;
          }
        } catch (error) {
          if (
            !(error instanceof CraftError) ||
            error.status !== 400 ||
            error.code !== "MARKDOWN_PARSING_ERROR"
          )
            throw error;
          // A batch may have partially committed even when Craft returns 400.
          useDiff = false;
        }
        await checkRegion();
      }
    }

    if (plan && useDiff) {
      // 先插后删：降级插入的锚点可能是待删块，先插保锚点存在
      if (plan.inserts.length) {
        let insIdx = 0;
        while (insIdx < plan.inserts.length) {
          const anchor = plan.inserts[insIdx].anchorId;
          const chunk: string[] = [];
          while (
            insIdx < plan.inserts.length &&
            plan.inserts[insIdx].anchorId === anchor
          ) {
            chunk.push(plan.inserts[insIdx].markdown);
            insIdx++;
          }
          await insert(chunk.join("\n\n"), anchor ?? marker.id);
        }
      }
      return {
        markerBlockId: marker.id,
        ownership: await remove(plan.deletes),
      };
    }
    // 匹配率不足（模板大改/结构漂移）→ 回退 P0 全量分区替换
    // 先插后删（同无标记路径的保底顺序）：插入失败（400/断网）时旧内容仍在，
    // 不会留下只剩 marker 的空 Zotero 区；先删后插一旦插入失败正文即丢
    const oldIds = blocks.slice(0, markerIdx).map((b) => b.id);
    if (!plan && (markdown.trim() || oldIds.length))
      await beforeFirstWrite?.(observedOwnership);
    if (markdown.trim()) await insert(markdown, marker.id);
    return { markerBlockId: marker.id, ownership: await remove(oldIds) };
  }

  // 旧文档缺锚点时无法判断哪些块属于用户，不允许自动接管。
  if (!initialize || blocks.length !== 0) {
    throw new CraftError(
      "Craft 文档缺少可验证的同步锚点，已停止写入并保留原正文。",
      0,
      "CRAFT_ANCHOR_REQUIRED",
    );
  }
  await beforeFirstWrite?.();
  if (markdown.trim()) {
    await client.insertBlocks(docId, markdown, {
      position: "end",
      pageId: docId,
    });
  }
  const markerRes = await client.insertBlocks(
    docId,
    PARTITION_MARKER_MARKDOWN,
    {
      position: "end",
      pageId: docId,
    },
  );
  // Craft 会把 `---` 拆成「分隔线 + 文本」两块：取含短语的文本块，勿取 items[0]
  const markerItems = markerRes.items || [];
  const markerItem =
    markerItems.find((it) =>
      String(it.markdown || "").includes(PARTITION_PHRASE),
    ) ?? markerItems[markerItems.length - 1];
  const newMarkerId = markerItem?.id;
  if (!newMarkerId) {
    throw new CraftError("Craft 未返回同步锚点 ID", 0, "CRAFT_ANCHOR_REQUIRED");
  }
  return { markerBlockId: newMarkerId };
}
