import { wpsXmlToCraftMarkdown } from "./craftMarkdown";
import { identifyBuiltInBody } from "./template";
import { buildNoteXml, type ZoteroItemData } from "./xmlBuilder";

export const escapeCraftLayoutText = (value: string) =>
  value
    .replace(/\s+/g, " ")
    .trim()
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/[\\`*_[\]#~]/g, "\\$&");

export const craftLayoutHighlight = (
  value: string,
  light: string,
  dark: string,
) => `<highlight color="${light}" colorDark="${dark}">${value}</highlight>`;

export const CRAFT_ANNOTATION_COLORS: Record<string, [string, string]> = {
  "#ffd400": ["🟨 黄色", "yellow"],
  "#ff6666": ["🟥 红色", "red"],
  "#5fb236": ["🟩 绿色", "green"],
  "#2ea8e5": ["🟦 蓝色", "blue"],
  "#a28ae5": ["🟪 紫色", "purple"],
  "#e56eee": ["🟪 品红", "pink"],
  "#aaaaaa": ["⬜ 灰色", "gray"],
  "#f19837": ["🟧 橙色", "#f19837"],
};

const text = escapeCraftLayoutText;
const highlight = craftLayoutHighlight;

export function normalizeCraftLayoutTag(raw: string): string {
  const tag = raw
    .replace(/^#+/, "")
    .trim()
    .replace(/[\s/\\()（）[\]{}<>|,]+/g, "_")
    .replace(/_+/g, "_")
    .replace(/^_|_$/g, "");
  return tag && /^[\p{L}\p{N}_-]+$/u.test(tag) ? `#${tag}` : "";
}

/** Shared by settings and sync. The legacy reading modes and user XML remain compatible. */
export function renderCraftBody(
  data: ZoteroItemData,
  body: string,
  readingPreset: string,
) {
  const preset =
    identifyBuiltInBody(body) ??
    (!body.trim() && readingPreset === "full" ? "full" : undefined);
  return preset
    ? { markdown: renderCraftLayout(data, preset), native: true }
    : {
        markdown: wpsXmlToCraftMarkdown(buildNoteXml(data, body)),
        native: false,
      };
}

