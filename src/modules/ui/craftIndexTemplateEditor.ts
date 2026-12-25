import { getString } from "../../utils/locale";
import { computeContentHash } from "../../utils/contentHash";
import {
  getCraftConfig,
  getCraftConfigurationRevision,
  getPref,
  setPref,
} from "../../utils/prefs";
import {
  getCraftIndexValues,
  libraryFields,
  type LibraryField,
} from "../craftLibrary";
import { getCraftClient, type CraftDocument } from "../craftClient";
import {
  buildCraftIndexSchema,
  createCraftIndexTemplate,
  verifyCraftIndexTemplate,
  parseCraftIndexTemplate,
  CraftIndexTemplateError,
  type CraftIndexCreation,
  type CraftIndexTemplate,
} from "../craftIndexTemplate";
import { beginOperation, endOperation } from "../syncEngine";
import { getSelectedItems } from "../zoteroItem";
import { createAbortController } from "./shared";

export function craftIndexFieldLabel(source: LibraryField) {
  const ids = {
    identity: "pref-index-field-identity",
    authors: "pref-index-field-authors",
    year: "pref-index-field-year",
    publication: "pref-index-field-publication",
    doi: "pref-index-field-doi",
    sourceUrl: "pref-index-field-source",
    tags: "pref-index-field-tags",
    detailUrl: "pref-index-field-detail",
    readingStatus: "pref-index-field-status",
    dateAdded: "pref-index-field-date-added",
    publicationType: "pref-index-field-publication-type",
  } as const;
  return getString(ids[source]);
}

const defaultTemplate = (): CraftIndexTemplate => ({
  version: 1,
  name: getString("pref-index-default-name"),
  title: getString("pref-index-title-column"),
  columns: (["authors", "year", "publication", "doi", "identity"] as const).map(
    (source) => ({ source, name: craftIndexFieldLabel(source) }),
  ),
});

const HTML_NS = "http://www.w3.org/1999/xhtml";

