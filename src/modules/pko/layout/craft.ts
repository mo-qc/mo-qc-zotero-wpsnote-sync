import { splitTableRow } from "../../../utils/markdown";
import type {
  LayoutBlock,
  PresentationProfile,
  SurfaceLayout,
} from "../../../types/layout";
import type {
  ComposeTree,
  PaperKnowledgeObject,
  PkoBlock,
} from "../../../types/pko";
import {
  craftLayoutHighlight,
  CRAFT_ANNOTATION_COLORS,
  escapeCraftLayoutText,
} from "../../../utils/craftLayout";
import { sanitizeHref } from "../../../utils/xmlHelpers";
import { PARTITION_PHRASE } from "../../../utils/partition";
import { craftInlineToken, splitLayoutSentences } from "./normalize";
import { defaultPresentationProfile } from "./profile";

type CraftLayoutSource = Pick<
  PaperKnowledgeObject,
  | "pkoId"
  | "title"
  | "blocks"
  | "sections"
  | "findings"
  | "userZoneBlockIds"
  | "reauthoringOverrides"
>;

const scientificText = (value: string) =>
  value
    .replace(/&lt;(\/?(?:sup|sub))&gt;/gi, "<$1>")
    .replace(/<(sup|sub)>([^<>]*)<\/\1>/gi, (_, tag: string, body: string) => {
      const chars = "0123456789+-=()";
      const scripts =
        tag.toLowerCase() === "sup" ? "⁰¹²³⁴⁵⁶⁷⁸⁹⁺⁻⁼⁽⁾" : "₀₁₂₃₄₅₆₇₈₉₊₋₌₍₎";
      return /^[0-9+=()-]+$/.test(body)
        ? Array.from(body, (c) => scripts[chars.indexOf(c)]).join("")
        : body;
    });

