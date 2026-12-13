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
import { splitLayoutSentences } from "./normalize";
import { defaultPresentationProfile } from "./profile";

type CraftLayoutSource = Pick<
  PaperKnowledgeObject,
  "pkoId" | "title" | "blocks" | "sections" | "findings" | "userZoneBlockIds"
>;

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
    const ordered =
      slot.slotId === "web-sources"
        ? []
        : slot.blockIds.flatMap((id) => {
            const start = groupStarts.get(id);
            return start
              ? groups.get(start.group)!
              : groupedIds.has(id)
                ? []
                : [id];
          });
    if (slot.slotId === "web-sources") {
      const unavailable =
        slot.rendered.trim() === "宿主未提供网页来源" ||
        slot.rendered.trim() === "未加工：宿主未提供网页来源";
      if (unavailable) {
        diagnostics.push("web-sources-unavailable");
        push("paragraph", slot.rendered.trim(), "@web-sources-unavailable");
      } else if (!slot.rendered.trim()) {
        diagnostics.push("web-sources-unavailable");
      } else {
        for (const [index, entry] of slot.rendered.split("\n\n").entries()) {
          const safe = entry
            .split("\n")
            .map((line) => escapeCraftLayoutText(line))
            .filter(Boolean)
            .join(" · ");
          const findingId = slot.blockIds[index] ?? `web-source-${index + 1}`;
          push("web_source", safe, `web-source:${findingId}:${index + 1}`);
        }
      }
    }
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
      if (source.kind === "annotation") {
        const group = groupStarts.get(id);
        if (group)
          push(
            "annotation_group",
            `### ${escapeCraftLayoutText(group.group)} · ${group.count} 条`,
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
            push(
              "annotation_text",
              quote,
              numbered ? `${id}:text:${index + 1}` : `${id}:text`,
              source,
              !shade,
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
        if (source.annotationComment?.trim())
          push(
            "annotation_comment",
            `<caption>💬 ${escapeCraftLayoutText(source.annotationComment)}</caption>`,
            `${id}:comment`,
            source,
          );
        push(
          "annotation_caption",
          `<caption>📄 ${[locator, ...[source.annotationType, ...(source.annotationTags ?? [])].map((value) => escapeCraftLayoutText(value ?? "")).filter(Boolean)].join(" · ")}</caption>`,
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
      const native = source.md?.trim() ?? "";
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
      if (source.kind === "paragraph" || source.kind === "quote") {
        const parts = splitLayoutSentences(source.text);
        parts.forEach((part, index) => {
          const value = escapeCraftLayoutText(part);
          if (!value) return;
          push(
            source.kind,
            source.kind === "quote"
              ? value
                  .split(/\r?\n/)
                  .map((line) => `> ${line}`)
                  .join("\n")
              : value,
            parts.length > 1 ? `${id}:part:${index + 1}` : id,
            source,
          );
        });
        continue;
      }
      const text = escapeCraftLayoutText(
        source.kind === "heading"
          ? source.text.replace(/^#{1,6}\s+/, "")
          : source.text,
      );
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
    "web-sources-unavailable": "宿主未提供网页来源；没有生成或验证网页补注",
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
