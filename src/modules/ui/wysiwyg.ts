import type { LayoutBlock } from "../../types/layout";
import { parsePresentationProfile } from "../pko/layout/profile";
import { renderZoteroLayout, type layout } from "../pko/layout";
import { renderWpsLayout } from "../pko/layout/wps";
import { renderSemanticXml } from "../../utils/semanticRender";

export function previewBatch(
  blocks: readonly LayoutBlock[],
  offset: number,
  batchSize: number,
  surface: "craft" | "wps" | "zotero" = "zotero",
) {
  const limit =
    Number.isInteger(batchSize) && batchSize > 0
      ? Math.min(batchSize, 200)
      : 50;
  const selected = blocks.slice(
    offset,
    offset + (blocks.length > 200 ? limit : 200),
  );
  const runs: {
    approximate: boolean;
    tableHeader: boolean;
    blocks: LayoutBlock[];
  }[] = [];
  for (const block of selected) {
    const approximate =
      ["formula", "linkcard", "figure_caption", "page"].includes(block.role) ||
      (surface === "craft" &&
        [
          "callout",
          "caption",
          "annotation_caption",
          "annotation_comment",
        ].includes(block.role));
    const tableHeader =
      surface === "craft" &&
      block.role === "table" &&
      !!block.postWrite?.some(
        ({ op, payload }) =>
          op === "put" &&
          (payload as { tableFormatting?: { headerRow?: boolean } } | null)
            ?.tableFormatting?.headerRow === true,
      );
    const last = runs[runs.length - 1];
    if (
      !approximate &&
      !tableHeader &&
      last &&
      !last.approximate &&
      !last.tableHeader
    )
      last.blocks.push(block);
    else runs.push({ approximate, tableHeader, blocks: [block] });
  }
  return { runs, next: offset + selected.length };
}

