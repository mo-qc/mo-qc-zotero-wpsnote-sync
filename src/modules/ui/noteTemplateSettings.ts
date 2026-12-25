import { getAllMappings, mappingKeyFor } from "../syncMapping";
import { findPaperSources, readBestPaper, wpsImageSource } from "../syncPaper";
import { getDefaultExtractOptions } from "../../utils/extractOptions";
import { getString } from "../../utils/locale";
import { getPref, getSyncTargets, type SyncTarget } from "../../utils/prefs";
import {
  renderReadingBody,
  usesLegacyReadingLayout,
} from "../../utils/readingLayout";
import {
  readReadingTemplate,
  hasDestinationReadingTemplate,
  saveDestinationReadingTemplate,
  destinationReadingStyles,
  readReadingStyles,
  readingStyleChoices,
  type ReadingStyles,
  readingFields,
  readingOrder,
  type ReadingField,
  type ReadingTemplate,
} from "../../utils/readingTemplate";
import { renderSemanticXml } from "../../utils/semanticRender";
import type { ZoteroItemData } from "../../utils/xmlBuilder";
import {
  getCraftIndexValues,
  getCraftLibraryConfig,
  type LibraryField,
} from "../craftLibrary";
import { craftIndexFieldLabel } from "./craftIndexTemplateEditor";
import { extractItemData } from "../zoteroItem";
import { renderCraftTemplateMarkdown } from "./craftTemplatePreview";

const HTML_NS = "http://www.w3.org/1999/xhtml";
const fieldLabel = {
  notes: "pref-template-notes",
  abstract: "pref-template-abstract",
  annotations: "pref-template-annotations",
  attachments: "pref-template-attachments",
  tags: "pref-template-tags",
} as const;

const styleLabels = {
  metadata: [
    "pref-template-meta",
    "pref-template-meta-native",
    "pref-template-inline",
    "pref-template-card",
  ],
  abstract: [
    "pref-template-abstract-style",
    "pref-template-callout",
    "pref-template-quote",
    "pref-template-plain",
  ],
  annotations: [
    "pref-template-annotation-style",
    "pref-template-quote",
    "pref-template-card",
    "pref-template-plain",
    "pref-template-annotation-pages",
    "pref-template-annotation-color",
  ],
  sections: [
    "pref-template-separators",
    "pref-template-headings",
    "pref-template-dividers",
  ],
  notes: [
    "pref-template-note-headings",
    "pref-template-note-original",
    "pref-template-note-nested",
  ],
  links: [
    "pref-template-links",
    "pref-template-links-footer",
    "pref-template-links-top",
  ],
} as const;

function sampleItem(include: ReadingTemplate["include"]): ZoteroItemData {
  const zh = Zotero.locale?.startsWith("zh");
  return {
    key: "EXAMPLE1",
    itemType: "journalArticle",
    title: zh
      ? "间隔复习如何影响长期记忆"
      : "How spaced review affects long-term memory",
    creators: ["Alice Chen", "Sam Li"],
    year: "2025",
    publicationTitle: "Journal of Learning",
    DOI: "10.1000/example",
    url: "https://example.org/paper",
    tags: include.includeTags ? [zh ? "学习" : "Learning"] : [],
    abstract: include.includeAbstract
      ? zh
        ? "比较集中练习与间隔练习，测量一周后的回忆表现。"
        : "The study compares massed and spaced practice using a recall test one week later."
      : undefined,
    notes: include.includeNotes
      ? [
          {
            title: zh ? "结果与方法" : "Results and methods",
            content: zh
              ? "<h2>主要发现</h2><p>延迟测验中，间隔组的回忆表现更好。</p><ul><li>关注复习间隔与测验时间的关系。</li></ul>"
              : "<h2>Main finding</h2><p>The spaced group recalled more on the delayed test.</p><ul><li>Check the relationship between review interval and test timing.</li></ul>",
            images: [],
          },
          {
            title: zh ? "待核对" : "Questions to revisit",
            content: zh
              ? "<p>不同复习间隔是否会改变效果？</p>"
              : "<p>Does the length of the review interval change the effect?</p>",
            images: [],
          },
        ]
      : [],
    annotations: include.includeAnnotations
      ? [
          {
            key: "ANNOSAMP",
            type: "highlight",
            text: zh
              ? "练习阶段的即时表现与长期记忆并不总是一致。"
              : "Performance during practice does not always predict long-term retention.",
            comment: zh
              ? "与延迟测验结果一起阅读。"
              : "Read alongside the delayed test results.",
            color: "#2ea8e5",
            pageLabel: "4",
            sortIndex: "00001",
            authorName: "",
            dateAdded: "",
            dateModified: "",
            tags: [],
          },
          {
            key: "ANNOSAM2",
            type: "highlight",
            text: zh
              ? "一周后进行了延迟测试。"
              : "The delayed test took place one week later.",
            comment: "",
            color: "#5fb236",
            pageLabel: "7",
            sortIndex: "00002",
            authorName: "",
            dateAdded: "",
            dateModified: "",
            tags: [],
          },
        ]
      : [],
    attachments: include.includeAttachments
      ? [
          {
            key: "PDFEXAMP",
            title: zh ? "论文全文.pdf" : "Full text.pdf",
            contentType: "application/pdf",
            isPDF: true,
          },
        ]
      : [],
  };
}