export function bindCraftIndexTemplateEditor(doc: Document): void {
  const root = doc.getElementById("zws-index-editor");
  const win = doc.defaultView;
  if (!root || !win) return;
  const control = <T extends HTMLElement>(id: string) =>
    doc.getElementById("zws-index-" + id) as T;
  const html = <K extends keyof HTMLElementTagNameMap>(tag: K) =>
    doc.createElementNS(HTML_NS, tag) as HTMLElementTagNameMap[K];
  const name = control<HTMLInputElement>("name");
  const title = control<HTMLInputElement>("title");
  const columns = control("columns");
  const addColumn = control<HTMLSelectElement>("add");
  const preview = control("preview");
  const target = control<HTMLSelectElement>("target");
  const refreshTargets = control<HTMLButtonElement>("load");
  const create = control<HTMLButtonElement>("publish");
  const recover = control<HTMLButtonElement>("recover");
  const resetPending = control<HTMLButtonElement>("reset-pending");
  const importButton = control<HTMLButtonElement>("import");
  const exportButton = control<HTMLButtonElement>("export");
  const activeIndex = control("active");
  const status = control("status");
  let draft = defaultTemplate();
  try {
    const raw = getPref("craftIndexTemplate");
    if (raw) draft = parseCraftIndexTemplate(JSON.parse(raw));
  } catch {
    // The bundled template is usable if an old or edited draft fails validation.
  }
  let busy: AbortController | undefined;
  let disposed = false;
  let documents: CraftDocument[] = [];
  let targetScope = "";
  const scope = () => {
    const { link, token } = getCraftConfig();
    return link && token
      ? computeContentHash(JSON.stringify([link, token]))
      : "";
  };
  const pending = () => {
    const value = getPref("craftIndexCreation");
    return value ? (JSON.parse(value) as CraftIndexCreation) : undefined;
  };
  const checkpoint = (value: CraftIndexCreation | null) => {
    if (
      setPref("craftIndexCreation", value ? JSON.stringify(value) : "") ===
      false
    )
      throw new Error("Could not save the Craft creation checkpoint");
    Services.prefs.savePrefFile(null);
  };
  const message = (
    id: Parameters<typeof getString>[0],
    state: "error" | "success" | "working" | "" = "",
  ) => {
    status.textContent = getString(id);
    status.dataset.state = state;
  };
  const option = (value: string, text: string) => {
    const el = html("option");
    el.value = value;
    el.textContent = text;
    return el;
  };
  const showActive = () => {
    const enabled =
      getPref("craftLibraryEnabled") && getPref("syncTargetCraft");
    activeIndex.textContent = getString(
      enabled ? "pref-index-active" : "pref-index-inactive",
    );
    activeIndex.dataset.state = enabled ? "success" : "";
    const id = getPref("craftLibraryCollectionId");
    activeIndex.title = id || "";
  };
  const paint = () => {
    let valid = true;
    try {
      parseCraftIndexTemplate(draft);
    } catch {
      valid = false;
    }
    const waiting = Boolean(getPref("craftIndexCreation"));
    const connected = Boolean(scope());
    create.disabled = Boolean(
      busy ||
      waiting ||
      !valid ||
      !connected ||
      !target.value ||
      targetScope !== scope(),
    );
    recover.hidden = !waiting;
    resetPending.hidden = !waiting;
    resetPending.disabled = Boolean(busy);
    recover.disabled = Boolean(busy || !connected);
    refreshTargets.disabled = Boolean(busy || !connected);
    exportButton.disabled = !valid || !!busy;
    importButton.disabled = !!busy;
    root.setAttribute("aria-busy", String(Boolean(busy)));
    const hint = control("hint");
    hint.textContent = !connected
      ? getString("pref-index-needs-connection")
      : !valid
        ? getString("pref-index-invalid")
        : !target.value && !waiting
          ? getString("pref-index-needs-destination")
          : "";
    showActive();
  };
  const paintPreview = () => {
    let sample: ReturnType<typeof getCraftIndexValues> | undefined;
    const item = getSelectedItems().find(
      (entry) => entry.isRegularItem?.() || entry.isNote?.(),
    );
    if (item) sample = getCraftIndexValues(item);
    const table = html("table");
    const thead = html("thead");
    const tbody = html("tbody");
    const head = html("tr");
    const body = html("tr");
    thead.append(head);
    tbody.append(body);
    table.append(thead, tbody);
    const schema = buildCraftIndexSchema(draft);
    for (const [label, value] of [
      [schema.contentPropDetails.name, sample?.title],
      ...draft.columns.map(({ source }, index) => [
        schema.properties[index].name,
        sample?.values[source],
      ]),
    ]) {
      const th = html("th");
      th.scope = "col";
      th.textContent = label || "—";
      th.title = label || "";
      head.appendChild(th);
      const cell = html("td");
      cell.textContent = value || "—";
      cell.title = value || "";
      body.append(cell);
    }
    preview.replaceChildren(table);
  };
  const saveDraft = () => {
    setPref("craftIndexTemplate", JSON.stringify(draft));
    paintPreview();
    paint();
  };
  const render = () => {
    name.value = draft.name;
    title.value = draft.title;
    addColumn.replaceChildren(option("", getString("pref-index-add-field")));
    for (const key of libraryFields)
      if (!draft.columns.some((col) => col.source === key))
        addColumn.appendChild(option(key, craftIndexFieldLabel(key)));
    columns.replaceChildren();
    draft.columns.forEach((column, index) => {
      const row = html("div");
      row.className = "zws-index-field";
      const source = html("span");
      source.className = "zws-index-source";
      source.textContent = craftIndexFieldLabel(column.source);
      const label = html("input");
      label.type = "text";
      label.value = column.name;
      label.setAttribute(
        "aria-label",
        getString("pref-index-column-label", {
          args: { name: source.textContent },
        }),
      );
      label.addEventListener("input", () => {
        column.name = label.value;
        saveDraft();
      });
      const actions = html("div");
      actions.className = "zws-index-field-actions";
      for (const step of [-1, 1]) {
        const button = html("button");
        const description = getString(
          step < 0 ? "pref-index-move-up" : "pref-index-move-down",
        );
        button.type = "button";
        button.textContent = step < 0 ? "↑" : "↓";
        button.title = description;
        button.setAttribute("aria-label", description);
        button.disabled =
          index + step < 0 || index + step >= draft.columns.length;
        button.addEventListener("click", () => {
          draft.columns.splice(index, 1);
          draft.columns.splice(index + step, 0, column);
          render();
          const labels = columns.querySelectorAll<HTMLInputElement>("input");
          labels[index + step]?.focus();
          saveDraft();
        });
        actions.appendChild(button);
      }
      if (column.source !== "identity") {
        const remove = html("button");
        remove.type = "button";
        remove.textContent = "×";
        remove.setAttribute(
          "aria-label",
          getString("pref-index-remove-field", {
            args: { name: source.textContent },
          }),
        );
        remove.addEventListener("click", () => {
          draft.columns.splice(index, 1);
          render();
          addColumn.focus();
          saveDraft();
        });
        actions.appendChild(remove);
      }
      row.append(source, label, actions);
      columns.appendChild(row);
    });
    paintPreview();
    paint();
  };

  name.addEventListener("input", () => {
    draft.name = name.value;
    saveDraft();
  });
  title.addEventListener("input", () => {
    draft.title = title.value;
    saveDraft();
  });
  addColumn.addEventListener("change", () => {
    const source = libraryFields.find((field) => field === addColumn.value);
    if (!source) return;
    draft.columns.push({ source, name: craftIndexFieldLabel(source) });
    render();
    columns
      .querySelector<HTMLInputElement>(".zws-index-field:last-child input")
      ?.focus();
    saveDraft();
  });
  target.addEventListener("change", paint);
  const loadTargets = async () => {
    if (busy || !scope()) return;
    const startScope = scope();
    const controller = createAbortController();
    busy = controller;
    const { link, token } = getCraftConfig();
    paint();
    message("pref-index-loading", "working");
    try {
      const { items } = await getCraftClient(
        link,
        token,
        controller.signal,
      ).listDocuments();
      if (disposed || startScope !== scope()) return;
      documents = items.filter(({ id, title }) => id && title);
      targetScope = startScope;
      const prior = target.value;
      target.replaceChildren(
        option("", getString("pref-index-pick-destination")),
      );
      documents.forEach(({ id, title }) =>
        target.appendChild(option(id, title!)),
      );
      if (documents.some(({ id }) => id === prior)) target.value = prior;
      message(
        documents.length
          ? "pref-index-pick-destination"
          : "pref-index-no-documents",
      );
    } catch {
      if (!disposed) message("pref-index-read-failed", "error");
    } finally {
      busy = undefined;
      if (!disposed) paint();
    }
  };
  refreshTargets.addEventListener("click", () => void loadTargets());

  const publish = async (checkOnly: boolean) => {
    const startScope = scope();
    if (!startScope || busy || !beginOperation("craft-index-template")) return;
    const revision = getCraftConfigurationRevision();
    const controller = createAbortController();
    busy = controller;
    const config = getCraftConfig();
    const validate = () => {
      if (
        disposed ||
        controller.signal.aborted ||
        revision !== getCraftConfigurationRevision() ||
        scope() !== startScope
      )
        throw new CraftIndexTemplateError("pending");
    };
    paint();
    message(
      checkOnly ? "pref-index-verifying" : "pref-index-publishing",
      "working",
    );
    try {
      const client = getCraftClient(
        config.link,
        config.token,
        controller.signal,
      );
      const waiting = pending();
      const template = waiting?.template ?? parseCraftIndexTemplate(draft);
      const pageId = target.value;
      if (
        checkOnly
          ? waiting?.scope !== startScope
          : waiting ||
            targetScope !== startScope ||
            !documents.some(({ id }) => id === pageId)
      )
        throw new CraftIndexTemplateError("pending");
      const verified = checkOnly
        ? await verifyCraftIndexTemplate(client, waiting!, checkpoint, validate)
        : await createCraftIndexTemplate(
            client,
            { scope: startScope, pageId, template },
            checkpoint,
            validate,
          );

      const old = {
        id: getPref("craftLibraryCollectionId"),
        fields: getPref("craftLibraryFields"),
        active: getPref("craftLibraryEnabled"),
        craft: getPref("syncTargetCraft"),
      };
      try {
        if (
          setPref("craftLibraryCollectionId", verified.id) === false ||
          setPref("craftLibraryFields", JSON.stringify(verified.fields)) ===
            false ||
          setPref("craftLibraryEnabled", true) === false ||
          setPref("syncTargetCraft", true) === false
        )
          throw new Error("Could not activate the Craft index");
        checkpoint(null);
      } catch (error) {
        setPref("craftLibraryCollectionId", old.id);
        setPref("craftLibraryFields", old.fields);
        setPref("craftLibraryEnabled", old.active);
        setPref("syncTargetCraft", old.craft);
        throw error;
      }
      doc
        .getElementById("zws-craft-library")
        ?.dispatchEvent(new win.Event("zws-index-applied"));
      message("pref-index-published", "success");
    } catch (error) {
      if (disposed) return;
      const reason =
        error instanceof CraftIndexTemplateError ? error.reason : "layout";
      message(
        getPref("craftIndexCreation")
          ? "pref-index-pending"
          : reason === "rejected"
            ? "pref-index-rejected"
            : reason === "invalid"
              ? "pref-index-invalid"
              : "pref-index-read-failed",
        "error",
      );
    } finally {
      endOperation();
      busy = undefined;
      if (!disposed) paint();
    }
  };
  create.addEventListener("click", () => void publish(false));
  recover.addEventListener("click", () => void publish(true));
  resetPending.addEventListener("click", () => {
    if (
      busy ||
      !getPref("craftIndexCreation") ||
      !Services.prompt.confirm(
        win,
        getString("pref-index-reset-pending"),
        getString("pref-index-reset-confirm"),
      )
    )
      return;
    try {
      checkpoint(null);
      status.textContent = "";
      paint();
    } catch {
      message("pref-index-pending", "error");
    }
  });

  const file = async (mode: "open" | "save") => {
    try {
      const path = await new ztoolkit.FilePicker(
        getString(mode === "open" ? "pref-index-import" : "pref-index-export"),
        mode,
        [["JSON", "*.json"]],
        "craft-index-template.json",
        win,
      ).open();
      if (!path || disposed) return;
      if (mode === "open") {
        if (((await IOUtils.stat(path)).size ?? 0) > 65536)
          throw new CraftIndexTemplateError("invalid");
        draft = parseCraftIndexTemplate(
          JSON.parse(await IOUtils.readUTF8(path)),
        );
        render();
        saveDraft();
        message("pref-index-imported", "success");
      } else {
        const portable = parseCraftIndexTemplate(draft);
        await IOUtils.writeUTF8(path, JSON.stringify(portable, null, 2) + "\n");
        message("pref-index-exported", "success");
      }
    } catch {
      if (!disposed) message("pref-index-file-failed", "error");
    }
  };
  importButton.addEventListener("click", () => void file("open"));
  exportButton.addEventListener("click", () => void file("save"));
  doc.querySelector('[data-tab="index"]')?.addEventListener("click", () => {
    paintPreview();
    paint();
  });
  doc.getElementById("zws-settings-index")?.addEventListener("click", () => {
    const tab = doc.querySelector<HTMLButtonElement>('[data-tab="index"]');
    tab?.click();
    tab?.focus();
  });
  for (const input of doc.querySelectorAll(
    '[id$="-craftApiLink"], [id$="-craftApiToken"], [id$="-syncTargetCraft"]',
  ))
    for (const event of [
      "input",
      "change",
      "synctopreference",
      "syncfrompreference",
    ])
      input.addEventListener(event, () => {
        void Promise.resolve().then(paint);
      });
  win.addEventListener(
    "unload",
    () => {
      disposed = true;
      busy?.abort();
    },
    { once: true },
  );

  doc.getElementById("zws-pref-apply")?.addEventListener("click", paint);
  if (getPref("craftIndexCreation")) message("pref-index-pending", "error");
  render();
}
