const htmlNS = "http://www.w3.org/1999/xhtml";
const highlightColors = new Set([
  "yellow",
  "red",
  "green",
  "blue",
  "purple",
  "pink",
  "gray",
  "orange",
  "#dbeafe",
  "#1e3a5f",
  "#d6f5f0",
  "#134e4a",
  "#fef3c7",
  "#78350f",
  "#fbbf24",
  "#ede9fe",
  "#4c1d95",
  "#e2e8f0",
  "#334155",
  "#bfdbfe",
  "#f19837",
  "#ffd400",
  "#ff6666",
  "#5fb236",
  "#2ea8e5",
  "#a28ae5",
  "#e56eee",
  "#aaaaaa",
]);
const namedHighlightColors = new Map([
  ["yellow", "#fef3c7"],
  ["red", "#fee2e2"],
  ["green", "#dcfce7"],
  ["blue", "#dbeafe"],
  ["purple", "#ede9fe"],
  ["pink", "#fce7f3"],
  ["gray", "#e2e8f0"],
  ["orange", "#ffedd5"],
]);
const darkHighlightColors = new Set([
  "#1e3a5f",
  "#134e4a",
  "#4c1d95",
  "#334155",
  "#78350f",
]);

function htmlElement<K extends keyof HTMLElementTagNameMap>(
  doc: Document,
  tag: K,
  text?: string,
): HTMLElementTagNameMap[K] {
  const node = doc.createElementNS(htmlNS, tag) as HTMLElementTagNameMap[K];
  if (text !== undefined) node.textContent = text;
  return node;
}