export function bindNoteTemplateSettings(doc: Document) {
  const element = <T extends HTMLElement>(name: string) =>
    doc.getElementById(`zws-template-${name}`) as T;
  const active = element("active");
  if (!active) return;
  const list = element<HTMLOListElement>("sections");
  const metadata = element("metadata");
  const targets = element("target");
  const preview = element("preview-content");
  const reader = element("preview-body");
  const editor = element("editor");
  const readMode = element<HTMLButtonElement>("read");
  const editMode = element<HTMLButtonElement>("edit");
  const outline = element("outline");
  const markup = element("markup");
  const sourceMode = element<HTMLButtonElement>("source-mode");
  const properties = element("properties");
  const styles = element("styles");
  const source = element("source-label");
  const sourceButton = element<HTMLButtonElement>("source-button");
  const route = element("route");
  const compare = element<HTMLButtonElement>("compare");
  const restore = element<HTMLButtonElement>("restore");
  const presets = doc.querySelector(".zws-template-presets");
  const status = element("status");
  const save = element<HTMLButtonElement>("save");
  const discard = element<HTMLButtonElement>("discard");
  let target: SyncTarget = getSyncTargets()[0] ?? "craft";
  const drafts = new Map<SyncTarget, ReadingTemplate>();
  let compareSaved = false;
  let showSource = false;
  let selected: Zotero.Item | undefined;
  let paperPreviewRevision = 0;

  function newDraft(destination: SyncTarget): ReadingTemplate {
    const saved = readReadingTemplate(destination);
    const styles = saved
      ? readReadingStyles(saved.styles)
      : destinationReadingStyles(destination);
    if (destination === "wps" && styles.metadata === "native")
      styles.metadata = "inline";
    return {
      includePaper: saved?.includePaper === true,
      order: saved
        ? [...saved.order]
        : readingOrder(String(getPref("readingPreset") || "auto")),
      include: getDefaultExtractOptions(saved),
      styles,
    };
  }

  let draft = newDraft(target);
  drafts.set(target, draft);
  const html = <K extends keyof HTMLElementTagNameMap>(tag: K) =>
    doc.createElementNS(HTML_NS, tag) as HTMLElementTagNameMap[K];
  const isDirty = (destination = target) =>
    JSON.stringify(drafts.get(destination) ?? newDraft(destination)) !==
    JSON.stringify(newDraft(destination));

  function openIndex() {
    const tab = doc.querySelector<HTMLButtonElement>('[data-tab="index"]');
    tab?.click();
    const details = doc.getElementById(
      "zws-craft-library",
    ) as HTMLDetailsElement | null;
    if (!details) return;
    details.open = true;
    details.querySelector("summary")?.focus();
    details.scrollIntoView({ block: "nearest" });
  }

  async function previewPaper(
    item: Zotero.Item,
    revision: number,
    mount: HTMLElement,
    preferredKey?: string,
  ) {
    const sources = await findPaperSources(item);
    if (revision !== paperPreviewRevision) return;
    const choices = [
      ...new Map(sources.map((source) => [source.key, source])).values(),
    ];
    if (!choices.length) {
      mount.textContent = getString("pref-paper-none");
      return;
    }
    const picker = html("select");
    picker.setAttribute("aria-label", getString("pref-paper-preview-heading"));
    for (const source of choices) {
      const option = html("option");
      option.value = source.key;
      option.textContent = source.label;
      picker.append(option);
    }
    if (preferredKey) {
      if (choices.some((choice) => choice.key === preferredKey))
        picker.value = preferredKey;
      else {
        const missing = html("option");
        missing.value = "";
        missing.textContent = getString("pref-paper-none");
        missing.disabled = true;
        picker.prepend(missing);
        picker.value = "";
      }
    }
    const disclosure = html("details");
    const summary = html("summary");
    summary.textContent = getString("pref-paper-preview-heading");
    const body = html("div");
    disclosure.append(summary, body);
    mount.append(picker, disclosure);
    const render = async () => {
      const output = html("div");
      body.replaceChildren(output);
      const paper = await readBestPaper(sources, picker.value);
      if (revision !== paperPreviewRevision || !output.isConnected) return;
      if (!paper) {
        output.textContent = getString("pref-paper-none");
        return;
      }
      output.textContent = getString("pref-paper-preview-count", {
        args: { images: paper.images, missing: paper.missing },
      });
      for (const part of paper.parts) {
        if ("image" in part) {
          const image = html("img");
          image.alt = part.image.alt;
          image.src = wpsImageSource(part.image);
          image.loading = "lazy";
          output.append(image);
        } else {
          const section = html("div");
          renderCraftTemplateMarkdown(doc, section, part.markdown);
          output.append(section);
        }
      }
    };
    disclosure.addEventListener("toggle", () => {
      if (disclosure.open && !body.firstChild) void render();
    });
    picker.addEventListener("change", () => {
      body.replaceChildren();
      if (disclosure.open) void render();
    });
  }

  function paintOutline() {
    outline.replaceChildren();
    const headings = (
      Array.from(preview.querySelectorAll("h2")) as HTMLHeadingElement[]
    ).filter((heading) => heading.textContent?.trim());
    outline.hidden = showSource || headings.length < 2;
    if (outline.hidden) return;
    const label = getString("pref-template-outline");
    outline.setAttribute("aria-label", label);
    const title = html("span");
    title.textContent = getString("pref-template-contents");
    outline.append(title);
    const entries = html("ol");
    for (const heading of headings) {
      const entry = html("li");
      const button = html("button");
      button.type = "button";
      button.className = "zws-template-link";
      button.textContent = heading.textContent;
      button.addEventListener("click", () => {
        heading.setAttribute("tabindex", "-1");
        heading.focus({ preventScroll: true });
        heading.scrollIntoView({ block: "start" });
      });
      entry.append(button);
      entries.append(entry);
    }
    outline.append(entries);
  }

  function setEditorOpen(open: boolean) {
    editor.hidden = !open;
    editMode.setAttribute("aria-expanded", String(open));
    editMode.textContent = getString(
      open ? "pref-template-close-editor" : "pref-template-mode-edit",
    );
    if (open && compareSaved) {
      compareSaved = false;
      update();
    }
  }

  function paintPreview() {
    const revision = ++paperPreviewRevision;
    const template = compareSaved ? readReadingTemplate(target) : draft;
    const include = getDefaultExtractOptions(template);
    source.textContent = selected
      ? getString("pref-preview-real-item", {
          args: {
            title: String(selected.getField("title") || selected.key).slice(
              0,
              50,
            ),
          },
        })
      : getString("pref-template-sample");
    sourceButton.textContent = getString(
      selected ? "pref-template-example" : "pref-template-selected",
    );
    preview.replaceChildren();
    outline.hidden = true;
    properties.hidden = true;
    route.textContent = "";
    markup.textContent = "";
    preview.hidden = showSource;
    markup.hidden = !showSource;
    sourceMode.setAttribute("aria-pressed", String(showSource));
    sourceMode.textContent = getString(
      showSource
        ? "pref-template-show-render"
        : target === "craft"
          ? "pref-template-show-markdown"
          : "pref-template-show-xml",
    );
    try {
      const data = selected
        ? extractItemData(selected, include)
        : sampleItem(include);
      const index =
        target === "craft" && getPref("craftLibraryEnabled")
          ? getCraftLibraryConfig()
          : undefined;
      const mapped =
        index?.enabled && index.collectionId && index.fields.identity
          ? index.fields
          : undefined;
      const enabled = getSyncTargets().includes(target);
      const routeText = !enabled
        ? target === "craft"
          ? "pref-template-craft-disabled"
          : "pref-template-wps-disabled"
        : mapped?.identity
          ? "pref-template-craft-row"
          : target === "craft"
            ? index?.enabled
              ? "pref-template-index-incomplete"
              : "pref-template-craft-page"
            : "pref-template-wps-note";
      route.textContent =
        routeText === "pref-template-wps-note" ? "" : getString(routeText);
      if (target === "craft") {
        const hasBibliographicFields = Object.keys(mapped ?? {}).some(
          (field) =>
            !["identity", "detailUrl", "readingStatus"].includes(field),
        );
        if (mapped && !hasBibliographicFields) {
          const hint = html("span");
          hint.className = "zws-template-route-hint";
          hint.textContent = getString("pref-template-unmapped-properties");
          route.append(hint);
        }
        const link = html("button");
        link.type = "button";
        link.className = "zws-template-link";
        link.textContent = getString("pref-template-open-index");
        link.addEventListener("click", openIndex);
        route.append(link);
      }
      properties.hidden = !mapped || showSource;
      properties.replaceChildren();
      if (mapped) {
        const title = html("h3");
        title.textContent = data.title;
        const label = html("small");
        label.textContent = getString("pref-template-native-properties");
        const entries = html("dl");
        const values: Partial<Record<LibraryField, string>> = selected
          ? getCraftIndexValues(selected).values
          : {
              authors: data.creators.join("; "),
              year: data.year,
              publication: data.publicationTitle,
              doi: data.DOI,
              sourceUrl: "https://example.org/paper",
              tags: data.tags.join("; "),
              dateAdded: "2025-07-27",
              publicationType: getString("pref-template-sample-item-type"),
              identity: "1:EXAMPLE1",
            };
        for (const field of Object.keys(mapped) as LibraryField[]) {
          if (
            field === "readingStatus" ||
            field === "detailUrl" ||
            field === "identity" ||
            !values[field]
          )
            continue;
          const name = html("dt");
          name.textContent = craftIndexFieldLabel(field);
          const val = html("dd");
          val.textContent = values[field]!;
          entries.append(name, val);
        }
        properties.append(title);
        if (entries.firstChild) properties.append(label, entries);
      }
      const { content } = renderReadingBody(
        data,
        target,
        undefined,
        undefined,
        undefined,
        false,
        template,
        mapped,
      );
      if (showSource) {
        markup.textContent = content;
      } else if (target === "craft") {
        renderCraftTemplateMarkdown(doc, preview, content);
      } else {
        const parsed = new DOMParser().parseFromString(
          renderSemanticXml(content),
          "text/html",
        );
        for (const node of Array.from(parsed.body?.childNodes ?? []))
          if (node) preview.append(doc.importNode(node, true));
        if (!preview.firstChild)
          preview.textContent = getString("pref-preview-invalid-xml");
      }
      if (!showSource) paintOutline();
      const savedSource = selected
        ? getAllMappings()[mappingKeyFor(selected)]?.paperSources?.[target]
        : undefined;
      if (
        (savedSource !== undefined
          ? savedSource !== null
          : template?.includePaper) &&
        !showSource
      ) {
        const paper = html("section");
        paper.className = "zws-paper-preview";
        preview.append(paper);
        if (selected)
          void previewPaper(
            selected,
            revision,
            paper,
            savedSource ?? undefined,
          ).catch(() => {
            if (revision === paperPreviewRevision)
              paper.textContent = getString("pref-paper-none");
          });
        else paper.textContent = getString("pref-paper-preview-select");
      }
    } catch (error) {
      (showSource ? markup : preview).textContent = getString(
        "pref-preview-body-error",
        {
          args: {
            error: error instanceof Error ? error.message : String(error),
          },
        },
      );
    }
  }

  function update() {
    for (const button of targets.querySelectorAll("[data-target]")) {
      const isActive = button.getAttribute("data-target") === target;
      button.setAttribute("aria-pressed", String(isActive));
      button.classList.toggle("active", isActive);
      const destination = button.getAttribute("data-target");
      if (destination === "craft" || destination === "wps")
        button.toggleAttribute("data-dirty", isDirty(destination));
    }
    const dirty = isDirty();
    const own = hasDestinationReadingTemplate(target);
    const shared = !!readReadingTemplate();
    const legacy = !shared && usesLegacyReadingLayout(target);
    const args = { target: target === "craft" ? "Craft" : "WPS" };
    active.textContent = getString(
      own
        ? "pref-template-target-active"
        : shared
          ? "pref-template-target-shared"
          : legacy
            ? "pref-template-target-legacy"
            : "pref-template-target-default",
      { args },
    );
    const statusMessage = compareSaved
      ? "pref-template-comparing"
      : dirty
        ? "pref-template-target-dirty"
        : !own
          ? "pref-template-target-proposal"
          : undefined;
    status.textContent = statusMessage
      ? getString(statusMessage, { args })
      : "";
    save.textContent = getString(
      own ? "pref-template-target-save" : "pref-template-target-enable",
      { args },
    );
    save.disabled = compareSaved || (!dirty && own);
    discard.hidden = !dirty;
    restore.hidden = !own;
    discard.parentElement?.toggleAttribute("hidden", !dirty && restore.hidden);
    compare.hidden = own && !dirty && !compareSaved;
    compare.textContent = getString(
      compareSaved
        ? "pref-template-edit-preview"
        : "pref-template-saved-preview",
    );
    save.hidden = !dirty && own;
    paintPreview();
  }

  function changed() {
    compareSaved = false;
    update();
  }

  function checkbox(field: ReadingField) {
    const label = html("label");
    const input = html("input");
    input.type = "checkbox";
    input.checked = draft.include[readingFields[field]];
    input.dataset.field = field;
    input.addEventListener("change", () => {
      draft.include[readingFields[field]] = input.checked;
      changed();
    });
    label.append(input, doc.createTextNode(getString(fieldLabel[field])));
    return label;
  }

  function styleControl(key: keyof ReadingStyles, inSection = false) {
    const label = html("label");
    const caption = html("span");
    const select = html("select");
    const [heading, ...choices] = styleLabels[key];
    select.dataset.style = key;
    caption.textContent = getString(heading);
    (readingStyleChoices[key] as readonly string[]).forEach((value, i) => {
      if ((value === "native" || value === "pages") && target === "wps") return;
      if (value === "color" && target === "craft") return;
      const option = html("option");
      option.value = value;
      option.textContent = getString(choices[i]);
      select.append(option);
    });
    select.value = readReadingStyles(draft.styles)[key];
    select.addEventListener("change", () => {
      draft.styles = readReadingStyles({
        ...draft.styles,
        [key]: select.value,
      });
      changed();
    });
    if (inSection) {
      label.className = "zws-template-section-style";
      select.setAttribute("aria-label", caption.textContent);
      label.append(select);
    } else {
      label.append(caption, select);
    }
    return label;
  }

  function paintFields() {
    list.replaceChildren();
    styles.replaceChildren(
      styleControl("metadata"),
      styleControl("sections"),
      styleControl("links"),
    );
    for (const [index, section] of draft.order.entries()) {
      const row = html("li");
      row.append(checkbox(section));
      for (const delta of [-1, 1]) {
        const button = html("button");
        button.type = "button";
        button.className = "zws-template-move";
        button.dataset.move = String(delta);
        button.textContent = delta === -1 ? "↑" : "↓";
        const label = getString(
          delta === -1 ? "pref-template-up" : "pref-template-down",
          {
            args: { section: getString(fieldLabel[section]) },
          },
        );
        button.setAttribute("aria-label", label);
        button.title = label;
        button.disabled = !draft.order[index + delta];
        button.addEventListener("click", () => {
          const next = index + delta;
          [draft.order[index], draft.order[next]] = [
            draft.order[next],
            section,
          ];
          paintFields();
          changed();
          const moved = list.children[next];
          const sameDirection = moved?.querySelector<HTMLButtonElement>(
            `[data-move="${delta}"]`,
          );
          const nextFocus = sameDirection?.disabled
            ? moved?.querySelector("input")
            : sameDirection;
          nextFocus?.focus();
        });
        row.append(button);
      }
      row.append(styleControl(section, true));
      list.append(row);
    }
    const paper = html("label");
    const input = html("input");
    input.type = "checkbox";
    input.dataset.field = "paper";
    input.checked = draft.includePaper === true;
    input.addEventListener("change", () => {
      draft.includePaper = input.checked;
      changed();
    });
    paper.append(input, doc.createTextNode(getString("pref-paper-include")));
    metadata.replaceChildren(checkbox("attachments"), checkbox("tags"), paper);
  }

  readMode.addEventListener("click", () => {
    if (showSource || compareSaved) {
      showSource = false;
      compareSaved = false;
      update();
    }
    reader.focus({ preventScroll: true });
    reader.scrollIntoView({ block: "start" });
  });
  editMode.addEventListener("click", () =>
    setEditorOpen(Boolean(editor.hidden)),
  );
  setEditorOpen(false);
  targets.addEventListener("click", (event) => {
    const next = (event.target as HTMLElement | null)
      ?.closest("[data-target]")
      ?.getAttribute("data-target");
    if ((next === "craft" || next === "wps") && next !== target) {
      target = next;
      showSource = false;
      draft = drafts.get(target) ?? newDraft(target);
      drafts.set(target, draft);
      compareSaved = false;
      paintFields();
      update();
    }
  });
  sourceMode.addEventListener("click", () => {
    showSource = !showSource;
    paintPreview();
  });
  sourceButton.addEventListener("click", () => {
    if (selected) selected = undefined;
    else {
      const pane = Zotero.getMainWindow()?.ZoteroPane;
      selected = pane
        ?.getSelectedItems()
        .find((item) => item.isRegularItem() || item.isNote());
      if (!selected) {
        source.textContent = getString("pref-template-no-selection");
        return;
      }
    }
    paintPreview();
  });
  presets?.addEventListener("click", (event: Event) => {
    const preset = (event.target as HTMLElement | null)
      ?.closest("[data-preset]")
      ?.getAttribute("data-preset");
    if (!preset) return;
    draft.order = readingOrder(preset);
    draft.styles = destinationReadingStyles(target, preset);
    paintFields();
    changed();
  });
  compare.addEventListener("click", () => {
    compareSaved = !compareSaved;
    update();
  });
  restore.addEventListener("click", () => {
    if (!hasDestinationReadingTemplate(target)) return;
    if (
      !Services.prompt.confirm(
        doc.defaultView,
        getString("pref-template-restore"),
        getString("pref-template-restore-confirm"),
      )
    )
      return;
    saveDestinationReadingTemplate(target);
    compareSaved = false;
    draft = newDraft(target);
    drafts.set(target, draft);
    paintFields();
    update();
  });
  save.addEventListener("click", () => {
    if (save.disabled) return;
    saveDestinationReadingTemplate(target, draft);
    update();
  });
  discard.addEventListener("click", () => {
    draft = newDraft(target);
    drafts.set(target, draft);
    paintFields();
    changed();
  });
  doc
    .getElementById("zws-settings-panel-content")
    ?.addEventListener("zws-settings-activated", update);
  paintFields();
  update();
}
