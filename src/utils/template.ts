/**
 * 轻量级模板引擎，用于自定义同步到 WPS 笔记的 XML 内容。
 *
 * 支持的语法：
 *   {{field}}          转义输出
 *   {{{field}}}        原样输出（用于已有 XML/HTML）
 *   {{#if field}}...{{else}}...{{/if}}
 *   {{#unless field}}...{{else}}...{{/unless}}
 *   {{#each list}}...{{/each}}
 *
 * 每个 {{#each}} 块内部可使用 {{this}}、{{field}} 访问当前项。
 */

import type {
  ZoteroItemData,
  ZoteroAttachment,
  ZoteroNote,
  ZoteroAnnotation,
} from "./xmlBuilder";
import { escapeXml, paragraph, link } from "./xmlHelpers";
import { markdownToWpsXml, splitMarkdownByTable } from "./markdown";
import { htmlToWpsXml } from "./htmlToWps";
import { getPref, getColorSemanticMap } from "./prefs";

export { getDefaultTitleTemplate, getDefaultBodyTemplate };

const wpsAnnotationPalette = new Map([
  ["#ffd400", ["#FAF1E6", "#FEC794", "#FBF5B3"]],
  ["#f19837", ["#FAF1E6", "#FEC794", "#F8D7B7"]],
  ["#ff6666", ["#FAE6E6", "#F2A7A7", "#F7C7D3"]],
  ["#e56eee", ["#FAE6E6", "#F2A7A7", "#F7C7D3"]],
  ["#5fb236", ["#E6FAEB", "#AFE3BB", "#DFF0C4"]],
  ["#2ea8e5", ["#E6EEFA", "#98C1FF", "#D9EEFB"]],
  ["#a28ae5", ["#F5EBFA", "#E5B5FD", "#E6D6F0"]],
]);
function enrichAnnotation(a: ZoteroAnnotation) {
  const commentSplit = a.comment ? splitMarkdownByTable(a.comment) : null;
  const [readingCardBackground, readingCardBorder] = wpsAnnotationPalette.get(
    a.color?.toLowerCase() || "",
  ) ?? ["#E6EEFA", "#98C1FF"];
  const anchor = a.pdfAnchor;
  const pdfSection = anchor?.groupId ? `groups/${anchor.groupId}` : "library";
  const pdfLink =
    anchor &&
    link(
      `zotero://open-pdf/${pdfSection}/items/${anchor.attachmentKey}?page=${anchor.pageIndex + 1}&annotation=${encodeURIComponent(a.key)}`,
      isChineseLocale() ? "定位原文" : "Open at source",
    );
  return {
    ...a,
    readingCardBackground,
    readingCardBorder,
    pdfLink,
    typeLabel: annotationTypeLabel(a.type),
    textParagraph: a.text ? paragraph(a.text) : "",
    commentParagraph: a.comment ? paragraph(a.comment) : "",
    commentXml: a.comment ? markdownToWpsXml(a.comment) : "",
    commentHasTable: !!commentSplit?.table,
    commentBeforeTableXml: commentSplit?.before || "",
    commentTableXml: commentSplit?.table || "",
    commentAfterTableXml: commentSplit?.after || "",
    tagsJoined: a.tags.join(" · "),
    tagsXml: a.tags.map(tagToXml).join(""),
    hasText: !!a.text,
    hasComment: !!a.comment,
    hasImage: a.type === "image" && !!a.imageAttachmentKey,
    // caption 灰字内嵌的原文：转义 markdown 记号，防止原文被二次解析
    textMd: a.text ? a.text.replace(/([\\`*_~[\]])/g, "\\$1") : "",
    pageIndex:
      a.position?.pageIndex !== undefined
        ? String(a.position.pageIndex + 1)
        : a.pageLabel,
  };
}

function annotationTypeLabel(type: string): string {
  if (isChineseLocale()) {
    const labels: Record<string, string> = {
      highlight: "高亮",
      note: "批注",
      underline: "下划线",
      text: "文本",
      image: "截图",
      ink: "墨迹",
    };
    return labels[type] || type;
  }
  const labels: Record<string, string> = {
    highlight: "Highlight",
    note: "Note",
    underline: "Underline",
    text: "Text",
    image: "Image",
    ink: "Ink",
  };
  return labels[type] || type;
}

function tagToXml(tag: string): string {
  let normalized = String(tag || "")
    .normalize("NFC")
    .trim();
  if (!normalized) return "";
  if (!normalized.startsWith("#")) {
    normalized = "#" + normalized;
  }
  // WPS <tag> 要求：不能有空格、方括号；多级用 / 分隔；
  // 另按 WPS 标签规范剔除控制字符与 emoji，并把 \ : * ? " < > | 归为 "_"
  normalized = normalized
    .replace(/[\p{Cc}\p{Extended_Pictographic}]/gu, "")
    .replace(/[\\:*?"<>|]/g, "_")
    .replace(/\s+/g, "/")
    .replace(/[[\]]/g, "");

  // 限制每级最多 20 字，最多 10 级
  const parts = normalized.slice(1).split("/").slice(0, 10);
  const limited = parts.map((p) => p.slice(0, 20));
  normalized = "#" + limited.join("/");

  if (normalized === "#") return "";
  // 标签名来自用户数据，必须转义，否则 & < 会直接破坏整篇 XML
  return `<tag>${escapeXml(normalized)}</tag>`;
}

function annotationColorName(color?: string): string {
  if (isChineseLocale()) {
    const names: Record<string, string> = {
      "#ff6666": "红色",
      "#ff8c19": "橙色",
      "#f19837": "橙色",
      "#ffd400": "黄色",
      "#ffff00": "黄色",
      "#5fb236": "绿色",
      "#74b856": "绿色",
      "#7fba00": "绿色",
      "#2ea8e5": "蓝色",
      "#a28ae5": "紫色",
      "#e56eee": "粉色",
      "#ffc0cb": "粉色",
      "#f198b2": "玫红",
      "#ee8574": "珊瑚色",
      "#1bb981": "青绿色",
      "#45cfb9": "青绿色",
      "#aaaaaa": "灰色",
      "#000000": "黑色",
    };
    return names[(color || "").toLowerCase()] || "";
  }
  const names: Record<string, string> = {
    "#ff6666": "Red",
    "#ff8c19": "Orange",
    "#f19837": "Orange",
    "#ffd400": "Yellow",
    "#ffff00": "Yellow",
    "#5fb236": "Green",
    "#74b856": "Green",
    "#7fba00": "Green",
    "#2ea8e5": "Blue",
    "#a28ae5": "Purple",
    "#e56eee": "Pink",
    "#ffc0cb": "Pink",
    "#f198b2": "Rose",
    "#ee8574": "Coral",
    "#1bb981": "Teal",
    "#45cfb9": "Teal",
    "#aaaaaa": "Gray",
    "#000000": "Black",
  };
  return names[(color || "").toLowerCase()] || "";
}

function groupAnnotationsByPage(annotations: ZoteroAnnotation[]) {
  const groups = new Map<
    string,
    {
      attachmentKey?: string;
      pageLabel: string;
      items: ZoteroAnnotation[];
    }
  >();
  for (const ann of annotations) {
    const attachmentKey = ann.pdfAnchor?.attachmentKey;
    const groupKey = JSON.stringify([attachmentKey ?? "", ann.pageLabel]);
    let group = groups.get(groupKey);
    if (!group) {
      group = { attachmentKey, pageLabel: ann.pageLabel, items: [] };
      groups.set(groupKey, group);
    }
    group.items.push(ann);
  }
  return [...groups.values()];
}

function groupAnnotationsByColor(
  annotations: ZoteroAnnotation[],
): { color: string; colorName: string; items: ZoteroAnnotation[] }[] {
  // 分组名：用户颜色语义映射优先（colorSemanticMap），回落默认色名；
  // 按分组名归并——映射可把多个同义色变体合成一组（如多个绿色 → "核心结论"）
  const semantic = getColorSemanticMap();
  const nameOf = (hex?: string): string =>
    semantic[
      String(hex || "")
        .trim()
        .toLowerCase()
    ] || annotationColorName(hex);
  const groups = new Map<
    string,
    { color: string; items: ZoteroAnnotation[] }
  >();
  for (const ann of annotations) {
    const key = nameOf(ann.color) || ann.color || "default";
    const entry = groups.get(key) || {
      color: ann.color || "#ffd400",
      items: [],
    };
    entry.items.push(ann);
    groups.set(key, entry);
  }
  return Array.from(groups.entries()).map(([key, entry]) => ({
    color: entry.color,
    colorName: key === "default" ? "" : key,
    items: entry.items,
  }));
}

function isTruthy(value: any): boolean {
  if (Array.isArray(value)) return value.length > 0;
  if (typeof value === "number") return value !== 0 && !Number.isNaN(value);
  if (typeof value === "boolean") return value;
  return !!value;
}

function getValue(ctx: any, path: string): any {
  if (path === "this") return ctx;
  if (path === ".") return ctx;
  const parts = path.split(".");
  let value = ctx;
  for (const part of parts) {
    if (value == null) return undefined;
    value = value[part];
  }
  return value;
}

type TemplateNode =
  | { type: "text"; value: string }
  | { type: "each"; path: string; children: TemplateNode[] }
  | {
      type: "if";
      path: string;
      children: TemplateNode[];
      elseChildren?: TemplateNode[];
    }
  | {
      type: "unless";
      path: string;
      children: TemplateNode[];
      elseChildren?: TemplateNode[];
    }
  | { type: "var"; path: string; raw: boolean };

function tokenizeTemplate(template: string): TemplateNode[] {
  const tokens: TemplateNode[] = [];
  const regex =
    /\{\{#each\s+([-\w.]+)\}\}|\{\{\/each\}\}|\{\{#if\s+([-\w.]+)\}\}|\{\{#unless\s+([-\w.]+)\}\}|\{\{else\}\}|\{\{\/if\}\}|\{\{\/unless\}\}|\{\{\{([-\w.]+)\}\}\}|\{\{([-\w.]+)\}\}/g;

  let lastIndex = 0;
  let match: RegExpExecArray | null;
  while ((match = regex.exec(template)) !== null) {
    if (match.index > lastIndex) {
      tokens.push({
        type: "text",
        value: template.slice(lastIndex, match.index),
      });
    }

    if (match[1]) {
      tokens.push({ type: "each", path: match[1], children: [] });
    } else if (match[0] === "{{/each}}") {
      tokens.push({ type: "text", value: "{{/each}}" });
    } else if (match[2]) {
      tokens.push({ type: "if", path: match[2], children: [] });
    } else if (match[3]) {
      tokens.push({ type: "unless", path: match[3], children: [] });
    } else if (match[0] === "{{else}}") {
      tokens.push({ type: "text", value: "{{else}}" });
    } else if (match[0] === "{{/if}}") {
      tokens.push({ type: "text", value: "{{/if}}" });
    } else if (match[0] === "{{/unless}}") {
      tokens.push({ type: "text", value: "{{/unless}}" });
    } else if (match[4]) {
      tokens.push({ type: "var", path: match[4], raw: true });
    } else if (match[5]) {
      tokens.push({ type: "var", path: match[5], raw: false });
    }

    lastIndex = regex.lastIndex;
  }

  if (lastIndex < template.length) {
    tokens.push({ type: "text", value: template.slice(lastIndex) });
  }

  return tokens;
}

function parseTemplate(tokens: TemplateNode[]): TemplateNode[] {
  type Frame = {
    nodes: TemplateNode[];
    elseNodes?: TemplateNode[];
    type?: "each" | "if";
    inElse?: boolean;
  };
  const stack: Frame[] = [{ nodes: [] }];

  function currentNodes(): TemplateNode[] {
    const frame = stack[stack.length - 1];
    return frame.inElse ? frame.elseNodes || frame.nodes : frame.nodes;
  }

  function pushNode(token: TemplateNode) {
    currentNodes().push(token);
  }

  // 关闭块时取父 frame 的"当前"末尾节点：必须考虑父 frame 是否处于
  // else 分支——嵌套块若 push 在 elseNodes 里，从 nodes 取会挂错节点，
  // 导致嵌套块 children 丢失（else 分支内的 {{#if}} 内容被静默吞掉）
  function parentLastNode(): TemplateNode | undefined {
    const parent = stack[stack.length - 1];
    const nodes = parent.inElse
      ? parent.elseNodes || parent.nodes
      : parent.nodes;
    return nodes[nodes.length - 1];
  }

  for (const token of tokens) {
    if (token.type === "text" && token.value === "{{/each}}") {
      const frame = stack.pop();
      if (!frame || frame.type !== "each") {
        throw new Error("Unexpected {{/each}}");
      }
      const block = parentLastNode();
      if (block && block.type === "each") {
        block.children = frame.nodes;
      }
    } else if (token.type === "text" && token.value === "{{else}}") {
      const frame = stack[stack.length - 1];
      if (!frame || frame.type !== "if") {
        throw new Error("Unexpected {{else}}");
      }
      frame.inElse = true;
      frame.elseNodes = [];
    } else if (
      token.type === "text" &&
      (token.value === "{{/if}}" || token.value === "{{/unless}}")
    ) {
      const frame = stack.pop();
      if (!frame || frame.type !== "if") {
        throw new Error(`Unexpected ${token.value}`);
      }
      const block = parentLastNode();
      if (block && (block.type === "if" || block.type === "unless")) {
        block.children = frame.nodes;
        if (frame.elseNodes) {
          block.elseChildren = frame.elseNodes;
        }
      }
    } else if (token.type === "each") {
      pushNode(token);
      stack.push({ nodes: [], type: "each" });
    } else if (token.type === "if" || token.type === "unless") {
      pushNode(token);
      stack.push({ nodes: [], type: "if" });
    } else {
      pushNode(token);
    }
  }

  if (stack.length !== 1) {
    throw new Error("Unclosed template block");
  }

  return stack[0].nodes;
}

function renderNodes(nodes: TemplateNode[], ctx: any, root: any): string {
  return nodes.map((node) => renderNode(node, ctx, root)).join("");
}

function renderNode(node: TemplateNode, ctx: any, root: any): string {
  if (node.type === "text") {
    return node.value;
  }
  if (node.type === "var") {
    const value = getValue(ctx, node.path) ?? getValue(root, node.path);
    if (value === undefined || value === null) return "";
    return node.raw ? String(value) : escapeXml(String(value));
  }
  if (node.type === "each") {
    const list = getValue(ctx, node.path) ?? getValue(root, node.path);
    if (!Array.isArray(list) || !list.length) return "";
    return list
      .map((item: any) => renderNodes(node.children, item, root))
      .join("");
  }
  if (node.type === "if") {
    const value = getValue(ctx, node.path) ?? getValue(root, node.path);
    return isTruthy(value)
      ? renderNodes(node.children, ctx, root)
      : renderNodes(node.elseChildren || [], ctx, root);
  }
  if (node.type === "unless") {
    const value = getValue(ctx, node.path) ?? getValue(root, node.path);
    return isTruthy(value)
      ? renderNodes(node.elseChildren || [], ctx, root)
      : renderNodes(node.children, ctx, root);
  }
  return "";
}

/** 标题/正文模板在每次同步都被重复解析，按模板串缓存 AST（节点渲染期只读） */
const TEMPLATE_AST_CACHE_MAX = 50;
const templateAstCache = new Map<string, TemplateNode[]>();

function renderTemplate(template: string, ctx: any, root: any): string {
  let nodes = templateAstCache.get(template);
  if (!nodes) {
    nodes = parseTemplate(tokenizeTemplate(template));
    if (templateAstCache.size >= TEMPLATE_AST_CACHE_MAX) {
      const oldest = templateAstCache.keys().next();
      if (!oldest.done) templateAstCache.delete(oldest.value);
    }
    templateAstCache.set(template, nodes);
  }
  return renderNodes(nodes, ctx, root);
}

/** 惰性派生字段：只有模板真正引用时才计算，且每次渲染至多算一次 */
function defineLazy(
  target: Record<string, unknown>,
  key: string,
  compute: () => unknown,
): void {
  let computed = false;
  let value: unknown;
  Object.defineProperty(target, key, {
    enumerable: true,
    configurable: true,
    get() {
      if (!computed) {
        value = compute();
        computed = true;
      }
      return value;
    },
  });
}

export function renderItemTemplate(
  template: string,
  item: ZoteroItemData,
): string {
  // 批注派生数据共享：普通列表 / 按页分组 / 按颜色分组都引用同一份 enrich 结果，
  // 序号用 Map 取（旧实现 indexOf 在分组里是 O(A²)）
  const seqByAnnotation = new Map<ZoteroAnnotation, number>();
  item.annotations.forEach((a, i) => seqByAnnotation.set(a, i + 1));
  const seqOf = (a: ZoteroAnnotation) => seqByAnnotation.get(a) ?? 0;
  const enrichCache = new Map<
    ZoteroAnnotation,
    ReturnType<typeof enrichAnnotation>
  >();
  const enrichOnce = (a: ZoteroAnnotation) => {
    let cached = enrichCache.get(a);
    if (!cached) {
      cached = enrichAnnotation(a);
      enrichCache.set(a, cached);
    }
    return cached;
  };

  // 提供一些便于模板使用的别名和派生字段
  const enriched: Record<string, unknown> = {
    ...item,
    itemKey: item.key,
    zoteroLink: item.zoteroLink || "",
    authors: item.creators.join("; "),
    yearOrDate: item.year || item.date || "",
    hasDOI: !!item.DOI,
    hasURL: !!item.url,
    hasAbstract: !!item.abstract,
    hasAttachments: item.attachments.length > 0,
    hasNotes: item.notes.length > 0,
    hasTags: item.tags.length > 0,
    hasAnnotations: item.annotations.length > 0,
    // each 循环内可能用到的帮助字段
    attachments: item.attachments.map((a) => ({
      ...a,
      isPDF: a.isPDF || a.contentType === "application/pdf",
      attachmentLink:
        link(
          a.isPDF
            ? item.groupID
              ? `zotero://open-pdf/groups/${item.groupID}/items/${a.key}`
              : item.libraryID === 1 || item.libraryID === undefined
                ? `zotero://open-pdf/library/items/${a.key}`
                : a.url || ""
            : a.url ||
                (item.groupID
                  ? `zotero://select/groups/${item.groupID}/items/${a.key}`
                  : item.libraryID === 1 || item.libraryID === undefined
                    ? `zotero://select/library/items/${a.key}`
                    : ""),
          a.title,
        ) || escapeXml(a.title),
      zoteroOpenLink: link(
        item.zoteroLink &&
          /^zotero:\/\/open-pdf\/(?:library|groups\/\d+)\/items\//.test(
            item.zoteroLink,
          )
          ? item.zoteroLink.replace(/items\/[^/?]+/, `items/${a.key}`)
          : item.groupID
            ? `zotero://open-pdf/groups/${item.groupID}/items/${a.key}`
            : item.libraryID === 1 || item.libraryID === undefined
              ? `zotero://open-pdf/library/items/${a.key}`
              : "",
        a.isPDF ? "在 Zotero 中打开 PDF" : "在 Zotero 中打开",
      ),
    })),
    doiLink: item.DOI
      ? link(`https://doi.org/${encodeURIComponent(item.DOI)}`, item.DOI)
      : "",
    urlLink: item.url ? link(item.url, item.url) : "",
    abstractParagraph: item.abstract ? paragraph(item.abstract) : "",
    tagsJoined: item.tags.join(" · "),
    // 文档头标签行：复用 tagToXml 规范化（Zotero 标签名可能自带 #，防双井号）
    tagsXmlDoc: item.tags.map((t) => tagToXml(t)).join(" "),
    annotationCount: item.annotations.length,
    noteCount: item.notes.length,
  };
  defineLazy(enriched, "notes", () =>
    item.notes.map((n) => {
      const title = n.title?.trim().replace(/\s+/g, " ");
      const firstHeading = n.content.match(
        /^\s*(?:<(?:div|section)\b[^>]*>\s*)*<h[1-6]\b[^>]*>([^<]*)<\/h[1-6]>/i,
      )?.[1];
      const readingTitle =
        title && firstHeading?.trim().replace(/\s+/g, " ") !== escapeXml(title)
          ? n.title
          : "";
      return {
        ...n,
        readingTitle,
        plainText: n.content
          .replace(/<br\s*\/?>/gi, "\n")
          .replace(/<\/p>/gi, "\n")
          .replace(/<[^>]+>/g, "")
          .replace(/&nbsp;/g, " "),
        contentParagraph: htmlToWpsXml(n.content),
        get craftContentParagraph() {
          return htmlToWpsXml(n.content, { craftCaptions: true });
        },
        get wpsReadingNote() {
          return htmlToWpsXml(n.content, { headingBase: readingTitle ? 4 : 3 });
        },
        get craftReadingNote() {
          return htmlToWpsXml(n.content, {
            craftCaptions: true,
            headingBase: readingTitle ? 4 : 3,
          });
        },
        hasImages: Array.isArray(n.images) && n.images.length > 0,
        imageCount: Array.isArray(n.images) ? n.images.length : 0,
      };
    }),
  );
  defineLazy(enriched, "annotations", () =>
    item.annotations.map((a) => ({
      ...enrichOnce(a),
      seq: seqOf(a),
    })),
  );
  defineLazy(enriched, "annotationGroups", () => {
    const groups = groupAnnotationsByPage(item.annotations);
    const multipleAttachments =
      new Set(groups.map((group) => group.attachmentKey).filter(Boolean)).size >
      1;
    const titles = multipleAttachments
      ? new Map(
          item.attachments.map((attachment) => [
            attachment.key,
            attachment.title,
          ]),
        )
      : new Map<string, string>();
    return groups.map((g) => ({
      pageLabel: g.pageLabel,
      attachmentTitle: g.attachmentKey
        ? titles.get(g.attachmentKey)
        : undefined,
      items: g.items.map((a) => ({ ...enrichOnce(a), seq: seqOf(a) })),
    }));
  });
  defineLazy(enriched, "annotationGroupsByColor", () =>
    groupAnnotationsByColor(item.annotations).map((g) => ({
      wpsGroupColor:
        wpsAnnotationPalette.get(g.color.toLowerCase())?.[2] ?? "#E6E6E6",
      color: g.color,
      colorName: g.colorName,
      count: g.items.length,
      items: g.items.map((a) => {
        const seq = seqOf(a);
        const ea = enrichOnce(a);
        // 相邻批注交替色：批注正文色底 + 无批注卡元信息条同色轮换，
        // Craft callout 不可调色，用行内 highlight 色块切分长串
        const altColor = seq % 2 === 1 ? "mint" : "yellow";
        const [wpsCardBackground, wpsCardBorder, wpsCardHighlight] =
          wpsAnnotationPalette.get(a.color?.toLowerCase() || "") ?? [
            "#EBEBEB",
            "#C5C5C5",
            "#E6E6E6",
          ];
        return {
          ...ea,
          seq,
          altColor,
          wpsCardBackground,
          wpsCardBorder,
          wpsCardHighlight,
          bgAlpha: seq % 2 === 1 ? "1F" : "33",
          commentBeforeTableXml: ea.commentBeforeTableXml
            ? // 段内已有 fontHighlightColor 时跳过包色底（highlight 不能嵌套，
              // 嵌套会被 Craft 400 拒绝导致整篇同步失败）
              ea.commentBeforeTableXml
                .split(/(<p>)/)
                .map((seg) =>
                  seg === "<p>" || !seg.startsWith("<p>")
                    ? seg
                    : seg.includes("fontHighlightColor")
                      ? seg
                      : seg
                          .replace(
                            /<p>/,
                            `<p><span fontHighlightColor="${altColor}">`,
                          )
                          .replace(/<\/p>/, "</span></p>"),
                )
                .join("")
            : "",
        };
      }),
    })),
  );

  let rendered = renderTemplate(template, enriched, enriched);

  // 清理空标签和连续空行
  rendered = rendered
    .replace(/<p>\s*<\/p>/g, "")
    .replace(/<h[1-6]>\s*<\/h[1-6]>/g, "")
    .replace(/\n\s*\n/g, "\n");

  return rendered;
}

