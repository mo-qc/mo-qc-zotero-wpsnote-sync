import { wpsXmlToCraftMarkdown } from "../utils/craftMarkdown";
import { resolveExportImagesFolder } from "./exportDirectory";
import { extractCiteKey, getAttachmentDataUrlAsync } from "./zoteroItem";

export function restoreObsidianFlavor(
  markdown: string,
  originalHtml: string,
): string {
  const doc = new DOMParser().parseFromString(
    originalHtml,
    "text/html",
  ) as Document;
  const tasks = new Map<string, string[]>();
  for (const item of doc.querySelectorAll("li")) {
    const checkbox = Array.from<Element>(
      item.children as HTMLCollectionOf<Element>,
    ).find((child) =>
      child.matches(
        'input[type="checkbox"], label:has(input[type="checkbox"])',
      ),
    );
    if (!checkbox && !item.hasAttribute("data-checked")) continue;
    const checked =
      item.getAttribute("data-checked") === "true" ||
      Boolean(checkbox?.matches("[checked], label:has(input[checked])"));
    const label = item.cloneNode(true) as Element;
    label
      .querySelectorAll("ul, ol, input")
      .forEach((node: Element) => node.remove());
    const text = label.textContent?.replace(/\s+/g, " ").trim() || "";
    const states = tasks.get(text) || [];
    states.push(checked ? "x" : " ");
    tasks.set(text, states);
  }

  let fence = "";
  return markdown
    .split("\n")
    .map((line) => {
      const marker = line.match(/^ {0,3}(`{3,}|~{3,})/);
      if (marker) {
        if (!fence) fence = marker[1];
        else if (
          marker[1].startsWith(fence) &&
          !line.slice(marker[0].length).trim()
        )
          fence = "";
        return line;
      }
      if (fence) return line;
      const restored = line
        .replace(/\\\[\\\[([^\]]+?)\\?\]\\?\]/g, "[[$1]]")
        .replace(/(^\s*>\s+)\\\[!(\w+)\\?\]/g, "$1[!$2]")
        .replace(/\\\[([^\]]+?)\\?\]\\\(([^)]+?)\\?\)/g, "[$1]($2)");
      return restored.replace(
        /^(\s*(?:[-+*]|\d+[.)])\s+)(?:\[[ xX]\]\s+)?(.+)$/,
        (full, prefix, text: string) => {
          const label = text.replace(/\\([\\`*_{}[\]()#+.!-])/g, "$1").trim();
          const state = tasks.get(label)?.shift();
          return state === undefined ? full : `${prefix}[${state}] ${text}`;
        },
      );
    })
    .join("\n");
}

