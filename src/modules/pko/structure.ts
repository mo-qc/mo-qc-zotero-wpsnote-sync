import type { BlockKind, SectionLevel } from "../../types/pko";

type Level = SectionLevel;

type Section = {
  sectionId: string;
  heading: string;
  path: string;
  level: Level;
  parentIndex?: number;
  page?: number;
  charStart: number;
  charEnd: number;
  figures: unknown[];
  tables: unknown[];
  equationCount: number;
};

const noise = new Set([
  "cell reports",
  "nature",
  "science",
  "highlights",
  "graphical abstract",
  "in brief",
  "a b s t r a c t",
  "key points",
  "star methods",
]);

function buildSyntheticManifest(markdown: string): Section[] {
  const sections: Section[] = [];
  const parents: number[] = [];
  function add(heading: string, level: Level, charStart: number) {
    const previous = sections.at(-1);
    if (previous) previous.charEnd = charStart;
    while (
      parents.length &&
      sections[parents[parents.length - 1]].level >= level
    ) {
      parents.pop();
    }
    const parentIndex = parents[parents.length - 1];
    const path =
      parentIndex === undefined
        ? heading
        : `${sections[parentIndex].path} › ${heading}`;
    parents.push(sections.length);
    sections.push({
      sectionId: `syn${sections.length}`,
      heading,
      level,
      path,
      parentIndex,
      charStart,
      charEnd: markdown.length,
      figures: [],
      tables: [],
      equationCount: 0,
    });
  }

  for (const block of parseBlocks(markdown)) {
    if (block.kind !== "heading") continue;
    const match = /^ {0,3}(#{1,3})[\t ]+(.+)$/.exec(block.md);
    if (!match) continue;
    const heading = match[2].replace(/[\t ]+#+[\t ]*$/, "").trim();
    if (!heading || noise.has(heading.toLowerCase())) continue;
    add(heading, match[1].length as Level, block.charStart);
  }
  if (!sections.length) add("全文", 1, 0);
  else sections[0].charStart = 0;
  return sections;
}

function isOffset(markdown: string, index: unknown): index is number {
  if (
    typeof index !== "number" ||
    !Number.isInteger(index) ||
    index < 0 ||
    index > markdown.length
  )
    return false;
  const before = markdown.charCodeAt(index - 1);
  const after = markdown.charCodeAt(index);
  return !(
    before >= 0xd800 &&
    before <= 0xdbff &&
    after >= 0xdc00 &&
    after <= 0xdfff
  );
}

export function resolveSections(
  markdown: string,
  manifest: unknown,
): {
  sourceMode: "mineru" | "synthetic";
  sections: Section[];
} {
  const candidate = manifest as
    | {
        structure?: { version?: number };
        noSections?: boolean;
        totalChars?: number;
        sections?: Section[];
      }
    | null
    | undefined;
  if (
    candidate?.structure?.version === 3 &&
    !candidate.noSections &&
    candidate.totalChars === markdown.length &&
    Array.isArray(candidate.sections) &&
    candidate.sections.length
  ) {
    const ids = new Set<string>();
    const valid = candidate.sections.every((section, index, sections) => {
      if (
        !section ||
        typeof section.sectionId !== "string" ||
        !section.sectionId ||
        ids.has(section.sectionId) ||
        typeof section.heading !== "string" ||
        typeof section.path !== "string" ||
        ![1, 2, 3].includes(section.level) ||
        !Array.isArray(section.figures) ||
        !Array.isArray(section.tables) ||
        !Number.isInteger(section.equationCount) ||
        section.equationCount < 0 ||
        !isOffset(markdown, section.charStart) ||
        !isOffset(markdown, section.charEnd) ||
        section.charStart >= section.charEnd ||
        (index > 0 && sections[index - 1].charEnd > section.charStart) ||
        (section.parentIndex !== undefined &&
          (!Number.isInteger(section.parentIndex) ||
            section.parentIndex < 0 ||
            section.parentIndex >= index))
      )
        return false;
      ids.add(section.sectionId);
      return true;
    });
    if (valid) return { sourceMode: "mineru", sections: candidate.sections };
  }
  return {
    sourceMode: "synthetic",
    sections: buildSyntheticManifest(markdown),
  };
}

const tableDelimiter = /^\s*\|?\s*:?-{3,}:?\s*(?:\|\s*:?-{3,}:?\s*)*\|?\s*$/;
const fenceMarker = /^ {0,3}(`{3,}|~{3,})/;
const caption = /^(?:(?:fig(?:ure)?\.?|table)\s*[\da-z]+[. :]|[图表]\s*\d)/i;

function singleLineKind(line: string): BlockKind {
  if (/^#{1,6}\s/.test(line)) return "heading";
  if (/^(?:-{3,}|\*{3,}|_{3,})$/.test(line)) return "separator";
  if (/^>\s*\[!/.test(line)) return "callout";
  if (/^>/.test(line)) return "quote";
  if (/^[-*+]\s+\[[ xX]\]\s/.test(line)) return "checkbox";
  if (/^(?:[-*+]|\d+[.)])\s/.test(line)) return "list";
  if (/^!\[.*\]\(.*\)$|^<img\b/i.test(line)) return "image";
  if (/^\[.*\]\(.*\)$/.test(line)) return "linkcard";
  if (/^\[\^.+?\]:/.test(line)) return "citation";
  if (caption.test(line)) return "caption";
  return "paragraph";
}

export function parseBlocks(markdown: string, offset = 0) {
  const lines = Array.from(markdown.matchAll(/^[^\r\n]+/gm), (match) => ({
    text: match[0],
    start: match.index,
    end: match.index + match[0].length,
  }));
  const blocks: Array<{
    kind: BlockKind;
    md: string;
    charStart: number;
    charEnd: number;
  }> = [];
  for (let index = 0; index < lines.length; index++) {
    const first = lines[index];
    const line = first.text.trim();
    if (!line) continue;
    let kind = singleLineKind(line);
    const annotationOpen =
      /^<(?:annotation|zws-annotation)\b/i.test(line) ||
      /^<!--\s*annotation\b/i.test(line);
    const fence = fenceMarker.exec(first.text)?.[1];
    const adjacent = () =>
      index + 1 < lines.length &&
      /^\r?\n$/.test(markdown.slice(lines[index].end, lines[index + 1].start));
    if (annotationOpen) {
      kind = "annotation";
      const closing = line.startsWith("<!--")
        ? /-->$/
        : /<\/(?:annotation|zws-annotation)>$/i;
      const endIndex = lines.findIndex(
        (entry, position) =>
          position >= index && closing.test(entry.text.trimEnd()),
      );
      if (endIndex >= 0) index = endIndex;
    } else if (fence) {
      kind = "code";
      while (index + 1 < lines.length) {
        const next = lines[++index].text.trim();
        if (
          next.startsWith(fence) &&
          [...next].every((char) => char === fence[0])
        )
          break;
      }
    } else if (line.startsWith("$$") || line.startsWith("\\[")) {
      kind = "formula";
      const end = line.startsWith("$$") ? "$$" : "\\]";
      if (!line.slice(2).endsWith(end)) {
        while (index + 1 < lines.length) {
          if (lines[++index].text.trimEnd().endsWith(end)) break;
        }
      }
    } else if (
      line.includes("|") &&
      adjacent() &&
      tableDelimiter.test(lines[index + 1].text)
    ) {
      kind = "table";
      index++;
      while (adjacent() && lines[index + 1].text.includes("|")) index++;
    } else if (/^<table\b/i.test(line)) {
      kind = "table";
      while (!/<\/table>/i.test(lines[index].text) && index + 1 < lines.length)
        index++;
    } else if (kind === "quote" || kind === "callout") {
      while (adjacent() && lines[index + 1].text.trimStart().startsWith(">"))
        index++;
    }
    const end = lines[index].end;
    blocks.push({
      kind,
      md: markdown.slice(first.start, end),
      charStart: first.start + offset,
      charEnd: end + offset,
    });
  }
  return blocks;
}