const DEFAULT_TITLE_TEMPLATE = "[Zotero] {{title}}";

// —— 阅读预设共享片段（EN）——
const META_HEAD_EN = `<h1><span fontColor="#0E52D4">{{title}}</span></h1>
<columns><column columnBackgroundColor="#EBF2FF"><p><strong>Publication</strong></p>
{{#if authors}}<p><strong>Authors</strong> {{authors}}</p>{{/if}}
{{#if publicationTitle}}<p><strong>Journal</strong> {{publicationTitle}}</p>{{/if}}
{{#if yearOrDate}}<p><strong>Date</strong> {{yearOrDate}}</p>{{/if}}
</column><column columnBackgroundColor="#F2F2F2"><p><strong>Reading materials</strong></p>
<p>{{annotationCount}} annotations · {{noteCount}} notes</p>
</column></columns>
{{#if hasTags}}<p>{{{tagsXmlDoc}}}</p>{{/if}}`;

const NOTES_EN = `{{#if hasNotes}}
<h2><span fontHighlightColor="#FEF3C7">✏️ My Notes</span></h2>
{{#each notes}}
{{#if title}}<h3>{{title}}</h3>{{/if}}
{{{contentParagraph}}}
{{#if hasImages}}<p><span fontColor="#8A8F98">🖼 {{imageCount}} images (local screenshots: open in Zotero)</span></p>{{/if}}
{{/each}}
{{/if}}`;