function previewText(markdown: string): string {
  const entities = new Map([
    ["&amp;", "&"],
    ["&lt;", "<"],
    ["&gt;", ">"],
    ["&#124;", "|"],
  ]);
  return markdown
    .replace(/\\([\\`*_[\]#~|])/g, "$1")
    .replace(/&(?:amp|lt|gt|#124);/g, (entity) => entities.get(entity)!);
}

function appendPreviewInline(
  doc: Document,
  node: HTMLElement,
  markdown: string,
): void {
  // Consume escapes before recognizing formatting and keep every URL inert.
  const tokens =
    /\\[\\`*_[\]#~|]|<highlight color="([^"\n]+)"(?: colorDark="([^"\n]+)")?>([^<>\n]*)<\/highlight>|\*\*((?:\\.|[^*\\\n])+?)\*\*|`([^`\n]+)`|!?\[((?:\\.|[^\]\\\n])+)\]\((?:[^()\s]|\([^()\s]*\))*\)|\*((?:\\.|[^*\\\n])+?)\*/g;
  const appendText = (text: string) => {
    if (text) node.append(doc.createTextNode(previewText(text)));
  };
  let offset = 0;
  for (const match of markdown.matchAll(tokens)) {
    const [raw, light, dark, highlighted, strong, code, link, emphasis] = match;
    appendText(markdown.slice(offset, match.index));
    if (light) {
      const color = light.toLowerCase();
      if (
        highlightColors.has(color) &&
        (!dark || highlightColors.has(dark.toLowerCase()))
      ) {
        const span = htmlElement(doc, "mark", previewText(highlighted));
        const background = namedHighlightColors.get(color) ?? color;
        const foreground = darkHighlightColors.has(color) ? "#fff" : "#172033";
        span.setAttribute(
          "style",
          `background-color:${background};color:${foreground};padding:0 0.2em;border-radius:0.25em`,
        );
        node.append(span);
      } else {
        appendText(raw);
      }
    } else if (strong || code) {
      node.append(
        strong
          ? htmlElement(doc, "strong", previewText(strong))
          : htmlElement(doc, "code", code),
      );
    } else if (emphasis) {
      node.append(htmlElement(doc, "em", previewText(emphasis)));
    } else {
      appendText(link ?? raw);
    }
    offset = match.index + raw.length;
  }
  appendText(markdown.slice(offset));
}

function tableCells(line: string): string[] {
  const row = /^\|(.*)(?<!\\)\|$/.exec(line.trim());
  return row ? row[1].split(/(?<!\\)\|/).map((cell) => cell.trim()) : [];
}

export function renderCraftTemplateMarkdown(
  doc: Document,
  root: HTMLElement,
  markdown: string,
): void {
  const html = <K extends keyof HTMLElementTagNameMap>(tag: K) =>
    htmlElement(doc, tag);
  const lines = markdown.split(/\r\n?|\n/);
  const listItem = /^( *)([-+*]|\d+\.)[ \t]+(.+)$/;
  let section: HTMLElement | undefined;
  const append = (node: HTMLElement) => {
    if (!section) {
      section = html("section");
      section.setAttribute("class", "zws-craft-reading-section");
      root.append(section);
    }
    section.append(node);
  };

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i].trim();
    if (!line) continue;
    const heading = /^(#{1,6})[ \t]+(.+)$/.exec(line);
    if (heading) {
      const level = heading[1].length;
      if (level <= 2) section = undefined;
      const node = html(`h${level}` as `h${1 | 2 | 3 | 4 | 5 | 6}`);
      const size =
        level === 1
          ? "1.55em"
          : level === 2
            ? "1.28em"
            : level === 3
              ? "1.12em"
              : "1em";
      node.setAttribute("style", `margin:0;font-size:${size};line-height:1.45`);
      appendPreviewInline(doc, node, heading[2]);
      append(node);
      continue;
    }
    if (/^(\*{3,}|-{3,}|_{3,})$/.test(line)) {
      section = undefined;
      const rule = html("hr");
      const width = line.length >= 6 ? 3 : 1;
      rule.setAttribute(
        "style",
        `width:100%;margin:2px 0;border:0;border-top:${width}px solid color-mix(in srgb, CanvasText 25%, Canvas)`,
      );
      root.append(rule);
      continue;
    }
    if (/^`{3,}/.test(line)) {
      const fenceLength = /^`+/.exec(line)![0].length;
      const codeLines: string[] = [];
      while (i + 1 < lines.length) {
        const next = lines[++i];
        if (/^`+$/.test(next.trim()) && next.trim().length >= fenceLength)
          break;
        codeLines.push(next);
      }
      const pre = html("pre");
      pre.setAttribute(
        "style",
        "margin:0;padding:8px;white-space:pre-wrap;background:color-mix(in srgb, CanvasText 7%, Canvas)",
      );
      pre.append(htmlElement(doc, "code", codeLines.join("\n")));
      append(pre);
      continue;
    }
    const extension = /^<(callout|caption)>/.exec(line);
    if (extension) {
      const tag = extension[1];
      const close = `</${tag}>`;
      let end = i;
      while (
        tag === "callout" &&
        !lines[end].trimEnd().endsWith(close) &&
        end + 1 < lines.length &&
        !/^\s*<callout>/.test(lines[end + 1])
      )
        end++;
      if (lines[end].trimEnd().endsWith(close)) {
        const body = lines
          .slice(i, end + 1)
          .join("\n")
          .trim()
          .slice(extension[0].length, -close.length)
          .trim();
        const node = html(tag === "callout" ? "aside" : "p");
        node.setAttribute(
          "style",
          tag === "callout"
            ? "margin:0;padding:10px 12px;border-radius:8px;border-inline-start:3px solid AccentColor;background:color-mix(in srgb, AccentColor 12%, Canvas);white-space:pre-wrap"
            : "margin:0;font-size:0.88em;color:color-mix(in srgb, CanvasText 72%, Canvas)",
        );
        appendPreviewInline(doc, node, body);
        append(node);
        i = end;
        continue;
      }
    }
    if (/^>(?:\s|$)/.test(line)) {
      const quote = html("blockquote");
      quote.setAttribute(
        "style",
        "margin:0;padding:8px 12px;border-inline-start:3px solid color-mix(in srgb, CanvasText 32%, Canvas);background:color-mix(in srgb, CanvasText 5%, Canvas);white-space:pre-wrap",
      );
      const quoted = [line.replace(/^> ?/, "")];
      while (/^\s*>(?:\s|$)/.test(lines[i + 1] ?? ""))
        quoted.push(lines[++i].trimStart().replace(/^> ?/, ""));
      appendPreviewInline(doc, quote, quoted.join("\n"));
      append(quote);
      continue;
    }
    const header = tableCells(line);
    const delimiter = header.length ? tableCells(lines[i + 1] ?? "") : [];
    if (
      header.length &&
      delimiter.length === header.length &&
      delimiter.every((cell) => /^:?-{3,}:?$/.test(cell))
    ) {
      const table = html("table");
      table.setAttribute(
        "style",
        "width:100%;table-layout:fixed;border-collapse:collapse",
      );
      const addRow = (
        parent: HTMLElement,
        cells: string[],
        tag: "th" | "td",
      ) => {
        const row = html("tr");
        for (const text of cells) {
          const cell = html(tag);
          cell.setAttribute(
            "style",
            "padding:6px 8px;text-align:start;vertical-align:top;border:1px solid color-mix(in srgb, CanvasText 16%, Canvas)",
          );
          appendPreviewInline(doc, cell, text);
          row.append(cell);
        }
        parent.append(row);
      };
      const head = html("thead");
      head.setAttribute(
        "style",
        "background:color-mix(in srgb, CanvasText 7%, Canvas)",
      );
      addRow(head, header, "th");
      const body = html("tbody");
      i++;
      for (
        let cells = tableCells(lines[i + 1] ?? "");
        cells.length === header.length;
        cells = tableCells(lines[i + 1] ?? "")
      ) {
        addRow(body, cells, "td");
        i++;
      }
      table.append(head, body);
      append(table);
      continue;
    }
    let item = listItem.exec(lines[i]);
    if (item) {
      const lists: {
        indent: number;
        list: HTMLOListElement | HTMLUListElement;
        last: HTMLLIElement;
      }[] = [];
      while (item) {
        const indent = item[1].length;
        const tag = item[2].endsWith(".") ? "ol" : "ul";
        const li = html("li");
        while (
          lists.length &&
          (lists[lists.length - 1].indent > indent ||
            (lists[lists.length - 1].indent === indent &&
              lists[lists.length - 1].list.localName !== tag))
        )
          lists.pop();
        const parent = lists[lists.length - 1];
        if (parent?.indent === indent) {
          parent.list.append(li);
          parent.last = li;
        } else {
          const list = html(tag);
          list.setAttribute("style", "margin:0;padding-inline-start:1.5em");
          list.append(li);
          if (parent) parent.last.append(list);
          else append(list);
          lists.push({ indent, list, last: li });
        }
        appendPreviewInline(
          doc,
          li,
          item[3].replace(/^\[([ xX])\] /, (_, mark) =>
            mark === " " ? "☐ " : "☑ ",
          ),
        );
        item = listItem.exec(lines[i + 1] ?? "");
        if (item) i++;
      }
      continue;
    }
    const paragraph = html("p");
    paragraph.setAttribute("style", "margin:0;line-height:1.55");
    appendPreviewInline(doc, paragraph, line);
    append(paragraph);
  }
  if (!root.firstChild)
    root.append(htmlElement(doc, "p", "没有可预览的内容。"));
}
