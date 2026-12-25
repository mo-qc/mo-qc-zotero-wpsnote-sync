import { getPref, setPref, type SyncTarget } from "./prefs";

export const readingSections = ["notes", "abstract", "annotations"] as const;
export type ReadingSection = (typeof readingSections)[number];

export const readingFields = {
  notes: "includeNotes",
  abstract: "includeAbstract",
  annotations: "includeAnnotations",
  attachments: "includeAttachments",
  tags: "includeTags",
} as const;
export type ReadingField = keyof typeof readingFields;

export const readingStyleChoices = {
  metadata: ["native", "inline", "card"],
  abstract: ["callout", "quote", "plain"],
  annotations: ["quote", "card", "plain", "pages", "color"],
  sections: ["headings", "dividers"],
  notes: ["original", "nested"],
  links: ["footer", "top"],
} as const;

export type ReadingStyles = {
  -readonly [K in keyof typeof readingStyleChoices]: (typeof readingStyleChoices)[K][number];
};

export const defaultReadingStyles: ReadingStyles = {
  metadata: "native",
  abstract: "callout",
  annotations: "quote",
  sections: "headings",
  notes: "original",
  links: "footer",
};

export function readReadingStyles(
  styles?: Partial<ReadingStyles>,
): ReadingStyles {
  const valid = <K extends keyof ReadingStyles>(key: K) => {
    const value = styles?.[key];
    return value &&
      (readingStyleChoices[key] as readonly string[]).includes(value)
      ? value
      : defaultReadingStyles[key];
  };
  return {
    metadata: valid("metadata"),
    abstract: valid("abstract"),
    annotations: valid("annotations"),
    sections: valid("sections"),
    notes: valid("notes"),
    links: valid("links"),
  };
}

export interface ReadingTemplate {
  includePaper?: boolean;
  styles?: ReadingStyles;
  order: ReadingSection[];
  include: Record<(typeof readingFields)[ReadingField], boolean>;
}

interface ReadingTemplateSettings {
  version: 2;
  shared?: ReadingTemplate;
  craft?: ReadingTemplate;
  wps?: ReadingTemplate;
}

function parseTemplate(value: ReadingTemplate | null | undefined) {
  if (
    !value ||
    !Array.isArray(value.order) ||
    value.order.length !== readingSections.length ||
    !readingSections.every((section) => value.order.includes(section)) ||
    !Object.values(readingFields).every(
      (field) => typeof value.include?.[field] === "boolean",
    )
  )
    return undefined;
  return {
    includePaper: value.includePaper === true,
    order: value.order,
    include: value.include,
    styles: readReadingStyles(value.styles),
  };
}

function readSettings(): ReadingTemplateSettings {
  try {
    const value = JSON.parse(getPref("readingTemplate") || "null");
    if (value?.version === 2)
      return {
        version: 2,
        shared: parseTemplate(value.shared),
        craft: parseTemplate(value.craft),
        wps: parseTemplate(value.wps),
      };
    return { version: 2, shared: parseTemplate(value) };
  } catch {
    return { version: 2 };
  }
}

export function readReadingTemplate(
  target?: SyncTarget,
): ReadingTemplate | null {
  const settings = readSettings();
  return (target && settings[target]) || settings.shared || null;
}

export function hasDestinationReadingTemplate(target: SyncTarget): boolean {
  return !!readSettings()[target];
}

export function saveDestinationReadingTemplate(
  target: SyncTarget,
  template?: ReadingTemplate,
): void {
  const settings = readSettings();
  settings[target] = template;
  setPref("readingTemplate", JSON.stringify(settings));
}

export function destinationReadingStyles(
  target: SyncTarget,
  preset = "reader",
): ReadingStyles {
  const overview = preset === "overview";
  return {
    metadata: target === "craft" ? "native" : overview ? "inline" : "card",
    abstract: overview ? "plain" : target === "craft" ? "quote" : "callout",
    annotations: overview ? "quote" : target === "craft" ? "pages" : "color",
    sections: target === "wps" && !overview ? "dividers" : "headings",
    notes: "nested",
    links: target === "wps" ? "top" : "footer",
  };
}

export function readingOrder(preset: string): ReadingSection[] {
  if (preset === "overview") return ["abstract", "notes", "annotations"];
  if (preset === "evidence" || preset === "archive")
    return ["annotations", "notes", "abstract"];
  return [...readingSections];
}