const ANNOTATIONS_EN = `{{#if hasAnnotations}}
<h2><span fontHighlightColor="#EDE9FE">💡 Annotations · {{annotationCount}}</span></h2>
{{#each annotationGroupsByColor}}
{{#if colorName}}<h3><span fontHighlightColor="{{wpsGroupColor}}">{{colorName}} · {{count}}</span></h3>{{/if}}
{{#each items}}
<highlightBlock emoji="{{#if comment}}💡{{else}}📝{{/if}}" highlightBlockBackgroundColor="{{wpsCardBackground}}" highlightBlockBorderColor="{{wpsCardBorder}}">
{{#if comment}}{{{commentBeforeTableXml}}}{{{commentAfterTableXml}}}
<p><span fontHighlightColor="#E6E6E6">📎 Source · {{typeLabel}}{{#if pageIndex}} · P.{{pageIndex}}{{/if}}</span>{{#if hasText}} <em>{{textMd}}</em>{{/if}}</p>
{{else}}
{{#if hasText}}{{{textParagraph}}}{{/if}}
<p><span fontHighlightColor="{{wpsCardHighlight}}">📎 {{typeLabel}}{{#if pageIndex}} · P.{{pageIndex}}{{/if}}</span></p>
{{/if}}
{{#if tags}}<p>{{{tagsXml}}}</p>{{/if}}
</highlightBlock>
{{#if commentHasTable}}{{{commentTableXml}}}{{/if}}
{{/each}}
{{/each}}
{{/if}}`;