function htmlTableToMarkdown(value: string): string {
  const rows = [...value.matchAll(/<tr\b[^>]*>([\s\S]*?)<\/tr>/gi)];
  const grid = rows.map(() => [] as string[]);
  rows.forEach((row, y) => {
    let x = 0;
    for (const [, attrs, contents] of row[1].matchAll(
      /<t[dh]\b([^>]*)>([\s\S]*?)<\/t[dh]>/gi,
    )) {
      while (grid[y][x] !== undefined) x++;
      const width = Math.min(
        100,
        Number(/\bcolspan\s*=\s*["']?([1-9]\d*)/i.exec(attrs)?.[1] ?? 1),
      );
      const height = Math.min(
        rows.length - y,
        Number(/\browspan\s*=\s*["']?([1-9]\d*)/i.exec(attrs)?.[1] ?? 1),
      );
      const cell = scientificText(contents)
        .replace(/<br\s*\/?>/gi, " ")
        .replace(/<\/?[a-z][^>]*>/gi, "");
      // MinerU 会把两个 EIS 表头拼进同一个 colspan 单元格。
      const mergedHeader =
        y === 0 && width === 2
          ? /^(\$CPE_(?:\{d\}|d)\/\\Omega\^\{-1\}cm\^\{-2\}s\^(?:\{n\}|n))(R_(?:\{c\}|c)\/\\Omega\s*\\cdot\s*cm\^(?:\{2\}|2)\$)$/.exec(
              cell.trim(),
            )
          : null;
      const values = mergedHeader
        ? [mergedHeader[1] + "$", "$" + mergedHeader[2]]
        : [cell];
      const escaped = values.map((value) =>
        value
          .split(/(\$[^$\r\n]+\$)/)
          .map((part, i) => (i % 2 ? part : escapeCraftLayoutText(part)))
          .join("")
          .trim()
          .replace(/\|/g, "\\|"),
      );
      for (let dy = 0; dy < height; dy++) {
        for (let dx = 0; dx < width; dx++)
          grid[y + dy][x + dx] = dy ? "" : (escaped[dx] ?? "");
      }
      x += width;
    }
  });
  const width = Math.max(0, ...grid.map((row) => row.length));
  if (!width) return "";
  const line = (cells: string[]) => "| " + cells.join(" | ") + " |";
  const result = grid.map((row) =>
    line(Array.from({ length: width }, (_, i) => row[i] ?? "")),
  );
  result.splice(1, 0, line(Array<string>(width).fill("---")));
  return result.join("\n");
}

/** Read-only draft. The writer supplies the envelope only after binding actual IDs. */
export function buildCraftLayout(
  tree: ComposeTree,
  pko: CraftLayoutSource,
  profile: PresentationProfile,
): Pick<SurfaceLayout, "surface" | "blocks" | "diagnostics"> {
  if (tree.pkoId !== pko.pkoId) throw new Error("Layout PKO mismatch");
  const title = escapeCraftLayoutText(pko.title);
  if (!title || title.includes(PARTITION_PHRASE))
    throw new Error("Invalid layout title");
  const blocks: LayoutBlock[] = [];
  const diagnostics: string[] = [];
  const protectedIds = new Set(pko.userZoneBlockIds);
  const emitted = new Set<string>();
  const sectionLevels = new Map(
    pko.sections.map(({ sectionId, level }) => [sectionId, level]),
  );
  const color = (value: string, role: keyof PresentationProfile["palette"]) => {
    const pair = profile.palette[role];
    const valid = pair.every((shade) => /^#[0-9a-f]{6}$/i.test(shade));
    return craftLayoutHighlight(
      value,
      ...(valid ? pair : defaultPresentationProfile.palette[role]),
    );
  };
  const plainText = (value: string) =>
    escapeCraftLayoutText(value).replace(/(?<!\\)\\#(?=[\p{L}\p{N}])/gu, "#");
  const push = (
    role: string,
    markdown: string,
    id: string,
    source?: PkoBlock,
    useAnnotationPalette = true,
  ): LayoutBlock | undefined => {
    if (!markdown.trim()) return;
    if (markdown.includes(PARTITION_PHRASE)) {
      diagnostics.push("reserved-partition-marker");
      return;
    }
    if (
      role === "separator" &&
      (!blocks.length || blocks[blocks.length - 1].role === role)
    )
      return;
    const block: LayoutBlock = {
      role,
      markdown,
      idempotencyKey: `${pko.pkoId}:${id}:craft`,
      layer: "L2",
      ...(role === "title" && { paletteRole: "title" }),
      ...(role === "heading" && { paletteRole: "analysis" }),
      ...(role === "annotation_text" &&
        useAnnotationPalette && { paletteRole: "annotations" }),
      ...(source && {
        pkoBlockId: source.blockId,
        sectionId: source.sectionId,
      }),
    };
    blocks.push(block);
    return block;
  };
  push("title", `# ${color(title, "title")}`, "@title");
  for (const slot of tree.slots) {
    const start = blocks.length;
    const groups = new Map<string, string[]>();
    const groupOf = (source: PkoBlock) => {
      const hex = source.annotationColor?.toLowerCase() ?? "";
      if (!/^#[0-9a-f]{6}$/.test(hex)) return "";
      return (
        source.annotationGroup?.trim() ||
        CRAFT_ANNOTATION_COLORS[hex]?.[0] ||
        `🎨 ${hex}`
      );
    };
    for (const id of new Set(slot.blockIds)) {
      const source = Object.hasOwn(pko.blocks, id) ? pko.blocks[id] : undefined;
      if (
        !source ||
        source.kind !== "annotation" ||
        source.stale ||
        protectedIds.has(id) ||
        emitted.has(id)
      )
        continue;
      const group = groupOf(source);
      if (!group) continue;
      const ids = groups.get(group) ?? [];
      ids.push(id);
      groups.set(group, ids);
    }
    const groupStarts = new Map(
      [...groups].map(([group, ids]) => [ids[0], { group, count: ids.length }]),
    );
    const groupedIds = new Set([...groups.values()].flat());
    const ordered = slot.blockIds.flatMap((id) => {
      const start = groupStarts.get(id);
      return start ? groups.get(start.group)! : groupedIds.has(id) ? [] : [id];
    });
    for (const id of ordered) {
      if (protectedIds.has(id) || emitted.has(id)) continue;
      emitted.add(id);
      const source = Object.hasOwn(pko.blocks, id) ? pko.blocks[id] : undefined;
      const finding = Object.hasOwn(pko.findings, id)
        ? pko.findings[id]
        : undefined;
      if (source?.stale) {
        diagnostics.push("missing-source-block");
        continue;
      }
      if (!source) {
        if (finding && !finding.stale) {
          const states = {
            verified: "已核实",
            passage: "段落级",
            conservative: "保守",
            unverified: "未核实",
          };
          const state = Object.hasOwn(states, finding.citeState)
            ? states[finding.citeState]
            : states.unverified;
          const claim = escapeCraftLayoutText(finding.claim);
          if (claim) {
            const paletteRole =
              finding.citeState === "verified" ? "details" : "difference";
            const block = push(
              "evidence_item",
              `- ${color(state, paletteRole)} · ${claim}`,
              id,
            );
            if (block) block.paletteRole = paletteRole;
          }
        } else diagnostics.push("missing-source-block");
        continue;
      }
      if (source.noteKind) {
        const label = source.noteKind === "analysis" ? "LLM 分析" : "普通笔记";
        push(
          "heading",
          `#### ${label}${source.label ? ` · ${escapeCraftLayoutText(source.label)}` : ""}`,
          `${id}:head`,
          source,
        );
        push("note", source.md ?? "", id, source);
        continue;
      }
      if (source.kind === "annotation") {
        const group = groupStarts.get(id);
        if (group)
          push(
            "annotation_group",
            `### ${plainText(group.group)} · ${group.count} 条`,
            `${id}:group`,
          );
        const hex = source.annotationColor?.toLowerCase() ?? "";
        const validHex = /^#[0-9a-f]{6}$/.test(hex);
        const shade = validHex
          ? (CRAFT_ANNOTATION_COLORS[hex]?.[1] ?? hex)
          : "";
        const highlight = (value: string) => {
          if (!shade) return color(value, "annotations");
          if (!shade.startsWith("#"))
            return `<highlight color="${shade}">${value}</highlight>`;
          const dark =
            shade === "#f19837"
              ? "#fbbf24"
              : `#${[1, 3, 5]
                  .map((i) =>
                    Math.round(
                      (255 + Number.parseInt(shade.slice(i, i + 2), 16)) / 2,
                    )
                      .toString(16)
                      .padStart(2, "0"),
                  )
                  .join("")}`;
          return craftLayoutHighlight(value, shade, dark);
        };
        const page =
          source.pageLabel ?? (source.page == null ? "" : String(source.page));
        const label = page ? `P.${escapeCraftLayoutText(page)}` : "页码未知";
        const anchor = source.annotationPdfAnchor;
        const valid =
          anchor &&
          /^[A-Z0-9]{8}$/i.test(anchor.attachmentKey) &&
          Number.isSafeInteger(anchor.pageIndex) &&
          anchor.pageIndex >= 0 &&
          Number.isSafeInteger(anchor.pageIndex + 1) &&
          (anchor.groupId === undefined ||
            (Number.isSafeInteger(anchor.groupId) && anchor.groupId > 0));
        const route =
          anchor?.groupId === undefined
            ? "library"
            : `groups/${anchor.groupId}`;
        const annotationKey = source.annotationKey;
        const locator = valid
          ? `[${label}](zotero://open-pdf/${route}/items/${anchor.attachmentKey}?page=${anchor.pageIndex + 1}${
              annotationKey && /^[A-Z0-9]{8}$/i.test(annotationKey)
                ? `&annotation=${annotationKey}`
                : ""
            })`
          : label;
        if (valid && (!annotationKey || !/^[A-Z0-9]{8}$/i.test(annotationKey)))
          diagnostics.push("annotation-key-unavailable");
        if (!valid) diagnostics.push("annotation-anchor-unavailable");
        push("annotation_head", `#### 批注 · ${label}`, `${id}:head`, source);
        if (source.text.trim()) {
          const parts = splitLayoutSentences(source.text);
          parts.forEach((part, index) => {
            const quote = part
              .split(/\r\n|\r|\n/)
              .map((line) => {
                const escaped = line
                  .replace(/&/g, "&amp;")
                  .replace(/</g, "&lt;")
                  .replace(/>/g, "&gt;")
                  .replace(/[\\`*_[\]#~]/g, "\\$&");
                return escaped.trim() ? `> ${highlight(escaped)}` : ">";
              })
              .join("\n");
            const numbered = parts.length > 1;
            const partId = numbered ? `${id}:text:${index + 1}` : `${id}:text`;
            // Craft starts a new quote block after a quoted blank line.
            const paragraphs = quote
              .replace(/^(?:>\n)+|(?:\n>)+$/g, "")
              .split(/\n(?:>\n)+/);
            paragraphs.forEach((paragraph, paragraphIndex) =>
              push(
                "annotation_text",
                paragraph,
                paragraphIndex === 0
                  ? partId
                  : `${partId}:quote:${paragraphIndex + 1}`,
                source,
                !shade,
              ),
            );
            if (numbered)
              push(
                "annotation_caption",
                `<caption>（${index + 1}/${parts.length}）</caption>`,
                `${id}:part:${index + 1}`,
                source,
              );
          });
        }
        if (source.annotationComment?.trim()) {
          const comment = source.annotationComment.trim();
          const lines = comment.split(/\r?\n/);
          const separator = /^\|(?:\s*:?-{3,}:?\s*\|)+$/;
          const tableStart = lines.findIndex(
            (line, i) =>
              /^\|[^<>]*\|$/.test(line) && separator.test(lines[i + 1] ?? ""),
          );
          if (tableStart < 0) {
            push(
              "annotation_comment",
              "<caption>💬 " + escapeCraftLayoutText(comment) + "</caption>",
              id + ":comment",
              source,
            );
          } else {
            const columns = splitTableRow(lines[tableStart + 1]).length;
            let end = tableStart;
            while (
              end < lines.length &&
              /^\|[^<>]*\|$/.test(lines[end]) &&
              splitTableRow(lines[end]).length === columns &&
              !/[![\]\x60]/.test(lines[end])
            )
              end++;
            if (end <= tableStart + 1) {
              push(
                "annotation_comment",
                "<caption>💬 " + escapeCraftLayoutText(comment) + "</caption>",
                id + ":comment",
                source,
              );
            } else {
              const intro = escapeCraftLayoutText(
                lines.slice(0, tableStart).join("\n"),
              );
              push(
                "annotation_comment",
                "<caption>💬" + (intro ? " " + intro : "") + "</caption>",
                id + ":comment",
                source,
              );
              const table = push(
                "table",
                lines.slice(tableStart, end).join("\n"),
                id + ":comment:table",
                source,
              );
              if (table) {
                table.needsSecondRequest = true;
                table.postWrite = [
                  {
                    op: "put",
                    payload: { tableFormatting: { headerRow: true } },
                  },
                ];
              }
              const rest = escapeCraftLayoutText(lines.slice(end).join("\n"));
              if (rest)
                push(
                  "annotation_comment",
                  "<caption>" + rest + "</caption>",
                  id + ":comment:rest",
                  source,
                );
            }
          }
        }
        push(
          "annotation_caption",
          `<caption>📄 ${[locator, ...[source.annotationType, ...(source.annotationTags ?? [])].map((value) => plainText(value ?? "")).filter(Boolean)].join(" · ")}</caption>`,
          `${id}:caption`,
          source,
        );
        continue;
      }
      if (source.kind === "figure" || source.kind === "image") {
        const label = escapeCraftLayoutText(
          source.caption || source.label || "图像",
        );
        const reason = source.assetPath
          ? "figure-upload-required"
          : "figure-unavailable";
        diagnostics.push(reason);
        push(
          "figure_caption",
          `<caption>${label} · 图像未同步</caption>`,
          id,
          source,
        );
        continue;
      }
      const original = source.md?.trim() ?? "";
      const native =
        source.kind === "table" && /^<table\b/i.test(original)
          ? htmlTableToMarkdown(original)
          : original;
      if (source.kind === "linkcard") {
        const match = /^\[([^\]\r\n]+)\]\(([^\s()<>]+)\)$/.exec(native);
        if (match) {
          const label = escapeCraftLayoutText(match[1]);
          const href = sanitizeHref(match[2]);
          if (/^https?:\/\/[^/]/i.test(href) && !/[\\"'&]/.test(href)) {
            push("linkcard", `[${label}](${href})`, id, source);
          } else {
            diagnostics.push("unsafe-link-target");
            push("paragraph", label, id, source);
          }
          continue;
        }
      }
      if (
        source.kind === "formula" &&
        /^(?:\$\$[\s\S]+\$\$|\\\[[\s\S]+\\\])$/.test(native) &&
        !/[<>]/.test(native)
      ) {
        const formula = native.slice(2, -2).trim();
        if (formula && !formula.includes("$$")) {
          push(
            "formula",
            formula.includes("\n") ? `$$\n${formula}\n$$` : `$$${formula}$$`,
            id,
            source,
          );
        } else diagnostics.push("unmapped-block:formula");
        continue;
      }
      const code =
        /^(?<fence>`{3,}|~{3,})[a-z0-9_-]*[ \t]*\r?\n[\s\S]*\r?\n\k<fence>[ \t]*$/i;
      if (
        source.kind === "code" &&
        code.test(native) &&
        !native
          .split(/\r?\n/)
          .slice(1, -1)
          .some((line) => /^\s*(?:`{3,}|~{3,})\s*$/.test(line))
      ) {
        push("code", native, id, source);
        continue;
      }
      if (source.kind === "formula" && /^\$[^$<>\r\n]+\$$/.test(native)) {
        push("formula", native, id, source);
        continue;
      }
      if (source.kind === "list" || source.kind === "checkbox") {
        const item =
          /^([-+*]|[1-9]\d{0,8}\.)[ \t]+(?:\[([ xX])\][ \t]+)?([^\r\n]+)$/.exec(
            native,
          );
        const value = escapeCraftLayoutText(item?.[3] ?? source.text);
        const depth = Number.isInteger(source.listLevel)
          ? Math.min(20, Math.max(0, source.listLevel!))
          : 0;
        const marker =
          source.kind === "checkbox"
            ? `- [${item?.[2]?.toLowerCase() === "x" ? "x" : " "}]`
            : source.listStyle === "numbered" || item?.[1].endsWith(".")
              ? item?.[1].endsWith(".")
                ? item[1]
                : "1."
              : "-";
        if (value)
          push(
            source.kind,
            `${"  ".repeat(depth)}${marker} ${value}`,
            id,
            source,
          );
        continue;
      }
      const rows = source.kind === "table" ? native.split(/\r?\n/) : [];
      const columns = rows[1] ? splitTableRow(rows[1]).length : 0;
      if (
        source.kind === "table" &&
        rows.length >= 2 &&
        rows.every(
          (row) =>
            /^\|[^<>]*\|$/.test(row) && splitTableRow(row).length === columns,
        ) &&
        /^\|(?:\s*:?-{3,}:?\s*\|)+$/.test(rows[1]) &&
        !/[![\]`]/.test(native)
      ) {
        const block = push("table", native, id, source);
        if (block) {
          block.needsSecondRequest = true;
          block.postWrite = [
            { op: "put", payload: { tableFormatting: { headerRow: true } } },
          ];
        }
        continue;
      }
      const override = pko.reauthoringOverrides?.find(
        (entry) =>
          entry.blockId === source.blockId && entry.slotId === slot.slotId,
      );
      if (source.kind === "paragraph" || source.kind === "quote") {
        const parts = splitLayoutSentences(
          scientificText(override?.text ?? source.text),
        );
        parts.forEach((part, index) => {
          const text = (segment: string) =>
            plainText(segment.replace(/(?<!\\)\\\*/g, "*"));
          const value = text(part);
          if (!value) return;
          const paragraph = part
            .trim()
            .split(
              new RegExp(
                "(" + craftInlineToken.source + ")",
                craftInlineToken.flags,
              ),
            )
            .map((segment, i) => {
              if (i % 2 && segment.startsWith("$") && !/[<>]/.test(segment))
                return segment;
              if (i % 2 && !segment.startsWith("$")) {
                if (!/^https?:/i.test(segment) && segment.includes("@")) {
                  const address = segment.replace(/\\_/g, "_");
                  return "[" + address + "](mailto:" + address + ")";
                }
                const url = segment.replace(/^(https?:)[ \t]+/i, "$1");
                const href = /^www\./i.test(url) ? "http://" + url : url;
                return "[" + url + "](" + href + ")";
              }
              const escaped = text(segment);
              return (
                (escaped && /^\s/.test(segment) ? " " : "") +
                escaped +
                (/\s$/.test(segment) ? " " : "")
              );
            })
            .join("");
          push(
            source.kind,
            source.kind === "quote" ? "> " + value : paragraph,
            parts.length > 1 ? `${id}:part:${index + 1}` : id,
            source,
          );
        });
        continue;
      }
      let label = override?.text ?? source.text;
      if (source.kind === "heading") {
        label = label.replace(/^#{1,6}\s+/, "");
        const overlay =
          /(?:\s*(?:<sup>|&lt;sup&gt;)[^<]*?(?:<\/sup>|&lt;\/sup&gt;))+\s*$/i.exec(
            label,
          );
        if (overlay?.index) {
          const original = label.slice(0, overlay.index).trim();
          const duplicate = scientificText(overlay[0])
            .trim()
            .replace(/\s+/g, " ");
          if (duplicate.length >= 8 && original.startsWith(duplicate))
            label = original;
        }
      } else if (source.kind === "caption") {
        label = scientificText(label);
        const marker = /^(?:Figure|Fig\.?|Table)\s+\d+\.\s*/i.exec(label);
        if (marker) {
          const repeated = label.lastIndexOf(marker[0]);
          if (repeated > 0) {
            const normalize = (value: string) =>
              value.replace(/[‐‑]/g, "-").replace(/\s+/g, " ").trim();
            const prefix = normalize(label.slice(0, repeated)).replace(
              /\.$/,
              "",
            );
            const copy = label.slice(repeated);
            if (normalize(copy).startsWith(prefix)) {
              // Strip an overlapping tail only when it repeats the end of the copy.
              const period = copy.lastIndexOf(".", copy.length - 2);
              const tail = copy.slice(period + 1).trim();
              label =
                period >= 0 &&
                tail &&
                normalize(copy.slice(0, period + 1)).endsWith(tail)
                  ? copy.slice(0, period + 1)
                  : copy;
            }
          }
        }
      }
      const text = escapeCraftLayoutText(scientificText(label));
      if (source.kind === "separator") push("separator", "***", id, source);
      else if (!text) continue;
      else if (source.kind === "caption")
        push("caption", `<caption>${text}</caption>`, id, source);
      else if (source.kind === "callout")
        push("callout", `<callout>${text}</callout>`, id, source);
      else if (source.kind === "heading") {
        const level = Math.max(
          3,
          (sectionLevels.get(source.sectionId) ?? 1) + 1,
        );
        push(
          "heading",
          `${"#".repeat(level)} ${color(text, "analysis")}`,
          id,
          source,
        );
      } else diagnostics.push(`unmapped-block:${source.kind}`);
    }
    while (
      blocks.length > start &&
      blocks[blocks.length - 1].role === "separator"
    )
      blocks.pop();
    if (slot.slotId === "evidence-ledger" && tree.unprocessed)
      push("paragraph", "未加工", "@evidence-unprocessed");
    const heading = escapeCraftLayoutText(slot.heading);
    if (
      blocks.length > start &&
      heading &&
      !heading.includes(PARTITION_PHRASE)
    ) {
      const role =
        slot.slotId === "user-annotations" ? "annotations" : "analysis";
      blocks.splice(start, 0, {
        role: "section",
        paletteRole: role,
        markdown: `## ${color(heading, role)}`,
        idempotencyKey: `${pko.pkoId}:@slot:${slot.slotId}:craft`,
        layer: "L2",
      });
    }
  }
  const reasonLabels: Record<string, string> = {
    "reserved-partition-marker": "保留区标记冲突：该块未展示",
    "missing-source-block": "源块缺失或已失效",
    "annotation-anchor-unavailable": "批注无可验证的 PDF 页锚点",
    "annotation-key-unavailable": "批注定位未绑定原始批注键，仅定位到 PDF 页",
    "figure-upload-required": "本地图像未上传，仅展示图注",
    "figure-unavailable": "图像不可用，仅展示图注",
    "unsafe-link-target": "链接目标不符合安全规则，仅展示文字",
  };
  if (diagnostics.length) {
    const heading = push(
      "difference",
      `## ${color("⚠️ 同步差异", "difference")}`,
      "@difference",
    );
    if (heading) heading.paletteRole = "difference";
    for (const [index, reason] of diagnostics.entries()) {
      push(
        "difference_item",
        `- ${reasonLabels[reason] ?? "块类型或格式暂不支持"}`,
        `@difference:${index + 1}`,
      );
    }
  }
  return { surface: "craft", blocks, diagnostics };
}
