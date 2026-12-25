import { parseCraftTemplates, renderCraftBody } from "./craftLayout";
import { wpsXmlToCraftMarkdown } from "./craftMarkdown";
import { getPref } from "./prefs";
import {
  readReadingTemplate,
  readingOrder,
  readReadingStyles,
  type ReadingTemplate,
} from "./readingTemplate";
import { buildNoteXml, link, type ZoteroItemData } from "./xmlBuilder";

type IndexMetadata = Partial<
  Record<
    | "authors"
    | "year"
    | "publication"
    | "tags"
    | "sourceUrl"
    | "doi"
    | "dateAdded"
    | "publicationType",
    string
  >
>;

type ReadingTarget = "craft" | "wps";

export function renderReadingBody(
  data: ZoteroItemData,
  target: ReadingTarget,
  bodyTemplate = String(getPref("bodyTemplate") || ""),
  preset = String(getPref("readingPreset") || "full"),
  craftTemplates = String(getPref("craftTemplatesJson") || ""),
  explicitBody = false,
  template: ReadingTemplate | null = readReadingTemplate(target),
  indexFields?: IndexMetadata,
): { content: string; native: boolean } {
  if (
    explicitBody ||
    (!template &&
      usesLegacyReadingLayout(target, bodyTemplate, preset, craftTemplates))
  ) {
    if (target === "wps")
      return { content: buildNoteXml(data, bodyTemplate), native: false };
    const body = renderCraftBody(
      data,
      bodyTemplate,
      preset === "auto" ? "full" : preset,
      craftTemplates,
    );
    return { content: body.markdown, native: body.native };
  }

  const styles = readReadingStyles(template?.styles);
  const nativeIndex =
    target === "craft" && styles.metadata === "native"
      ? indexFields
      : undefined;
  const zh = Zotero.locale?.toLowerCase().startsWith("zh");
  const labels = zh
    ? {
        notes: "阅读笔记",
        abstract: "摘要",
        annotations: "批注与摘录",
        links: "来源与附件",
        authors: "作者",
        added: "入库日期",
        publication: "出处",
        page: "页",
        unpaged: "未标页码",
        comment: "批注",
        source: "文献网页",
        pdf: "打开 PDF",
        images: "图片 · 在 Zotero 查看",
      }
    : {
        notes: "Reading notes",
        abstract: "Abstract",
        annotations: "Annotations",
        links: "Sources and attachments",
        authors: "Authors",
        added: "Date added",
        publication: "Publication",
        page: "Page",
        unpaged: "Unpaginated",
        comment: "Comment",
        source: "Publication page",
        pdf: "Open PDF",
        images: "Images · open in Zotero",
      };
  const imageHint =
    target === "craft"
      ? "{{#if hasImages}}<caption>" +
        labels.images +
        " ({{imageCount}})</caption>{{/if}}"
      : "";
  const callout = (body: string) =>
    '<highlightBlock highlightBlockBackgroundColor="#FAF1E6" highlightBlockBorderColor="#FEC794">' +
    body +
    "</highlightBlock>";
  const abstract =
    styles.abstract === "callout"
      ? callout("{{{abstractParagraph}}}")
      : styles.abstract === "quote"
        ? "<blockquote>{{abstract}}</blockquote>"
        : "{{{abstractParagraph}}}";
  const byPage = styles.annotations === "pages";
  const colored = styles.annotations === "color" && target === "wps";
  const grouped = byPage || colored;
  const annotationHeading =
    "<p><strong>" +
    (byPage
      ? "{{typeLabel}}"
      : "{{#if pageLabel}}" +
        labels.page +
        " {{pageLabel}}{{else}}{{typeLabel}}{{/if}}") +
    "</strong>{{#if tags}} · {{{tagsXml}}}{{/if}}" +
    (grouped ? "{{#if pdfLink}} · {{{pdfLink}}}{{/if}}" : "") +
    "</p>";
  const annotationText =
    byPage || styles.annotations === "quote"
      ? "<blockquote>{{text}}</blockquote>"
      : "<p>{{text}}</p>";
  const excerpt =
    annotationHeading + "{{#if hasText}}" + annotationText + "{{/if}}";
  const comment = grouped
    ? "{{#if hasComment}}<p><strong>" +
      labels.comment +
      "</strong></p>{{{commentXml}}}{{/if}}"
    : "{{{commentXml}}}";
  const annotation = colored
    ? '<highlightBlock highlightBlockBackgroundColor="{{readingCardBackground}}" highlightBlockBorderColor="{{readingCardBorder}}">' +
      excerpt +
      "</highlightBlock>" +
      comment
    : (styles.annotations === "card" ? callout(excerpt) : excerpt) + comment;
  const annotations = byPage
    ? "{{#each annotationGroups}}<h3>{{#if pageLabel}}" +
      labels.page +
      " {{pageLabel}}{{else}}" +
      labels.unpaged +
      "{{/if}}{{#if attachmentTitle}} · {{attachmentTitle}}{{/if}}</h3>{{#each items}}" +
      annotation +
      "{{/each}}{{/each}}"
    : "{{#each annotations}}" + annotation + "{{/each}}";
  const noteBody =
    styles.notes === "nested"
      ? target === "craft"
        ? "{{{craftReadingNote}}}"
        : "{{{wpsReadingNote}}}"
      : target === "craft"
        ? "{{{craftContentParagraph}}}"
        : "{{{contentParagraph}}}";
  const sections = {
    notes:
      "{{#if hasNotes}}<h2>" +
      labels.notes +
      "</h2>{{#each notes}}" +
      (styles.notes === "nested"
        ? "{{#if readingTitle}}<h3>{{readingTitle}}</h3>{{/if}}"
        : "{{#if title}}<h3>{{title}}</h3>{{/if}}") +
      noteBody +
      imageHint +
      "{{/each}}{{/if}}",
    abstract:
      "{{#if hasAbstract}}<h2>" +
      labels.abstract +
      "</h2>" +
      abstract +
      "{{/if}}",
    annotations:
      "{{#if hasAnnotations}}<h2>" +
      labels.annotations +
      "</h2>" +
      annotations +
      "{{/if}}",
  };
  const authors =
    nativeIndex?.authors || !data.creators.length
      ? ""
      : "{{#if authors}}<p>" +
        (styles.metadata === "card"
          ? "<strong>" + labels.authors + "</strong> · "
          : "") +
        "{{authors}}</p>{{/if}}";
  const year =
    (nativeIndex?.year && data.year) || (!data.year && !data.date)
      ? ""
      : "{{yearOrDate}}";
  const publication = nativeIndex?.publication
    ? ""
    : "<em>{{publicationTitle}}</em>";
  const publicationLine =
    publication && data.publicationTitle
      ? "<p>" +
        (styles.metadata === "card"
          ? "<strong>" + labels.publication + "</strong> · "
          : "") +
        publication +
        (year ? "{{#if yearOrDate}} · " + year + "{{/if}}" : "") +
        "</p>"
      : year
        ? "{{#if yearOrDate}}<p>" + year + "</p>{{/if}}"
        : "";
  const tags =
    nativeIndex?.tags || !data.tags.length
      ? ""
      : "{{#if hasTags}}<p>{{{tagsXmlDoc}}}</p>{{/if}}";
  const details =
    authors +
    publicationLine +
    tags +
    (!nativeIndex?.publicationType && data.itemTypeLabel
      ? "<p>{{itemTypeLabel}}</p>"
      : "") +
    (!nativeIndex?.dateAdded && data.addedDate
      ? "<p>" + labels.added + " · {{addedDate}}</p>"
      : "");
  const header =
    (nativeIndex ? "" : "<h1>{{title}}</h1>") +
    (styles.metadata === "card" &&
    (data.creators.length ||
      data.publicationTitle ||
      data.year ||
      data.date ||
      data.tags.length)
      ? callout(details)
      : details);
  const firstPdf =
    data.attachments.some((entry) => entry.isPDF) &&
    data.zoteroLink?.startsWith("zotero://open-pdf/")
      ? data.zoteroLink
      : "";
  const shortcuts =
    styles.links === "top"
      ? [
          firstPdf ? link(firstPdf, labels.pdf) : "",
          data.url && !nativeIndex?.sourceUrl
            ? link(data.url, labels.source)
            : "",
        ]
          .filter(Boolean)
          .join(" · ")
      : "";
  const links =
    (nativeIndex?.doi
      ? ""
      : "{{#if hasDOI}}<p><strong>DOI</strong> · {{{doiLink}}}</p>{{/if}}") +
    (nativeIndex?.sourceUrl
      ? ""
      : "{{#if hasURL}}<p>{{{urlLink}}}</p>{{/if}}") +
    "{{#each attachments}}<p>{{{attachmentLink}}}</p>{{/each}}";
  const footer =
    (data.DOI && !nativeIndex?.doi) ||
    (data.url && !nativeIndex?.sourceUrl) ||
    data.attachments.length
      ? "<h2>" + labels.links + "</h2>" + links
      : "";
  const order = template?.order ?? readingOrder(preset);
  const visibleSections = {
    notes: data.notes.length > 0,
    abstract: !!data.abstract,
    annotations: data.annotations.length > 0,
  };
  const parts = [
    header + (shortcuts ? "<p>{{{readingShortcuts}}}</p>" : ""),
    ...order
      .filter((section) => visibleSections[section])
      .map((section) => sections[section]),
    footer,
  ].filter(Boolean);
  const renderData = { ...data, readingShortcuts: shortcuts };
  const xml = parts.length
    ? buildNoteXml(
        renderData,
        parts.join(styles.sections === "dividers" ? "\n<hr/>\n" : "\n"),
      )
    : "";
  return target === "craft"
    ? { content: wpsXmlToCraftMarkdown(xml, false, false), native: true }
    : { content: xml, native: true };
}

export function usesLegacyReadingLayout(
  target: ReadingTarget,
  body = String(getPref("bodyTemplate") || ""),
  preset = String(getPref("readingPreset") || "auto"),
  craftTemplates = String(getPref("craftTemplatesJson") || ""),
): boolean {
  if (["reader", "overview", "evidence"].includes(preset)) return false;
  if (preset !== "auto" || body.trim()) return true;
  if (target === "wps") return false;
  try {
    return parseCraftTemplates(craftTemplates).enabled;
  } catch {
    return true;
  }
}