const ABSTRACT_EN = `{{#if hasAbstract}}
<h2><span fontHighlightColor="#D6F5F0">📋 Abstract</span></h2>
<highlightBlock emoji="📋" highlightBlockBackgroundColor="#E6EEFA" highlightBlockBorderColor="#98C1FF">
{{{abstractParagraph}}}
</highlightBlock>
{{/if}}`;

const ATTACHMENTS_EN = `{{#if hasAttachments}}
<h2><span fontHighlightColor="#DBEAFE">📎 Attachments</span></h2>
<ul>
{{#each attachments}}<li>📄 {{title}}{{#if isPDF}} · {{{zoteroOpenLink}}}{{/if}}</li>{{/each}}
</ul>
{{/if}}`;

const BIB_EN = `<h2><span fontHighlightColor="#E2E8F0">📚 Bibliographic Details</span></h2>
<blockquote>{{#if itemType}}<span fontColor="#2563EB"><strong>Type</strong></span> {{itemType}}
{{/if}}{{#if hasDOI}}<span fontColor="#2563EB"><strong>DOI</strong></span> {{{doiLink}}}
{{/if}}{{#if hasURL}}<span fontColor="#2563EB"><strong>URL</strong></span> {{{urlLink}}}
{{/if}}{{#if citeKey}}<span fontColor="#2563EB"><strong>BibTeX</strong></span> {{citeKey}}
{{/if}}<span fontColor="#2563EB"><strong>Zotero</strong></span> {{itemKey}}</blockquote>`;