export function mountLayoutPreview(
  host: Element,
  plan: ReturnType<typeof layout>,
  batchSize = 50,
  paletteJson = "",
) {
  const doc = host.ownerDocument;
  if (!doc) return;
  const surfaces = ["zotero", "wps", "craft"] as const;
  const controls = doc.createElementNS(
    "http://www.w3.org/1999/xhtml",
    "select",
  ) as HTMLSelectElement;
  controls.setAttribute("aria-label", "预览目标");
  for (const [index, surface] of surfaces.entries()) {
    const option = doc.createElementNS(
      "http://www.w3.org/1999/xhtml",
      "option",
    ) as HTMLOptionElement;
    option.value = surface;
    option.textContent = `${index + 1} · ${surface}`;
    controls.append(option);
  }
  controls.className = "zws-preview-narrow";
  const tabs = doc.createElementNS("http://www.w3.org/1999/xhtml", "div");
  tabs.className = "zws-preview-wide";
  tabs.setAttribute("role", "group");
  tabs.setAttribute("aria-label", "预览目标");
  const tabButtons = surfaces.map((surface, index) => {
    const button = doc.createElementNS(
      "http://www.w3.org/1999/xhtml",
      "button",
    );
    button.setAttribute("type", "button");
    button.textContent = `${index + 1} · ${surface}`;
    button.addEventListener("click", () => {
      controls.value = surface;
      reset();
    });
    tabs.append(button);
    return button;
  });
  const message = doc.createElementNS("http://www.w3.org/1999/xhtml", "p");
  message.textContent = "近似渲染，最终以端上回读为准";
  const content = doc.createElementNS("http://www.w3.org/1999/xhtml", "div");
  content.setAttribute("class", "zws-render-view");
  const more = doc.createElementNS(
    "http://www.w3.org/1999/xhtml",
    "button",
  ) as HTMLButtonElement;
  more.textContent = "加载更多";
  const locked = doc.createElementNS("http://www.w3.org/1999/xhtml", "p");
  locked.setAttribute("aria-disabled", "true");
  locked.className = "zws-preview-locked";
  locked.textContent = "🔒 手写区不参与排版";
  const theme = doc.defaultView?.matchMedia("(prefers-color-scheme: dark)");
  let profile = parsePresentationProfile(paletteJson) ?? undefined;
  let offset = 0;
  const view = doc.defaultView;
  const renderBatch = new Map<Element, () => void>();
  const observer = view?.IntersectionObserver
    ? new view.IntersectionObserver(
        (entries: IntersectionObserverEntry[]) => {
          for (const { target, isIntersecting } of entries) {
            const render = renderBatch.get(target);
            if (!render) continue;
            const batch = target as HTMLElement;
            if (isIntersecting) {
              if (!batch.hasChildNodes()) render();
              batch.style.minHeight = "";
            } else if (
              batch.hasChildNodes() &&
              !batch.contains(doc.activeElement)
            ) {
              const height = batch.getBoundingClientRect().height;
              if (height > 0) {
                batch.style.minHeight = `${height}px`;
                batch.replaceChildren();
              }
            }
          }
        },
        { rootMargin: "600px 0px" },
      )
    : undefined;
  const append = () => {
    const surface =
      surfaces.find((entry) => entry === controls.value) ?? "zotero";
    const { blocks } = plan.surfaces[surface];
    const { runs, next } = previewBatch(blocks, offset, batchSize, surface);
    const batch = doc.createElementNS("http://www.w3.org/1999/xhtml", "div");
    if (blocks.length > 200) batch.className = "zws-preview-batch";
    const render = () => {
      const mode = theme?.matches ? "dark" : "light";
      batch.replaceChildren();
      for (const run of runs) {
        const html =
          surface === "zotero"
            ? renderZoteroLayout(run.blocks, mode, profile).html
            : renderSemanticXml(renderWpsLayout(run.blocks, mode, profile).xml);
        if (!html) continue;
        const wrapper = doc.createElementNS(
          "http://www.w3.org/1999/xhtml",
          "div",
        );
        wrapper.setAttribute("data-preview-surface", surface);
        wrapper.insertAdjacentHTML("beforeend", html);
        if (run.tableHeader) {
          const table = wrapper.querySelector("table");
          const first = table?.querySelector("tr");
          if (table && first) {
            table.setAttribute("data-craft-header", "true");
            for (const cell of Array.from(first.children)) {
              const heading = doc.createElementNS(
                "http://www.w3.org/1999/xhtml",
                "th",
              );
              heading.className = "rv-td";
              heading.setAttribute("scope", "col");
              while (cell.firstChild) heading.appendChild(cell.firstChild);
              cell.replaceWith(heading);
            }
          }
        }
        if (run.approximate) {
          const hint = doc.createElementNS(
            "http://www.w3.org/1999/xhtml",
            "small",
          );
          hint.textContent = "⚠ 端上可能不同";
          wrapper.append(hint);
        }
        batch.append(wrapper);
      }
    };
    render();
    if (batch.hasChildNodes()) {
      content.append(batch);
      if (blocks.length > 200 && observer) {
        renderBatch.set(batch, render);
        observer.observe(batch);
      }
    }
    offset = next;
    more.hidden = offset >= blocks.length;
  };
  const reset = () => {
    tabButtons.forEach((button, index) =>
      button.setAttribute(
        "aria-pressed",
        String(controls.value === surfaces[index]),
      ),
    );
    observer?.disconnect();
    renderBatch.clear();
    offset = 0;
    content.replaceChildren();
    append();
  };
  more.addEventListener("click", append);
  controls.addEventListener("change", reset);
  host.addEventListener("keydown", (raw: Event) => {
    const ev = raw as KeyboardEvent;
    if (
      ev.target === controls ||
      ev.altKey ||
      ev.ctrlKey ||
      ev.metaKey ||
      ev.isComposing
    )
      return;
    const surface = surfaces[Number(ev.key) - 1];
    if (!/^[123]$/.test(ev.key) || !surface) return;
    controls.value = surface;
    reset();
  });
  reset();
  if (!content.childNodes.length) return;
  host.replaceChildren(message, tabs, controls, content, more, locked);
  const repaint = () => {
    if (renderBatch.size) {
      for (const [batch, render] of renderBatch) {
        if (batch.hasChildNodes()) render();
      }
      return;
    }
    const visible = offset;
    reset();
    while (offset < visible && !more.hidden) append();
  };
  theme?.addEventListener("change", repaint);
  doc.defaultView?.addEventListener(
    "unload",
    () => {
      observer?.disconnect();
      renderBatch.clear();
      theme?.removeEventListener("change", repaint);
    },
    { once: true },
  );
  return (raw: string) => {
    const next = parsePresentationProfile(raw);
    if (!next) return;
    profile = next;
    repaint();
  };
}
