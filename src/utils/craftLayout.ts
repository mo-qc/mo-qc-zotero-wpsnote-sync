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

export const CRAFT_TEMPLATE_MODULES = [
  { id: "title", label: "文献标题" },
  { id: "metadata", label: "作者与来源" },
  { id: "tags", label: "标签" },
  { id: "abstract", label: "摘要" },
  { id: "notes", label: "我的笔记" },
  { id: "annotations", label: "文献批注" },
  { id: "details", label: "文献详情" },
  { id: "attachments", label: "附件入口" },
] as const;
export type CraftModuleId = (typeof CRAFT_TEMPLATE_MODULES)[number]["id"];
export type CraftTemplate = {
  id: string;
  name: string;
  accent: "ocean" | "forest" | "plum" | "neutral";
  abstractStyle: "callout" | "quote" | "plain";
  detailsStyle: "table" | "list";
  separator: "subtle" | "strong" | "none";
  modules: { id: CraftModuleId; enabled: boolean; heading: string }[];
};
export type CraftTemplates = {
  version: 1;
  enabled: boolean;
  activeId: string;
  templates: CraftTemplate[];
};

export function createCraftTemplate(
  preset: "full" | "quick" | "evidence",
): CraftTemplate {
  const template: CraftTemplate = {
    id: preset,
    name: { full: "完整研读", quick: "速览卡片", evidence: "证据摘录" }[preset],
    accent: preset === "evidence" ? "plum" : "ocean",
    abstractStyle: "callout",
    detailsStyle: preset === "quick" ? "list" : "table",
    separator: "subtle",
    modules: CRAFT_TEMPLATE_MODULES.map(({ id, label }) => ({
      id,
      enabled:
        preset !== "quick" ||
        ["title", "metadata", "tags", "abstract"].includes(id),
      heading: ["title", "metadata", "tags"].includes(id) ? "" : label,
    })),
  };
  if (preset === "evidence") {
    const order: CraftModuleId[] = [
      "title",
      "metadata",
      "tags",
      "annotations",
      "notes",
      "abstract",
      "details",
      "attachments",
    ];
    template.modules.sort((a, b) => order.indexOf(a.id) - order.indexOf(b.id));
  }
  return template;
}

export function parseCraftTemplates(raw: string): CraftTemplates {
  if (!raw.trim())
    return {
      version: 1,
      enabled: false,
      activeId: "full",
      templates: [
        createCraftTemplate("full"),
        createCraftTemplate("quick"),
        createCraftTemplate("evidence"),
      ],
    };
  const value = JSON.parse(raw);
  const fail = () => {
    throw new Error("Craft 模板配置无效，请在同步设置中重新保存模板");
  };
  if (
    !value ||
    value.version !== 1 ||
    typeof value.enabled !== "boolean" ||
    !Array.isArray(value.templates) ||
    !value.templates.length ||
    value.templates.length > 50
  )
    return fail();
  const ids = new Set<string>();
  for (const t of value.templates) {
    if (
      !t ||
      typeof t.id !== "string" ||
      !t.id ||
      ids.has(t.id) ||
      typeof t.name !== "string" ||
      !t.name.trim() ||
      t.name.length > 100 ||
      !["ocean", "forest", "plum", "neutral"].includes(t.accent) ||
      !["callout", "quote", "plain"].includes(t.abstractStyle) ||
      !["table", "list"].includes(t.detailsStyle) ||
      !["subtle", "strong", "none"].includes(t.separator) ||
      !Array.isArray(t.modules) ||
      t.modules.length !== CRAFT_TEMPLATE_MODULES.length ||
      !t.modules.some((m: { enabled?: boolean }) => m?.enabled === true)
    )
      return fail();
    ids.add(t.id);
    const modules = new Set<string>();
    for (const m of t.modules) {
      if (
        !m ||
        !CRAFT_TEMPLATE_MODULES.some(({ id }) => id === m.id) ||
        modules.has(m.id) ||
        typeof m.enabled !== "boolean" ||
        typeof m.heading !== "string" ||
        m.heading.length > 120
      )
        return fail();
      modules.add(m.id);
    }
  }
  if (!ids.has(value.activeId)) return fail();
  return value as CraftTemplates;
}