const DEFAULT_BODY_TEMPLATE_EN = `${META_HEAD_EN}
${ABSTRACT_EN}
${NOTES_EN}
${ANNOTATIONS_EN}
${ATTACHMENTS_EN}
${BIB_EN}`;

/** 速览版：元信息 + 笔记 + 批注（去摘要/附件/文献信息，适合快速翻阅） */
const QUICK_BODY_TEMPLATE_EN = `${META_HEAD_EN}
${NOTES_EN}
${ANNOTATIONS_EN}`;

/** 归档版：摘要前置 + 全量结构（适合长期留存、完整回溯） */
const ARCHIVE_BODY_TEMPLATE_EN = `${META_HEAD_EN}
${ABSTRACT_EN}
${ANNOTATIONS_EN}
${NOTES_EN}
${ATTACHMENTS_EN}
${BIB_EN}`;

// —— 阅读预设共享片段（ZH）——
const META_HEAD_ZH = `<h1><span fontColor="#0E52D4">{{title}}</span></h1>
<columns><column columnBackgroundColor="#EBF2FF"><p><strong>出版信息</strong></p>
{{#if authors}}<p><strong>作者</strong> {{authors}}</p>{{/if}}
{{#if publicationTitle}}<p><strong>期刊</strong> {{publicationTitle}}</p>{{/if}}
{{#if yearOrDate}}<p><strong>发表时间</strong> {{yearOrDate}}</p>{{/if}}
</column><column columnBackgroundColor="#F2F2F2"><p><strong>研读材料</strong></p>
<p>{{annotationCount}} 条标注 · {{noteCount}} 篇笔记</p>
</column></columns>
{{#if hasTags}}<p>{{{tagsXmlDoc}}}</p>{{/if}}`;

