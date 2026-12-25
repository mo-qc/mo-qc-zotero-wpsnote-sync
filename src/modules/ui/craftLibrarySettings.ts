import { getString } from "../../utils/locale";
import { getCraftConfig, getPref } from "../../utils/prefs";
import { getCraftClient } from "../craftClient";
import {
  libraryFields,
  isCraftLibraryFieldType,
  suggestCraftLibraryFields,
  type LibraryField,
  parseCollections,
  parseLibrarySchema,
} from "../craftLibrary";
import { craftIndexFieldLabel } from "./craftIndexTemplateEditor";
import { createAbortController } from "./shared";

const HTML_NS = "http://www.w3.org/1999/xhtml";
const requiredFields = new Set<string>(["identity"]);
type Schema = ReturnType<typeof parseLibrarySchema>;

export function bindCraftLibrarySettings(doc: Document): () => void {
  const root = doc.getElementById("zws-craft-library");
  if (!root) return () => {};
  const input = (id: string) => doc.getElementById(id) as HTMLInputElement;
  const button = (id: string) => doc.getElementById(id) as HTMLButtonElement;
  const collection = input("zws-library-collection");
  const fields = doc.getElementById(
    "zws-library-fields",
  ) as HTMLTextAreaElement;
  const choices = doc.getElementById(
    "zws-library-collections",
  ) as HTMLSelectElement;
  const discover = button("zws-library-discover");
  const loadSchema = button("zws-library-schema");
  const mapping = doc.getElementById("zws-library-mapping") as HTMLElement;
  const status = doc.getElementById("zws-library-status")!;
  const connectionInputs = [
    doc.querySelector<HTMLInputElement>('[id$="-craftApiLink"]'),
    doc.querySelector<HTMLInputElement>('[id$="-craftApiToken"]'),
  ];
  const listeners: Array<() => void> = [];
  const mappingListeners: Array<() => void> = [];
  const clearMappingListeners = () => {
    for (const cleanup of mappingListeners.splice(0)) cleanup();
  };
  const listen = (target: EventTarget, type: string, fn: () => void) => {
    target.addEventListener(type, fn);
    listeners.push(() => target.removeEventListener(type, fn));
  };
  let disposed = false;
  let generation = 0;
  let active: AbortController | undefined;
  let schema: Schema | undefined;
  let schemaId = "";
  const selects = new Map<LibraryField, HTMLSelectElement>();
  const say = (text: string) => {
    status.textContent = text;
  };
  const getMapping = (): Partial<Record<LibraryField, string>> => {
    try {
      const value = JSON.parse(fields.value);
      return value && typeof value === "object" && !Array.isArray(value)
        ? value
        : {};
    } catch {
      return {};
    }
  };
  const savedConfig = () => {
    const config = getCraftConfig();
    if (!config.link || !config.token) {
      say("请先保存有效的 Craft 连接配置。");
      return;
    }
    if (
      (connectionInputs[0] &&
        connectionInputs[0].value.trim() !== config.link) ||
      (connectionInputs[1] &&
        connectionInputs[1].value.trim() !== config.token.trim())
    ) {
      say("连接输入与已保存的 Craft 配置不同，请先保存连接后重新核对。");
      return;
    }
    return config;
  };
  const paint = () => {
    const busy = !!active;
    const currentSchema =
      schema ??
      libraryFields.map((key) => ({ key, name: key, type: "text" as const }));
    discover.disabled = busy;
    choices.disabled = busy || choices.options.length < 2;
    loadSchema.disabled = busy || !collection.value.trim();

    const values = getMapping();
    for (const [key, select] of selects) {
      select.disabled = busy || schemaId !== collection.value.trim();
      const property = currentSchema.find(
        (property) => property.key === values[key],
      );
      select.setAttribute(
        "aria-invalid",
        String(
          values[key]
            ? Boolean(
                schema &&
                (!property || !isCraftLibraryFieldType(key, property.type)),
              )
            : requiredFields.has(key),
        ),
      );
    }
  };
  const renderMapping = () => {
    mapping.hidden = !schema;
    clearMappingListeners();
    mapping.replaceChildren();
    selects.clear();
    const values = getMapping();
    const currentSchema =
      schema ??
      libraryFields.map((key) => ({ key, name: key, type: "text" as const }));
    for (const key of libraryFields) {
      const row = doc.createElementNS(HTML_NS, "label");
      row.className = "zws-library-mapping-row";
      const name = doc.createElementNS(HTML_NS, "span");
      name.className = "zws-library-mapping-name";
      name.textContent = craftIndexFieldLabel(key);
      const select = doc.createElementNS(
        HTML_NS,
        "select",
      ) as HTMLSelectElement;
      select.setAttribute("aria-label", name.textContent);
      select.required = requiredFields.has(key);
      const option = (value: string, text: string, disabled = false) => {
        const el = doc.createElementNS(HTML_NS, "option") as HTMLOptionElement;
        el.value = value;
        el.textContent = text;
        el.disabled = disabled;
        select.append(el);
      };
      option("", "不映射");
      for (const property of currentSchema) {
        const compatible = isCraftLibraryFieldType(key, property.type);
        option(
          property.key,
          `${property.name} (${property.type})`,
          !compatible,
        );
      }
      if (values[key] && !currentSchema.some((p) => p.key === values[key]))
        option(
          values[key],
          `${values[key]} — ${schema ? "字段不存在" : "尚未读取验证"}`,
          true,
        );
      select.value = values[key] || "";
      const updateMapping = () => {
        const next = getMapping();
        if (select.value) next[key] = select.value;
        else delete next[key];
        fields.value = JSON.stringify(next);
        fields.dispatchEvent(
          new doc.defaultView!.Event("input", { bubbles: true }),
        );
        paint();
      };
      select.addEventListener("change", updateMapping);
      mappingListeners.push(() =>
        select.removeEventListener("change", updateMapping),
      );
      selects.set(key, select);
      row.append(name, select);
      mapping.append(row);
    }
    paint();
  };
  const invalidate = () => {
    generation++;
    active?.abort();
    active = undefined;
  };
  const read = async (kind: "list" | "schema") => {
    if (active || disposed) return;
    const config = savedConfig();
    if (!config) return;
    const id = collection.value.trim();
    if (kind === "schema" && !id) return;
    const op = createAbortController();
    active = op;
    const revision = ++generation;
    const current = () =>
      !disposed &&
      revision === generation &&
      !op.signal.aborted &&
      config.link === getCraftConfig().link &&
      config.token === getCraftConfig().token;
    paint();
    say(kind === "list" ? "正在只读发现 Collection…" : "正在只读获取字段结构…");
    try {
      const client = getCraftClient(config.link, config.token, op.signal);
      const raw =
        kind === "list"
          ? await client.listCollections()
          : await client.getCollectionSchema(id);
      if (!current()) return;
      if (kind === "list") {
        const collections = parseCollections(raw);
        choices.replaceChildren();
        const placeholder = doc.createElementNS(
          HTML_NS,
          "option",
        ) as HTMLOptionElement;
        placeholder.value = "";
        placeholder.textContent = getString("pref-index-pick-existing");
        choices.append(placeholder);
        const nameCounts = new Map<string, number>();
        for (const { name } of collections)
          nameCounts.set(name, (nameCounts.get(name) ?? 0) + 1);
        for (const item of collections) {
          const option = doc.createElementNS(
            HTML_NS,
            "option",
          ) as HTMLOptionElement;
          option.value = item.id;
          option.textContent =
            nameCounts.get(item.name) === 1
              ? item.name
              : `${item.name} · ${item.id.slice(-8)}`;
          choices.append(option);
        }
        const existingChoice = collections.find((item) => item.id === id);
        if (existingChoice) choices.value = existingChoice.id;
        say(
          collections.length
            ? getString("pref-index-list-ready", {
                args: { count: collections.length },
              })
            : getString("pref-index-list-empty"),
        );
      } else {
        const hadSchema = schemaId === id;
        schema = parseLibrarySchema(raw);
        schemaId = id;
        const previous = getMapping();
        const savedId = String(
          getPref("craftLibraryCollectionId") || "",
        ).trim();
        const next = suggestCraftLibraryFields(
          schema,
          savedId === id || hadSchema ? previous : {},
        );
        if (JSON.stringify(previous) !== JSON.stringify(next)) {
          fields.value = JSON.stringify(next);
          fields.dispatchEvent(
            new doc.defaultView!.Event("input", { bubbles: true }),
          );
        } else {
          renderMapping();
        }
        say(
          getString("pref-index-match-result", {
            args: { count: Object.keys(next).length },
          }),
        );
      }
    } catch {
      if (current())
        say(
          "只读发现或字段结构读取失败（权限、范围、连接或格式不兼容）；未清除已存配置。",
        );
    } finally {
      if (active === op) active = undefined;
      if (!disposed) paint();
    }
  };
  listen(discover, "click", () => {
    void read("list");
  });
  listen(loadSchema, "click", () => {
    void read("schema");
  });
  listen(choices, "change", () => {
    if (!choices.value || choices.value === collection.value.trim()) return;
    collection.value = choices.value;
    collection.dispatchEvent(
      new doc.defaultView!.Event("input", { bubbles: true }),
    );
  });
  const targetChanged = () => {
    invalidate();
    schema = undefined;
    schemaId = "";
    renderMapping();
    say("目标或连接已变化，请点击只读读取重新验证；映射未清除。");
  };
  for (const type of ["input", "change"])
    listen(collection, type, targetChanged);
  listen(collection, "zws-pref-painted", () => {
    if (schemaId !== collection.value.trim()) targetChanged();
  });
  for (const el of connectionInputs)
    if (el)
      for (const type of ["input", "change", "syncfrompreference"])
        listen(el, type, targetChanged);
  for (const type of ["input", "change", "zws-pref-painted"])
    listen(fields, type, renderMapping);
  const panel = doc.getElementById("zws-settings-panel-index");
  if (panel)
    listen(panel, "zws-settings-activated", () => {
      if (collection.value.trim()) (root as HTMLDetailsElement).open = true;
    });
  renderMapping();
  return () => {
    disposed = true;
    generation++;
    active?.abort();
    active = undefined;
    for (const cleanup of listeners) cleanup();
    clearMappingListeners();
    mapping.replaceChildren();
    selects.clear();
  };
}