/** Export a detached copy to a caller-selected, unused absolute path. */
export async function exportMarkdown(
  note: Zotero.Item,
  finalPath: string,
  imagesFolder?: string,
): Promise<void> {
  if (!note.isNote() || note.deleted)
    throw new Error("An active Zotero note is required");
  if (!PathUtils.isAbsolute(finalPath) || !/\.md$/i.test(finalPath)) {
    throw new Error("An absolute Markdown file path is required");
  }
  const parentDir = PathUtils.parent(finalPath);
  if (!parentDir || (await IOUtils.stat(parentDir)).type !== "directory") {
    throw new Error("The Markdown destination directory must exist");
  }
  if (await IOUtils.exists(finalPath))
    throw new Error("The Markdown destination already exists");

  const html = note.getNote();
  const parent = note.parentID
    ? await Zotero.Items.getAsync(note.parentID)
    : undefined;
  const source = parent || note;
  const citekey = parent ? extractCiteKey(parent) : undefined;
  const field = (name: string) =>
    parent ? String(parent.getField(name) || "") : "";
  const tags = source.getTags().map(({ tag }) => tag);
  const header = {
    title: parent ? field("title") : note.getNoteTitle(),
    citekey: citekey || "",
    doi: field("DOI"),
    year: field("date").match(/\d{4}/)?.[0] || "",
    journal: field("publicationTitle"),
    created: note.dateAdded,
    tags,
  };
  const yaml = Object.entries(header)
    .map(([key, value]) => `${key}: ${JSON.stringify(value)}`)
    .join("\n");
  const convert = (Zotero as any).BetterNotes?.api?.convert;
  const folder = resolveExportImagesFolder(imagesFolder);
  const assetsRoot = folder ? PathUtils.join(parentDir, folder) : parentDir;
  if (folder) await IOUtils.makeDirectory(assetsRoot, { ignoreExisting: true });
  const stage = await IOUtils.createUniqueDirectory(assetsRoot, "note-assets");
  const draft = PathUtils.join(stage, "export.md");
  let keepAssets = false;
  try {
    // The host's YAML option runs its header template, even with skipTemplate.
    let markdown =
      typeof convert?.note2md === "function"
        ? await convert.note2md(note, stage, {
            keepNoteLink: true,
            withYAMLHeader: false,
            skipTemplate: true,
            noteContent: html,
          })
        : await exportFallbackMarkdown(note, html, stage);
    const assets = (await IOUtils.getChildren(stage)).length > 0;
    if (assets) {
      const name = [folder, PathUtils.filename(stage)]
        .filter(Boolean)
        .map(encodeURIComponent)
        .join("/");
      markdown = markdown.replace(
        /(!\[(?:\\.|[^\]\\])*\]\()(<?)([^\s)>]+)(>?\))/g,
        (
          full: string,
          start: string,
          angle: string,
          url: string,
          end: string,
        ) => {
          if (/^(?:[\w+.-]+:|\/|#)/.test(url)) return full;
          return `${start}${angle}${name}/${url}${end}`;
        },
      );
    }
    const citation =
      citekey && /^[\p{L}\p{N}_:.#$%&+?<>~/-]+$/u.test(citekey)
        ? `\n\n[@${citekey}]`
        : "";
    const text = `---\n${yaml}\n---\n\n${restoreObsidianFlavor(markdown, html).trim()}${citation}\n`;
    await Zotero.File.putContentsAsync(draft, text);
    await IOUtils.move(draft, finalPath, { noOverwrite: true });
    keepAssets = assets;
  } finally {
    if (!keepAssets) {
      await IOUtils.remove(stage, { recursive: true }).catch(() => undefined);
    }
  }
}

async function exportFallbackMarkdown(
  note: Zotero.Item,
  html: string,
  stage: string,
): Promise<string> {
  const document = new DOMParser().parseFromString(
    html,
    "text/html",
  ) as Document;
  const urls = new Map<string, string>();
  for (const image of document.querySelectorAll("img")) {
    const key = image.getAttribute("data-attachment-key");
    const src = image.getAttribute("src") || "";
    const attachment =
      key && Zotero.Items.getByLibraryAndKey(note.libraryID, key);
    const data = src.startsWith("data:")
      ? src
      : attachment && attachment.parentID === note.id && key
        ? await getAttachmentDataUrlAsync(key, note.libraryID)
        : undefined;
    const match = data?.match(
      /^data:image\/(png|jpeg|gif|webp|bmp);base64,([A-Za-z0-9+/=]+)$/i,
    );
    if (!match) continue;
    const filename = `image-${urls.size + 1}.${match[1].toLowerCase()}`;
    const marker = `https://example.invalid/${Zotero.Utilities.randomString(20)}`;
    await IOUtils.write(
      PathUtils.join(stage, filename),
      Uint8Array.from(atob(match[2]), (char) => char.charCodeAt(0)),
    );
    image.setAttribute("src", marker);
    urls.set(marker, filename);
  }
  let markdown = wpsXmlToCraftMarkdown(
    String(document.body?.innerHTML ?? html),
  );
  for (const [marker, filename] of urls)
    markdown = markdown.replaceAll(marker, filename);
  return markdown;
}

async function exportLatexReferences(
  content: string[],
  noteHtml: string[],
): Promise<{ content: string; references: string }> {
  const output: string[] = [];
  const items = new Map<string, Zotero.Item>();
  const parser = new DOMParser();
  for (const [index, html] of noteHtml.entries()) {
    const document = parser.parseFromString(html, "text/html") as Document;
    const groups: { original: string; keys: string[] }[] = [];
    for (const node of document.querySelectorAll(".citation[data-citation]")) {
      const raw = node.getAttribute("data-citation");
      if (!raw) continue;
      let citations: { uris?: _ZoteroTypes.ZoteroObjectURI[] }[] | undefined;
      try {
        citations = JSON.parse(decodeURIComponent(raw))?.citationItems;
      } catch {
        continue;
      }
      if (!Array.isArray(citations)) continue;
      if (!citations.length) continue;
      const original: string[] = [];
      const keys: string[] = [];
      for (const citation of citations) {
        const uri = citation?.uris?.[0];
        const item =
          typeof uri === "string"
            ? await Zotero.URI.getURIItem(uri)
            : undefined;
        if (!item?.isRegularItem() || item.deleted) {
          throw new Error("A LaTeX citation has no accessible Zotero item");
        }
        const configured = String(item.getField("citationKey") || "");
        if (configured) original.push(configured);
        const key = configured || `zotero-${item.libraryID}-${item.key}`;
        if (!/^[^\s,{}\\%#]+$/.test(key)) {
          throw new Error(`Invalid LaTeX citation key ${key}`);
        }
        keys.push(key);
        const existing = items.get(key);
        if (existing && existing.id !== item.id) {
          throw new Error(
            `Multiple Zotero items use LaTeX citation key ${key}`,
          );
        }
        items.set(key, item);
      }
      groups.push({ original: original.join(","), keys });
    }
    let groupIndex = 0;
    const unmatched = () =>
      new Error("LaTeX citations do not match the saved Zotero note");
    output.push(
      content[index].replace(/\\cite\{([^{}]*)\}/g, (_match, keys: string) => {
        const group = groups[groupIndex++];
        if (!group || group.original !== keys) throw unmatched();
        return `\\cite{${group.keys.join(",")}}`;
      }),
    );
    if (groupIndex !== groups.length) throw unmatched();
  }

  const entries: string[] = [];
  for (const [key, item] of items) {
    // Export one item at a time so a translator-generated key can be replaced
    // with the key already emitted by Better Notes, without parsing BibTeX fields.
    const translation = new Zotero.Translate.Export();
    translation.setItems([item]);
    translation.setTranslator("9cb70025-a888-4a29-a210-93ec52da40d4");
    translation.setDisplayOptions({
      exportNotes: false,
      exportFileData: false,
    });
    await translation.translate();
    const text = String(translation.string ?? "").trim();
    const header = /^(@[a-z]+\s*\{\s*)[^,{}]+,/i;
    if (!header.test(text)) {
      throw new Error(
        `Zotero could not export BibTeX for LaTeX citation ${key}`,
      );
    }
    entries.push(
      text.replace(header, (_match, prefix: string) => `${prefix}${key},`),
    );
  }
  return {
    content: output.join("\n\n"),
    references: entries.length ? `${entries.join("\n\n")}\n` : "",
  };
}

export const hostExportFormats = ["docx", "mm", "tex"] as const;
export type HostExportFormat = (typeof hostExportFormats)[number];

export function supportsHostExport(format: HostExportFormat): boolean {
  const api = (Zotero as any).BetterNotes?.api;
  if (format === "tex") {
    if (typeof api?.convert?.note2latex !== "function") return false;
    // This conversion calls the installed system template even without options.
    const key = "[ExportLatexFileContent]";
    const passthrough = "${{\n  return latexContent;\n}}$";
    try {
      if (typeof api.template?.getTemplateText !== "function") return false;
      const configured = api.template.getTemplateText(key);
      const effective =
        configured ||
        api.template.DEFAULT_TEMPLATES?.find(
          (template: { name: string }) => template.name === key,
        )?.text;
      return effective === passthrough;
    } catch {
      return false;
    }
  }
  const method = format === "docx" ? "saveDocx" : "saveFreeMind";
  return typeof api?.$export?.[method] === "function";
}

/** Publish the output only after the host has finished writing it. */
export async function exportHostCopy(
  notes: Zotero.Item[],
  directory: string,
  format: HostExportFormat,
): Promise<string> {
  if (!supportsHostExport(format))
    throw new Error("Better Notes export is unavailable");
  if (!notes.length || notes.some((note) => !note.isNote() || note.deleted)) {
    throw new Error("Active Zotero notes are required");
  }
  if (format !== "tex" && notes.length !== 1)
    throw new Error("Select one note");
  if (!PathUtils.isAbsolute(directory))
    throw new Error("An absolute export directory is required");
  const api = (Zotero as any).BetterNotes.api;
  const basename =
    notes.length === 1 ? notes[0].key : `notes-${notes[0].key}-${notes.length}`;
  const name = `${basename}.${format}`;
  const destination = PathUtils.join(
    directory,
    format === "tex" ? `${basename}-latex` : name,
  );
  if (await IOUtils.exists(destination))
    throw new Error("The export destination already exists");
  const stage = await IOUtils.createUniqueDirectory(directory, "note-export");
  const draft = PathUtils.join(stage, name);
  let publishedDirectory = false;
  try {
    if (format === "tex") {
      if (notes.some((note) => /<img\b/i.test(note.getNote()))) {
        const folder = String(
          Zotero.Prefs.get(
            "extensions.zotero.Knowledge4Zotero.syncAttachmentFolder",
            true,
          ) || "attachments",
        );
        if (folder === "." || folder === ".." || /[\\/:\0]/.test(folder))
          throw new Error(
            "Better Notes must use a relative LaTeX images folder",
          );
        await IOUtils.makeDirectory(PathUtils.join(stage, folder), {
          ignoreExisting: true,
        });
      }
      const tex: string[] = [];
      const noteHtml = notes.map((note) => note.getNote());
      for (const note of notes) {
        if (!supportsHostExport("tex"))
          throw new Error("The Better Notes LaTeX export template changed");
        const [content] = await api.convert.note2latex(note, stage, {});
        tex.push(content);
      }
      const { content, references } = await exportLatexReferences(
        tex,
        noteHtml,
      );
      await Zotero.File.putContentsAsync(draft, content);
      await Zotero.File.putContentsAsync(
        PathUtils.join(stage, "references.bib"),
        references,
      );
      await IOUtils.move(stage, destination, { noOverwrite: true });
      publishedDirectory = true;
      return PathUtils.join(destination, name);
    }
    if (format === "docx") await api.$export.saveDocx(draft, notes[0].id);
    else await api.$export.saveFreeMind(draft, notes[0].id);
    await IOUtils.move(draft, destination, { noOverwrite: true });
    return destination;
  } finally {
    if (!publishedDirectory)
      await IOUtils.remove(stage, { recursive: true }).catch(() => undefined);
  }
}