const NOTES_ZH = `{{#if hasNotes}}
<h2><span fontHighlightColor="#FEF3C7">✏️ 我的笔记</span></h2>
{{#each notes}}
{{#if title}}<h3>{{title}}</h3>{{/if}}
{{{contentParagraph}}}
{{#if hasImages}}<p><span fontColor="#8A8F98">🖼 {{imageCount}} 张图片（本地截图请在 Zotero 中查看）</span></p>{{/if}}
{{/each}}
{{/if}}`;

const ANNOTATIONS_ZH = `{{#if hasAnnotations}}
<h2><span fontHighlightColor="#EDE9FE">💡 文献批注 · {{annotationCount}} 条</span></h2>
{{#each annotationGroupsByColor}}
{{#if colorName}}<h3><span fontHighlightColor="{{wpsGroupColor}}">{{colorName}} · {{count}} 条</span></h3>{{/if}}
{{#each items}}
<highlightBlock emoji="{{#if comment}}💡{{else}}📝{{/if}}" highlightBlockBackgroundColor="{{wpsCardBackground}}" highlightBlockBorderColor="{{wpsCardBorder}}">
{{#if comment}}{{{commentBeforeTableXml}}}{{{commentAfterTableXml}}}
<p><span fontHighlightColor="#E6E6E6">📎 原文 · {{typeLabel}}{{#if pageIndex}} · P.{{pageIndex}}{{/if}}</span>{{#if hasText}} <em>{{textMd}}</em>{{/if}}</p>
{{else}}
{{#if hasText}}{{{textParagraph}}}{{/if}}
<p><span fontHighlightColor="{{wpsCardHighlight}}">📎 {{typeLabel}}{{#if pageIndex}} · P.{{pageIndex}}{{/if}}</span></p>
{{/if}}
{{#if tags}}<p>{{{tagsXml}}}</p>{{/if}}
</highlightBlock>
{{#if commentHasTable}}{{{commentTableXml}}}{{/if}}
{{/each}}
{{/each}}
{{/if}}`;

const ABSTRACT_ZH = `{{#if hasAbstract}}
<h2><span fontHighlightColor="#D6F5F0">📋 摘要</span></h2>
<highlightBlock emoji="📋" highlightBlockBackgroundColor="#E6EEFA" highlightBlockBorderColor="#98C1FF">
{{{abstractParagraph}}}
</highlightBlock>
{{/if}}`;