/** Shared by settings and sync. The legacy reading modes and user XML remain compatible. */
export function renderCraftBody(
  data: ZoteroItemData,
  body: string,
  readingPreset: string,
  templatesJson = "",
) {
  const preset =
    identifyBuiltInBody(body) ??
    (!body.trim() && ["quick", "full", "archive"].includes(readingPreset)
      ? readingPreset
      : undefined);
  const templates = parseCraftTemplates(templatesJson);
  if (templates.enabled)
    return {
      markdown: renderCraftLayout(
        data,
        "full",
        templates.templates.find((t) => t.id === templates.activeId)!,
      ),
      native: true,
    };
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
  template?: CraftTemplate,
): string {
  const compact = preset === "minimal";
  const palette: Record<CraftTemplate["accent"], [string, string]> = {
    ocean: ["#bfdbfe", "#1e3a5f"],
    forest: ["#d6f5f0", "#134e4a"],
    plum: ["#ede9fe", "#4c1d95"],
    neutral: ["#e2e8f0", "#334155"],
  };
  const accent = template ? palette[template.accent] : undefined;
  const blocks = [
    `# ${highlight(text(data.title), ...(accent ?? (["#1e3a5f", "#bfdbfe"] as [string, string])))}`,
  ];
  const modules = new Map<CraftModuleId, string[]>();
  modules.set("title", [...blocks]);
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
    id: CraftModuleId,
  ) => {
    const custom = template?.modules.find((m) => m.id === id);
    const heading = custom ? text(custom.heading) : title;
    const sectionBlocks = [
      ...(template?.separator === "none"
        ? []
        : [template?.separator === "strong" ? "******" : "***"]),
      ...(heading
        ? [
            `## ${highlight(heading, ...(accent ?? ([light, dark] as [string, string])))}`,
          ]
        : []),
      ...content.filter(Boolean),
    ];
    modules.set(id, sectionBlocks);
    blocks.push(...sectionBlocks);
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
  modules.set("metadata", blocks.slice(1));
  const tags = [
    ...new Set(data.tags.map(normalizeCraftLayoutTag).filter(Boolean)),
  ].join(" ");
  if (tags) blocks.push(tags);
  modules.set("tags", tags ? [tags] : []);
  if (preset !== "quick" && data.abstract?.trim())
    section(
      preset === "papernote" ? "📋 研究摘要" : "📋 摘要",
      "#d6f5f0",
      "#134e4a",
      [
        template?.abstractStyle === "quote"
          ? quote([text(data.abstract)])
          : template?.abstractStyle === "plain"
            ? text(data.abstract)
            : `<callout>${text(data.abstract)}</callout>`,
      ],
      "abstract",
    );
  const appendNotes = () => {
    if (compact || !data.notes.length) return;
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
      "notes",
    );
  };
  const annotationsFirst = preset === "archive" || preset === "annotation";
  if (!annotationsFirst) appendNotes();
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
      "annotations",
    );
  }
  if (annotationsFirst) appendNotes();
  if (preset === "quick") return blocks.join("\n\n");
  const details = [
    ["类型", data.itemType],
    ["DOI", data.DOI],
    ["链接", data.url],
    ["引用键", data.citeKey],
    ["Zotero", data.key],
  ].filter((row): row is [string, string] => Boolean(row[1]?.trim()));
  const zoteroLink =
    data.zoteroLink &&
    /^zotero:\/\/select\/(?:library|groups\/\d+)\/items\/[A-Z0-9]{8}$/i.test(
      data.zoteroLink,
    )
      ? data.zoteroLink
      : undefined;
  const detailValue = (label: string, value: string) =>
    label === "Zotero" && zoteroLink
      ? `[${text(value)}](${zoteroLink})`
      : text(value);
  const bibliography =
    template?.detailsStyle === "list"
      ? details
          .map(
            ([label, value]) => `- **${label}** ${detailValue(label, value)}`,
          )
          .join("\n")
      : compact
        ? quote(
            details.map(
              ([label, value]) => `**${label}** ${detailValue(label, value)}`,
            ),
          )
        : [
            "| 字段 | 内容 |",
            "| --- | --- |",
            ...details.map(
              ([label, value]) =>
                `| **${label}** | ${detailValue(label, value).replace(/\|/g, "&#124;")} |`,
            ),
          ].join("\n");
  section(
    preset === "papernote" ? "📚 引用与来源" : "📚 文献详情",
    "#e2e8f0",
    "#334155",
    [bibliography],
    "details",
  );
  const attachmentBlocks: string[] = [];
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
    if (label)
      attachmentBlocks.push(`- 📎 ${url ? `[${label}](${url})` : label}`);
  }
  if (template) {
    if (attachmentBlocks.length)
      section(
        "附件入口",
        "#e2e8f0",
        "#334155",
        attachmentBlocks,
        "attachments",
      );
    const output = template.modules
      .filter((m) => m.enabled)
      .flatMap((m) => modules.get(m.id) ?? [])
      .filter(Boolean);
    if (output[0] === "***" || output[0] === "******") output.shift();
    return output.join("\n\n");
  }
  blocks.push(...attachmentBlocks);
  return blocks.join("\n\n");
}