export function renderCraftLayout(
  data: ZoteroItemData,
  preset = "full",
): string {
  const compact = preset === "minimal";
  const blocks = [`# ${highlight(text(data.title), "#1e3a5f", "#bfdbfe")}`];
  const quote = (lines: string[]) =>
    lines
      .filter(Boolean)
      .map((line) => `> ${line}`)
      .join("\n");
  const section = (
    title: string,
    light: string,
    dark: string,
    content: string[],
  ) => {
    blocks.push(
      "***",
      `## ${highlight(title, light, dark)}`,
      ...content.filter(Boolean),
    );
  };
  blocks.push(
    quote([
      data.creators.length ? `**作者** ${text(data.creators.join("、"))}` : "",
      [data.publicationTitle, data.year]
        .filter(Boolean)
        .map((v) => text(v!))
        .join(" · "),
      compact
        ? ""
        : `📝 ${data.annotations.length} 条标注 · 📄 ${data.notes.length} 篇笔记`,
    ]),
  );
  const tags = [
    ...new Set(data.tags.map(normalizeCraftLayoutTag).filter(Boolean)),
  ].join(" ");
  if (tags) blocks.push(tags);
  if (data.abstract?.trim())
    section(
      preset === "papernote" ? "📋 研究摘要" : "📋 摘要",
      "#d6f5f0",
      "#134e4a",
      [`<callout>${text(data.abstract)}</callout>`],
    );
  if (!compact && data.notes.length) {
    const notes = wpsXmlToCraftMarkdown(
      buildNoteXml(
        data,
        `{{#each notes}}<h3>{{#if title}}{{title}}{{else}}笔记{{/if}}</h3>{{{contentParagraph}}}{{#if hasImages}}<caption>🖼 {{imageCount}} 张图片，请在 Zotero 中查看</caption>{{/if}}{{/each}}`,
      ),
      true,
    );
    section(
      `✏️ ${preset === "notes" ? "读书笔记" : preset === "papernote" ? "研究笔记" : "我的笔记"} · ${data.notes.length} 篇`,
      "#fef3c7",
      "#78350f",
      [notes],
    );
  }
  if (!compact && data.annotations.length) {
    const groups = new Map<string, typeof data.annotations>();
    const sorted = [...data.annotations].sort((a, b) =>
      a.sortIndex && b.sortIndex
        ? a.sortIndex.localeCompare(b.sortIndex)
        : (a.position?.pageIndex ?? Infinity) -
          (b.position?.pageIndex ?? Infinity),
    );
    for (const ann of sorted) {
      const color = (ann.color || "").toLowerCase();
      const group = groups.get(color) || [];
      group.push(ann);
      groups.set(color, group);
    }
    const content: string[] = [];
    for (const [color, group] of groups) {
      const explicit = /^#[0-9a-f]{6}$/.test(color);
      const [name, shade] =
        CRAFT_ANNOTATION_COLORS[color] ??
        (explicit ? [`🎨 ${color}`, color] : ["未标色", "gray"]);
      content.push(`### ${name} · ${group.length} 条`);
      group.forEach((ann, index) => {
        const page = ann.pageLabel ? `P.${text(ann.pageLabel)}` : "页码未知";
        content.push(
          `#### ${text(ann.type)} · ${page} · ${index + 1}/${group.length}`,
        );
        const chunks = Array.from(ann.text.trim());
        const count = Math.ceil(chunks.length / 1500);
        for (let i = 0; i < count; i++) {
          const part = text(chunks.slice(i * 1500, (i + 1) * 1500).join(""));
          if (part)
            content.push(
              `> ${count > 1 ? `(${i + 1}/${count}) ` : ""}<highlight color="${shade}"${shade.startsWith("#") ? ' colorDark="#fbbf24"' : ""}>${part}</highlight>`,
            );
        }
        if (ann.comment.trim())
          content.push(`<caption>💬 ${text(ann.comment)}</caption>`);
        const tags = ann.tags
          .map(normalizeCraftLayoutTag)
          .filter(Boolean)
          .join(" ");
        content.push(
          `<caption>📄 ${page}${tags ? ` · ${tags}` : ""}${ann.type === "image" || ann.type === "ink" ? " · 图像未同步，请在 Zotero 中查看" : ""}</caption>`,
        );
      });
    }
    section(
      `💡 ${preset === "annotation" ? "批注研读" : preset === "notes" ? "划线摘录" : "文献批注"} · ${data.annotations.length} 条`,
      "#ede9fe",
      "#4c1d95",
      content,
    );
  }
  section(
    preset === "papernote" ? "📚 引用与来源" : "📚 文献详情",
    "#e2e8f0",
    "#334155",
    [
      quote([
        data.itemType ? `**类型** ${text(data.itemType)}` : "",
        data.DOI ? `**DOI** ${text(data.DOI)}` : "",
        data.url ? `**链接** ${text(data.url)}` : "",
        data.citeKey ? `**引用键** ${text(data.citeKey)}` : "",
        `**Zotero** ${text(data.key)}`,
      ]),
    ],
  );
  for (const attachment of compact ? [] : data.attachments) {
    const label = text(attachment.title) || text(attachment.key);
    const route =
      /^zotero:\/\/(?:select|open-pdf)\/(library|groups\/\d+)\/items\//.exec(
        data.zoteroLink || "",
      )?.[1];
    const path =
      route ||
      (data.groupID
        ? `groups/${data.groupID}`
        : data.libraryID === 1 || data.libraryID === undefined
          ? "library"
          : "");
    const url =
      attachment.isPDF && path && /^[A-Z0-9]{8}$/i.test(attachment.key)
        ? `zotero://open-pdf/${path}/items/${attachment.key}`
        : "";
    if (label) blocks.push(`- 📎 ${url ? `[${label}](${url})` : label}`);
  }
  return blocks.join("\n\n");
}