const ATTACHMENTS_ZH = `{{#if hasAttachments}}
<h2><span fontHighlightColor="#DBEAFE">📎 附件</span></h2>
<ul>
{{#each attachments}}<li>📄 {{title}}{{#if isPDF}} · {{{zoteroOpenLink}}}{{/if}}</li>{{/each}}
</ul>
{{/if}}`;

const BIB_ZH = `<h2><span fontHighlightColor="#E2E8F0">📚 文献详情</span></h2>
<blockquote>{{#if itemType}}<span fontColor="#2563EB"><strong>类型</strong></span> {{itemType}}
{{/if}}{{#if hasDOI}}<span fontColor="#2563EB"><strong>DOI</strong></span> {{{doiLink}}}
{{/if}}{{#if hasURL}}<span fontColor="#2563EB"><strong>链接</strong></span> {{{urlLink}}}
{{/if}}{{#if citeKey}}<span fontColor="#2563EB"><strong>BibTeX</strong></span> {{citeKey}}
{{/if}}<span fontColor="#2563EB"><strong>Zotero</strong></span> {{itemKey}}</blockquote>`;

const DEFAULT_BODY_TEMPLATE_ZH = `${META_HEAD_ZH}
${ABSTRACT_ZH}
${NOTES_ZH}
${ANNOTATIONS_ZH}
${ATTACHMENTS_ZH}
${BIB_ZH}`;

/** 速览版：元信息 + 笔记 + 批注（去摘要/附件/文献信息，适合快速翻阅） */
const QUICK_BODY_TEMPLATE_ZH = `${META_HEAD_ZH}
${NOTES_ZH}
${ANNOTATIONS_ZH}`;

/** 归档版：摘要前置 + 全量结构（适合长期留存、完整回溯） */
const ARCHIVE_BODY_TEMPLATE_ZH = `${META_HEAD_ZH}
${ABSTRACT_ZH}
${ANNOTATIONS_ZH}
${NOTES_ZH}
${ATTACHMENTS_ZH}
${BIB_ZH}`;

function isChineseLocale(): boolean {
  try {
    return Zotero.locale?.toLowerCase().startsWith("zh") || false;
  } catch {
    return false;
  }
}

function getDefaultTitleTemplate(): string {
  return DEFAULT_TITLE_TEMPLATE;
}

function getDefaultBodyTemplate(): string {
  const zh = isChineseLocale();
  // 阅读预设：quick=速览 / full=研读（默认）/ archive=归档
  let preset = "full";
  try {
    preset = String(getPref("readingPreset") || "full");
  } catch {
    preset = "full";
  }
  if (preset === "quick") {
    return zh ? QUICK_BODY_TEMPLATE_ZH : QUICK_BODY_TEMPLATE_EN;
  }
  if (preset === "archive") {
    return zh ? ARCHIVE_BODY_TEMPLATE_ZH : ARCHIVE_BODY_TEMPLATE_EN;
  }
  return zh ? DEFAULT_BODY_TEMPLATE_ZH : DEFAULT_BODY_TEMPLATE_EN;
}

export interface TemplatePreset {
  id: string;
  name: string;
  titleTemplate: string;
  bodyTemplate: string;
}

