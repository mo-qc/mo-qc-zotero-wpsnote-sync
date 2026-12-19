import {
  CRAFT_TEMPLATE_MODULES,
  parseCraftTemplates,
  type CraftTemplate,
} from "../../utils/craftLayout";
import { getPref, setPref } from "../../utils/prefs";

type Draft = ReturnType<typeof parseCraftTemplates>;
type Editor = {
  draft: Draft;
  source: HTMLTextAreaElement;
  preview: HTMLDivElement;
  previewHint: HTMLParagraphElement;
};
const editors = new WeakMap<Element, Editor>();
const mountId = "zws-craft-template-editor";
const htmlNS = "http://www.w3.org/1999/xhtml";
const headingModules = new Set([
  "abstract",
  "notes",
  "annotations",
  "details",
  "attachments",
]);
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
    /\\[\\`*_[\]#~|]|<highlight color="([^"\n]+)"(?: colorDark="([^"\n]+)")?>([^<>\n]*)<\/highlight>|\*\*((?:\\.|[^*\\\n])+?)\*\*|`([^`\n]+)`|!?\[((?:\\.|[^\]\\\n])+)\]\((?:[^()\s]|\([^()\s]*\))*\)/g;
  const appendText = (text: string) => {
    if (text) node.append(doc.createTextNode(previewText(text)));
  };
  let offset = 0;
  for (const match of markdown.matchAll(tokens)) {
    const [raw, light, dark, highlighted, strong, code, link] = match;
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
  let card: HTMLElement | undefined;
  const append = (node: HTMLElement) => {
    if (!card) {
      card = html("section");
      card.setAttribute(
        "style",
        "display:grid;gap:9px;min-width:0;padding:14px;border:1px solid color-mix(in srgb, CanvasText 14%, Canvas);border-radius:10px;background:Canvas",
      );
      root.append(card);
    }
    card.append(node);
  };

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i].trim();
    if (!line) continue;
    const heading = /^(#{1,6})[ \t]+(.+)$/.exec(line);
    if (heading) {
      const level = heading[1].length;
      if (level <= 2) card = undefined;
      const node = html(`h${level}` as `h${1 | 2 | 3 | 4 | 5 | 6}`);
      const size = level === 1 ? "1.65em" : level === 2 ? "1.25em" : "1.05em";
      node.setAttribute("style", `margin:0;font-size:${size};line-height:1.45`);
      appendPreviewInline(doc, node, heading[2]);
      append(node);
      continue;
    }
    if (/^(\*{3,}|-{3,}|_{3,})$/.test(line)) {
      card = undefined;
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

export function getCraftTemplateDraft(doc: Document): Draft | undefined {
  const mount = doc.getElementById(mountId);
  return mount ? editors.get(mount)?.draft : undefined;
}

export function refreshCraftTemplatePreview(
  doc: Document,
  markdown: string,
  sourceLabel: string,
): void {
  const mount = doc.getElementById(mountId);
  const editor = mount && editors.get(mount);
  if (!editor) return;
  editor.source.value = markdown;
  editor.previewHint.textContent = `${sourceLabel} · 模板草稿 · 实际显示以 Craft 为准。`;
  editor.preview.replaceChildren();
  renderCraftTemplateMarkdown(doc, editor.preview, markdown);
}

export function bindCraftTemplateEditor(
  doc: Document,
  refresh: () => void,
): void {
  const mount = doc.getElementById(mountId);
  if (!mount || editors.has(mount)) return;
  const html = <K extends keyof HTMLElementTagNameMap>(tag: K, text?: string) =>
    htmlElement(doc, tag, text);
  const xul = (tag: string) => {
    const node = doc.createXULElement(tag);
    node.setAttribute("native", "true");
    return node;
  };
  const row = () => {
    const node = html("div");
    node.setAttribute(
      "style",
      "display:flex;flex-wrap:wrap;gap:8px;align-items:center",
    );
    return node;
  };
  const button = (label: string, action: string, run: () => void) => {
    const node = xul("button");
    node.setAttribute("label", label);
    node.id = `zws-craft-template-${action}`;
    node.setAttribute("data-action", action);
    node.addEventListener("command", run);
    return node;
  };
  const choose = (
    label: string,
    id: string,
    options: readonly (readonly [string, string])[],
    selected: string,
    update: (value: string) => void,
  ) => {
    const field = row();
    const caption = xul("label");
    caption.setAttribute("value", label);
    caption.setAttribute("control", id);
    const menu = xul("menulist") as XULMenuListElement;
    menu.id = id;
    menu.setAttribute("aria-label", label);
    const popup = xul("menupopup");
    for (const [value, title] of options) {
      const item = xul("menuitem");
      item.setAttribute("value", value);
      item.setAttribute("label", title);
      popup.append(item);
    }
    menu.append(popup);
    menu.value = selected;
    menu.addEventListener("command", () => update(menu.value));
    field.append(caption, menu);
    return field;
  };
  const status = html("p");
  status.id = "zws-craft-template-status";
  status.setAttribute("role", "status");
  status.setAttribute("aria-live", "polite");
  const read = () => {
    try {
      return parseCraftTemplates(String(getPref("craftTemplatesJson") || ""));
    } catch {
      status.textContent =
        "已保存的 Craft 模板无效，已载入默认草稿；请检查后重新保存。";
      return parseCraftTemplates("");
    }
  };
  const source = html("textarea");
  source.id = "zws-craft-template-markdown";
  source.className = "zws-textarea zws-preview zws-mono";
  source.rows = 10;
  source.readOnly = true;
  source.setAttribute("aria-label", "Craft 模板草稿 Markdown 源码");
  const preview = html("div");
  preview.id = "zws-craft-template-preview";
  preview.setAttribute(
    "style",
    "display:grid;gap:10px;padding:12px;border:1px solid color-mix(in srgb, CanvasText 16%, Canvas);border-radius:12px;background:color-mix(in srgb, CanvasText 5%, Canvas);color:CanvasText;overflow-wrap:anywhere;max-height:480px;overflow:auto",
  );
  const previewHint = html("p");
  const editor: Editor = { draft: read(), source, preview, previewHint };
  editors.set(mount, editor);
  const active = () =>
    editor.draft.templates.find((t) => t.id === editor.draft.activeId)!;
  const enabled = xul("checkbox") as XULCheckboxElement;
  enabled.id = "zws-craft-template-enabled";
  enabled.setAttribute("label", "启用 Craft 排版");
  enabled.setAttribute("aria-describedby", "zws-craft-template-help");
  const controls = html("div");
  const modules = html("div");
  modules.setAttribute("style", "display:grid;gap:8px");
  const structure = html("div");
  structure.id = "zws-craft-template-structure";
  structure.append(html("h4", "Craft 卡片预览"), previewHint, preview);
  const changed = () => {
    status.textContent = "有未保存的修改，请点击“保存 Craft 设置”。";
    refresh();
  };
  const renderModules = () => {
    modules.replaceChildren();
    const template = active();
    template.modules.forEach((module, index) => {
      const label = CRAFT_TEMPLATE_MODULES.find(
        (m) => m.id === module.id,
      )!.label;
      const field = row();
      field.setAttribute("data-module", module.id);
      const check = xul("checkbox") as XULCheckboxElement;
      check.id = `zws-craft-module-${module.id}`;
      check.setAttribute("label", label);
      check.checked = module.enabled;
      check.addEventListener("command", () => {
        module.enabled = check.checked;
        changed();
      });
      field.append(check);
      if (headingModules.has(module.id)) {
        const input = html("input");
        input.className = "zws-input";
        input.type = "text";
        input.value = module.heading;
        input.maxLength = 120;
        input.placeholder = `${label}标题（可留空）`;
        input.setAttribute("aria-label", `${label}标题`);
        input.addEventListener("input", () => {
          module.heading = input.value;
          changed();
        });
        field.append(input);
      }
      for (const [delta, caption] of [
        [-1, "上移"],
        [1, "下移"],
      ] as const) {
        const move = button(
          caption,
          `${module.id}-${delta < 0 ? "up" : "down"}`,
          () => {
            const next = index + delta;
            [template.modules[index], template.modules[next]] = [
              template.modules[next],
              template.modules[index],
            ];
            renderModules();
            changed();
            (
              doc.getElementById(
                `zws-craft-module-${module.id}`,
              ) as HTMLElement | null
            )?.focus();
          },
        );
        if (index + delta < 0 || index + delta >= template.modules.length)
          move.setAttribute("disabled", "true");
        field.append(move);
      }
      modules.append(field);
    });
  };
  const renderControls = () => {
    controls.replaceChildren();
    enabled.checked = editor.draft.enabled;
    const template = active();
    controls.append(
      choose(
        "选择模板",
        "zws-craft-template-select",
        editor.draft.templates.map((t) => [t.id, t.name]),
        template.id,
        (value) => {
          editor.draft.activeId = value;
          renderControls();
          changed();
        },
      ),
    );
    const names = row();
    const nameLabel = html("label", "模板名称");
    nameLabel.htmlFor = "zws-craft-template-name";
    const name = html("input");
    name.id = nameLabel.htmlFor;
    name.className = "zws-input";
    name.type = "text";
    name.maxLength = 100;
    name.value = template.name;
    name.addEventListener("input", () => {
      template.name = name.value;
      const menu = doc.getElementById(
        "zws-craft-template-select",
      ) as XULMenuListElement;
      menu.selectedItem?.setAttribute("label", name.value || "未命名模板");
      changed();
    });
    names.append(
      nameLabel,
      name,
      button("复制为我的模板", "copy", () => {
        if (editor.draft.templates.length >= 50) {
          status.textContent = "最多保存 50 个模板，请先删除不需要的模板。";
          return;
        }
        const copy: CraftTemplate = JSON.parse(JSON.stringify(template));
        copy.id = `custom-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
        copy.name = `${template.name.slice(0, 90)}（副本）`;
        editor.draft.templates.push(copy);
        editor.draft.activeId = copy.id;
        renderControls();
        changed();
      }),
    );
    const remove = button("删除模板", "delete", () => {
      editor.draft.templates = editor.draft.templates.filter(
        (t) => t.id !== template.id,
      );
      editor.draft.activeId = editor.draft.templates[0].id;
      renderControls();
      changed();
    });
    if (editor.draft.templates.length === 1)
      remove.setAttribute("disabled", "true");
    names.append(remove);
    controls.append(names);
    const styles = row();
    const styleOptions = {
      accent: [
        "强调色",
        [
          ["ocean", "海洋蓝"],
          ["forest", "森林绿"],
          ["plum", "梅紫"],
          ["neutral", "中性灰"],
        ],
      ],
      abstractStyle: [
        "摘要样式",
        [
          ["callout", "提示块"],
          ["quote", "引用"],
          ["plain", "正文"],
        ],
      ],
      detailsStyle: [
        "详情样式",
        [
          ["table", "表格"],
          ["list", "列表"],
        ],
      ],
      separator: [
        "分隔方式",
        [
          ["subtle", "轻分隔"],
          ["strong", "明显分隔"],
          ["none", "无分隔"],
        ],
      ],
    } as const;
    for (const key of Object.keys(
      styleOptions,
    ) as (keyof typeof styleOptions)[]) {
      const [caption, options] = styleOptions[key];
      styles.append(
        choose(
          caption,
          `zws-craft-template-${key}`,
          options,
          template[key],
          (value) => {
            Object.assign(template, { [key]: value });
            changed();
          },
        ),
      );
    }
    controls.append(styles);
    renderModules();
  };
  enabled.addEventListener("command", () => {
    editor.draft.enabled = enabled.checked;
    changed();
  });
  const actions = row();
  actions.append(
    button("保存 Craft 设置", "save", () => {
      const invalid = editor.draft.templates.find(
        (t) => !t.modules.some((m) => m.enabled),
      );
      if (invalid) {
        status.textContent = `模板“${invalid.name || "未命名模板"}”至少需要开启一个模块，当前未保存。`;
        return;
      }
      if (editor.draft.templates.some((t) => !t.name.trim())) {
        status.textContent = "请填写模板名称后再保存，当前未保存。";
        return;
      }
      try {
        const raw = JSON.stringify(editor.draft);
        parseCraftTemplates(raw);
        setPref("craftTemplatesJson", raw);
        status.textContent = editor.draft.enabled
          ? "已保存，后续 Craft 同步将使用当前模板。"
          : "已保存，后续 Craft 同步将使用原有排版。";
        refresh();
      } catch (error) {
        status.textContent = `保存失败：${error instanceof Error ? error.message : String(error)}`;
      }
    }),
    button("撤销未保存修改", "discard", () => {
      status.textContent = "已撤销未保存修改，恢复上次保存的模板。";
      editor.draft = read();
      renderControls();
      refresh();
    }),
  );
  const markdown = html("div");
  const sourceToggle = html("button", "查看草稿 Markdown 源码");
  sourceToggle.type = "button";
  sourceToggle.setAttribute("aria-expanded", "false");
  const sourceContainer = html("div");
  sourceContainer.id = "zws-craft-template-source";
  sourceContainer.hidden = true;
  sourceToggle.setAttribute("aria-controls", sourceContainer.id);
  sourceToggle.addEventListener("click", () => {
    sourceContainer.hidden = !sourceContainer.hidden;
    sourceToggle.setAttribute("aria-expanded", String(!sourceContainer.hidden));
  });
  sourceContainer.append(source);
  markdown.append(sourceToggle, sourceContainer);
  structure.append(markdown);
  structure.setAttribute("style", "min-width:0");
  const moduleSettings = html("div");
  moduleSettings.setAttribute("style", "min-width:0");
  moduleSettings.append(html("h4", "模块与顺序"), modules);
  const workspace = html("div");
  workspace.setAttribute(
    "style",
    "display:grid;grid-template-columns:minmax(0,1fr);gap:16px",
  );
  workspace.append(moduleSettings, structure);
  const help = html(
    "p",
    "开启后，普通 Craft 同步使用所选模板。关闭后使用原有排版。开关和模板修改都在保存后生效。",
  );
  help.id = "zws-craft-template-help";
  mount.classList.add("zws-card");
  mount.replaceChildren(
    Object.assign(html("h3", "Craft 模板编辑器"), {
      className: "zws-card-title",
    }),
    enabled,
    help,
    controls,
    workspace,
    actions,
    status,
  );
  renderControls();
  if (!status.textContent)
    status.textContent = "尚未修改；保存后才用于 Craft 同步。";
  refresh();
}
