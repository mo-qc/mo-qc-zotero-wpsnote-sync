import {
  isCraftFormulaReadback,
  isCraftPipeTable,
  splitTopLevelBlocks,
} from "../../utils/blockDiff";
import { PARTITION_PHRASE } from "../../utils/partition";
import { CraftError, type CraftBlock, type CraftClient } from "../craftClient";
import {
  normalizeCraftTableMarkdown,
  partitionFingerprint,
} from "./craftPartition";

/** The layout envelope uses the IDs from this verified readback, in order. */
export function verifyApprovedCraftBody(
  verifiedBlocks: readonly CraftBlock[],
  anchorIndex: number,
  approvedBody: string,
  approvedBlockCount?: number,
): CraftBlock[] {
  // Writer inserts top-level markdown blocks. Keep the verified geometry at
  // that same level; nested Craft content cannot be mapped to writer blocks.
  const synchronized = verifiedBlocks.slice(0, anchorIndex);
  const expected = splitTopLevelBlocks(approvedBody);
  const hasReferences = /^[ \t]*(?:>[ \t]*)*\[[^\]\n]+\]:/m.test(approvedBody);
  const ids = new Set(verifiedBlocks.map((block) => block.id));
  const anchors = verifiedBlocks.filter((block) =>
    block.markdown?.includes(PARTITION_PHRASE),
  );
  if (
    anchors.length !== 1 ||
    ids.size !== verifiedBlocks.length ||
    synchronized.length !== expected.length ||
    (approvedBlockCount !== undefined &&
      approvedBlockCount !== synchronized.length) ||
    synchronized.some((block, index) => {
      if (!block.id) return true;
      if (block.markdown === expected[index]) return false;
      // Craft 会去掉独立纯文本方括号的转义；不放宽链接、代码或格式转义。
      const plainBrackets = expected[index]?.match(
        /^\\\[([^\r\n[\]\\`*_<>]+)\\\]$/,
      );
      if (block.content?.length) return true;
      if (isCraftFormulaReadback(expected[index], block.markdown || ""))
        return false;
      if (plainBrackets && block.markdown === `[${plainBrackets[1]}]`)
        return false;
      const approved = expected[index];
      // Numeric citations can lose their escapes outside code and formulas.
      if (hasReferences || approved.includes("`")) return true;
      const segments = approved.split(
        /(\$\$[\s\S]*?\$\$|\$[^$\n]*\$|<[^>\n]*>)/,
      );
      const prose = segments.filter((_, i) => i % 2 === 0).join("\n");
      if (/(?<!\\)(?:\[|\])/.test(prose)) return true;
      // 缺少闭括号的数字引文仍是纯文本；不修改公式或可组成链接的括号。
      if (
        !prose.includes("$") &&
        (prose.match(/(?:\[|\])/g) ?? []).length === 1 &&
        /[ \t]\\\[\d+(?:[,–-]\d+)*[,–-][ \t]/.test(prose)
      ) {
        return (
          block.markdown !==
          segments
            .map((segment, i) =>
              i % 2 ? segment : segment.replace(/[ \t]\\\[/, (m) => m[0] + "["),
            )
            .join("")
        );
      }
      const citations = segments
        .map((segment, i) =>
          i % 2 || segment.includes("$")
            ? segment
            : segment.replace(
                /(?<![!\\\]])\\\[(\d+(?:\s*[,–-]\s*\d+)*)\\\](?![ \t]*[([:])/g,
                "[$1]",
              ),
        )
        .join("");
      return block.markdown !== citations;
    })
  ) {
    throw new CraftError(
      "Craft 写后回读与获批正文不一致，未更新同步基准。",
      0,
      "CRAFT_READBACK_MISMATCH",
    );
  }
  return synchronized;
}

export async function verifyCraftTables(
  client: CraftClient,
  document: CraftBlock,
  anchorIndex: number,
  expectedTables: readonly string[],
  beforeWrite: () => Promise<void>,
): Promise<CraftBlock> {
  let verified = document;
  const verifiedBlocks = document.content || [];
  const managed = verifiedBlocks.slice(0, anchorIndex);
  const tables = managed.filter(
    (block) => block.type === "table" && isCraftPipeTable(block.markdown || ""),
  );
  if (
    tables.length !== expectedTables.length ||
    tables.some(
      (block, index) =>
        normalizeCraftTableMarkdown(block.markdown || "") !==
        normalizeCraftTableMarkdown(expectedTables[index]),
    )
  ) {
    throw new CraftError(
      "Craft 未将目标表格回读为原生表格。",
      0,
      "CRAFT_READBACK_MISMATCH",
    );
  }
  const unformatted = tables.filter(
    (block) => block.tableFormatting?.headerRow !== true,
  );
  if (unformatted.length) {
    for (const table of unformatted) {
      await beforeWrite();
      await client.updateTableFormatting(table.id, true);
    }
    verified = await client.fetchCompleteBlocks(document.id, true);
    const after = verified.content || [];
    if (
      partitionFingerprint(after) !== partitionFingerprint(verifiedBlocks) ||
      tables.some(
        ({ id }) =>
          after.find((block) => block.id === id)?.tableFormatting?.headerRow !==
          true,
      )
    ) {
      throw new CraftError(
        "Craft 回读未确认表头排版，或文档在排版期间发生变化。",
        0,
        "CRAFT_READBACK_MISMATCH",
      );
    }
  }
  return verified;
}