/** 模板预设：点击填充到设置页模板框，可继续手改 */
export const TEMPLATE_PRESETS: TemplatePreset[] = [
  {
    id: "minimal",
    name: "极简卡片",
    titleTemplate: "{{title}}",
    bodyTemplate: `<h1>{{title}}</h1>
<p>{{authors}}{{#if yearOrDate}} · {{yearOrDate}}{{/if}}</p>
{{#if publicationTitle}}<p>{{publicationTitle}}</p>{{/if}}
{{#if hasDOI}}<p>DOI: {{{doiLink}}}</p>{{/if}}
{{#if hasURL}}<p>{{{urlLink}}}</p>{{/if}}
{{#if hasAbstract}}
<h2>摘要</h2>
{{{abstractParagraph}}}
{{/if}}`,
  },
  {
    id: "full",
    name: "富文本全量（默认）",
    titleTemplate: DEFAULT_TITLE_TEMPLATE,
    bodyTemplate: isChineseLocale()
      ? DEFAULT_BODY_TEMPLATE_ZH
      : DEFAULT_BODY_TEMPLATE_EN,
  },
  {
    id: "annotation",
    name: "批注研读版",
    titleTemplate: "[批注] {{title}}",
    bodyTemplate: `<h1>{{title}}</h1>
<p>{{authors}}{{#if yearOrDate}} · {{yearOrDate}}{{/if}}{{#if publicationTitle}} · {{publicationTitle}}{{/if}}</p>
{{#if hasAbstract}}
<h2>摘要</h2>
{{{abstractParagraph}}}
{{/if}}
{{#if hasAnnotations}}
<h2>文献批注（按颜色分组）</h2>
{{#each annotationGroupsByColor}}
{{#if colorName}}<h3>{{colorName}}</h3>{{/if}}
{{#each items}}
<highlightBlock emoji="📝" highlightBlockBackgroundColor="{{wpsCardBackground}}" highlightBlockBorderColor="{{wpsCardBorder}}">
<p><strong>[{{typeLabel}}]</strong></p>
{{{textParagraph}}}
{{#if comment}}<p><strong>我的批注</strong></p>{{{commentBeforeTableXml}}}{{{commentAfterTableXml}}}{{/if}}
</highlightBlock>
{{#if commentHasTable}}{{{commentTableXml}}}{{/if}}
{{/each}}
{{/each}}
{{/if}}
{{#if hasNotes}}
<h2>文献笔记</h2>
{{#each notes}}
{{#if title}}<h3>{{title}}</h3>{{/if}}
{{{contentParagraph}}}
{{/each}}
{{/if}}`,
  },
  {
    id: "notes",
    name: "读书笔记版",
    titleTemplate: "[笔记] {{title}}",
    bodyTemplate: `<h1>{{title}}</h1>
<p>{{authors}}{{#if yearOrDate}} · {{yearOrDate}}{{/if}}</p>
{{#if hasNotes}}
<h2>我的笔记</h2>
{{#each notes}}
{{#if title}}<h3>{{title}}</h3>{{/if}}
{{{contentParagraph}}}
{{/each}}
{{/if}}
{{#if hasAbstract}}
<h2>摘要备查</h2>
{{{abstractParagraph}}}
{{/if}}
{{#if hasAnnotations}}
<h2>划线摘录</h2>
{{#each annotationGroupsByColor}}
{{#each items}}
{{{textParagraph}}}
{{#if comment}}<p><strong>批注：</strong>{{{commentBeforeTableXml}}}{{{commentAfterTableXml}}}</p>{{/if}}
{{/each}}
{{/each}}
{{/if}}
{{#if hasTags}}
<h2>标签</h2>
<p>{{tagsJoined}}</p>
{{/if}}`,
  },
  {
    // PaperNote 风格（参考 jackhanyuan/zotero-better-plugin 的 PaperNote 模板）：
    // 元数据表格交替行底色 + 期刊红字 + 三分区阅读骨架。
    // 说明：卷(期)页码字段引擎未提取、Note Date 动态时间会破坏增量跳过，故不复刻。
    id: "papernote",
    name: "PaperNote 风格",
    titleTemplate: "[PaperNote] {{title}}",
    bodyTemplate: `<h1><span fontColor="#193C47" fontHighlightColor="#EEF9FD">{{#if yearOrDate}}({{yearOrDate}}) {{/if}}{{title}}</span></h1>
<table>
<tr><td><p><span fontHighlightColor="#DBEEDD"><span fontColor="#193C47"><strong>Author:</strong></span> {{authors}}</span></p></td></tr>
<tr><td><p><span fontHighlightColor="#F3FAF4"><span fontColor="#193C47"><strong>Journal:</strong></span>{{#if publicationTitle}} <span fontColor="#FF0000">{{publicationTitle}}</span>{{#if yearOrDate}}, {{yearOrDate}}{{/if}}{{else}}{{#if yearOrDate}} {{yearOrDate}}{{/if}}{{/if}}</span></p></td></tr>
{{#if zoteroLink}}
<tr><td><p><span fontHighlightColor="#DBEEDD"><span fontColor="#193C47"><strong>Local Link:</strong></span> <a href="{{{zoteroLink}}}">Open in Zotero</a></span></p></td></tr>
{{/if}}
{{#if hasDOI}}
<tr><td><p><span fontHighlightColor="#F3FAF4"><span fontColor="#193C47"><strong>DOI:</strong></span> {{{doiLink}}}</span></p></td></tr>
{{else}}{{#if hasURL}}
<tr><td><p><span fontHighlightColor="#F3FAF4"><span fontColor="#193C47"><strong>URL:</strong></span> {{{urlLink}}}</span></p></td></tr>
{{/if}}{{/if}}
{{#if hasAbstract}}
<tr><td><p><span fontColor="#193C47"><strong>Abstract:</strong></span></p>{{{abstractParagraph}}}</td></tr>
{{/if}}
{{#if hasTags}}
<tr><td><p><span fontHighlightColor="#DBEEDD"><span fontColor="#193C47"><strong>Tags:</strong></span> {{{tagsXmlDoc}}}</span></p></td></tr>
{{/if}}
</table>
<h2><span fontColor="#E0FFFF" fontHighlightColor="#66CDAA">📜 Research Core</span></h2>
<blockquote>Tips: What was done, what problem was solved, innovations and shortcomings?</blockquote>
<h3>⚙️ Content</h3>
<h3>💡 Innovations</h3>
<h3>🧩 Shortcomings</h3>
<h2><span fontColor="#20B2AA" fontHighlightColor="#AFEEEE">🔁 Research Content</span></h2>
<h3>💧 Data</h3>
<h3>👩‍💻 Method</h3>
<h3>🔬 Experiment</h3>
<h3>📜 Conclusion</h3>
<h2><span fontColor="#004D99" fontHighlightColor="#87CEFA">🤔 Personal Summary</span></h2>
<blockquote>Tips: What aspects did you question, how do you think it can be improved?</blockquote>
<h3>🙋 Key Records</h3>
<h3>📌 To be resolved</h3>
<h3>💭 Thought Inspiration</h3>`,
  },
];

/** Only exact built-in bodies opt into Craft layouts; keep edited XML custom. */
export function identifyBuiltInBody(body: string): string | undefined {
  const normalized = body.replace(/\r\n/g, "\n").trim();
  if (
    [DEFAULT_BODY_TEMPLATE_EN, DEFAULT_BODY_TEMPLATE_ZH].some(
      (template) => template.trim() === normalized,
    )
  )
    return "full";
  if (
    [QUICK_BODY_TEMPLATE_EN, QUICK_BODY_TEMPLATE_ZH].some(
      (template) => template.trim() === normalized,
    )
  )
    return "quick";
  if (
    [ARCHIVE_BODY_TEMPLATE_EN, ARCHIVE_BODY_TEMPLATE_ZH].some(
      (template) => template.trim() === normalized,
    )
  )
    return "archive";
  return TEMPLATE_PRESETS.find(
    (preset) => preset.bodyTemplate.trim() === normalized,
  )?.id;
}
