import { getCraftConfig } from "../../utils/prefs";
import { getCraftClient, CraftError } from "../craftClient";
import {
  libraryFields,
  parseCollections,
  parseLibrarySchema,
  standardLibrarySchema,
} from "../craftLibrary";
import { createAbortController } from "./shared";

const HTML_NS = "http://www.w3.org/1999/xhtml";
const uncertain =
  "结果可能已创建，请先发现查找，勿重复创建。本窗口创建入口已锁定。";
const requiredFields = new Set<string>(["identity", "detailUrl"]);
type Schema = ReturnType<typeof parseLibrarySchema>;

export function isRecoverableLibraryCreateError(error: unknown): boolean {
  return (
    error instanceof CraftError &&
    error.status !== undefined &&
    error.status >= 400 &&
    error.status < 500 &&
    error.status !== 429
  );
}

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
  const mapping = doc.getElementById("zws-library-mapping")!;
  const status = doc.getElementById("zws-library-status")!;
  const page = input("zws-library-page");
  const name = input("zws-library-name");
  const review = button("zws-library-review-create");
  const confirm = button("zws-library-confirm-create");
  const summary = doc.getElementById("zws-library-create-summary")!;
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
  let active:
    | { controller: AbortController; kind: "read" | "create" }
    | undefined;
  let locked = false;
  let schema: Schema | undefined;
  let schemaId = "";
  let confirmed:
    | { page: string; name: string; link: string; token: string }
    | undefined;
  const selects = new Map<string, HTMLSelectElement>();
  const say = (text: string) => {
    status.textContent = text;
  };
  const getMapping = (): Record<string, string> => {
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
    review.disabled =
      busy || locked || !page.value.trim() || !name.value.trim();
    confirm.disabled = busy || locked || !confirmed;
    page.disabled = active?.kind === "create";
    name.disabled = active?.kind === "create";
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
            ? Boolean(schema && (!property || property.type !== "text"))
            : requiredFields.has(key),
        ),
      );
    }
  };
  const renderMapping = () => {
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
      name.textContent = `${key}${requiredFields.has(key) ? "（必填）" : "（可选）"}`;
      const select = doc.createElementNS(
        HTML_NS,
        "select",
      ) as HTMLSelectElement;
      select.setAttribute("aria-label", key);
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
        option(
          property.key,
          `${property.name} (${property.type})${property.type === "text" ? "" : " — 不支持"}`,
          property.type !== "text",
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
  const clearConfirmation = () => {
    confirmed = undefined;
    confirm.hidden = true;
    summary.textContent = "";
  };
  const invalidate = () => {
    generation++;
    if (active?.kind === "create") {
      locked = true;
      say(uncertain);
    }
    active?.controller.abort();
    active = undefined;
    clearConfirmation();
    paint();
  };
  const read = async (kind: "list" | "schema") => {
    if (active || disposed) return;
    const config = savedConfig();
    if (!config) return;
    const id = collection.value.trim();
    if (kind === "schema" && !id) return;
    const op = { controller: createAbortController(), kind: "read" as const };
    active = op;
    const revision = ++generation;
    const current = () =>
      !disposed &&
      revision === generation &&
      !op.controller.signal.aborted &&
      config.link === getCraftConfig().link &&
      config.token === getCraftConfig().token;
    paint();
    say(kind === "list" ? "正在只读发现 Collection…" : "正在只读获取字段结构…");
    try {
      const client = getCraftClient(
        config.link,
        config.token,
        op.controller.signal,
      );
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
        placeholder.textContent = "选择已发现的 Collection";
        choices.append(placeholder);
        for (const item of collections) {
          const option = doc.createElementNS(
            HTML_NS,
            "option",
          ) as HTMLOptionElement;
          option.value = item.id;
          option.textContent = `${item.name} (${item.id})`;
          choices.append(option);
        }
        say(
          collections.length
            ? `发现 ${collections.length} 个 Collection；选择后请点击读取字段结构。`
            : "当前连接范围未发现 Collection；未更改已存配置。",
        );
      } else {
        schema = parseLibrarySchema(raw);
        schemaId = id;
        renderMapping();
        const unsupported = schema.filter((p) => p.type !== "text").length;
        say(
          `读取 ${schema.length} 个字段，${unsupported} 个非 text 字段不支持。identity / detailUrl 必须映射到文本字段；链接也以文本保存。${schema.length ? "" : "未识别到字段，请检查连接范围及 schema 兼容性。"}`,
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
    if (!choices.value) return;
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
    if (!locked) say("目标或连接已变化，请点击只读读取重新验证；映射未清除。");
  };
  for (const type of ["input", "change", "zws-pref-painted"])
    listen(collection, type, targetChanged);
  for (const el of connectionInputs)
    if (el)
      for (const type of ["input", "change", "syncfrompreference"])
        listen(el, type, targetChanged);
  for (const type of ["input", "change", "zws-pref-painted"])
    listen(fields, type, renderMapping);
  for (const el of [page, name])
    listen(el, "input", () => {
      invalidate();
    });
  listen(review, "click", () => {
    if (disposed || active || locked) return;
    clearConfirmation();
    const config = savedConfig();
    if (!config || !page.value.trim() || !name.value.trim()) {
      paint();
      return;
    }
    confirmed = {
      page: page.value.trim(),
      name: name.value.trim(),
      link: config.link,
      token: config.token,
    };
    summary.textContent = `目标文档 pageId：${confirmed.page}；名称：${confirmed.name}；全部字段（text）：${libraryFields.join("、")}。将使用已保存的 Craft 连接创建一次。`;
    confirm.hidden = false;
    paint();
  });
  listen(confirm, "click", () => {
    void (async () => {
      if (disposed || active || locked || !confirmed) return;
      const config = savedConfig();
      const target = confirmed;
      if (
        !config ||
        config.link !== target.link ||
        config.token !== target.token ||
        target.page !== page.value.trim() ||
        target.name !== name.value.trim()
      ) {
        clearConfirmation();
        say("目标或已保存连接已变化，请重新核对后确认。");
        paint();
        return;
      }
      const op = {
        controller: createAbortController(),
        kind: "create" as const,
      };
      active = op;
      locked = true;
      const revision = ++generation;
      clearConfirmation();
      paint();
      say("正在创建标准文献库，请勿重复操作…");
      try {
        const client = getCraftClient(
          config.link,
          config.token,
          op.controller.signal,
        );
        const raw = await client.createCollection(
          standardLibrarySchema(target.name),
          target.page,
        );
        if (disposed || revision !== generation || op.controller.signal.aborted)
          return;
        if (
          config.link !== getCraftConfig().link ||
          config.token !== getCraftConfig().token
        ) {
          say(uncertain);
          return;
        }
        const id =
          raw && typeof raw === "object" && "collectionBlockId" in raw
            ? raw.collectionBlockId
            : undefined;
        if (typeof id !== "string" || !id.trim()) {
          say(uncertain);
          return;
        }
        active = undefined;
        collection.value = id.trim();
        // Paint the staged binder before restoring the newly known schema below.
        collection.dispatchEvent(
          new doc.defaultView!.Event("input", { bubbles: true }),
        );
        fields.value = JSON.stringify(
          Object.fromEntries(libraryFields.map((key) => [key, key])),
        );
        fields.dispatchEvent(
          new doc.defaultView!.Event("input", { bubbles: true }),
        );
        schema = libraryFields.map((key) => ({ key, name: key, type: "text" }));
        schemaId = id.trim();
        renderMapping();
        say(
          "标准文献库已创建，ID 与字段映射仅已暂存；尚未启用，也未保存。请应用或放弃设置。此窗口不再创建第二次。",
        );
      } catch (error) {
        if (disposed || revision !== generation) return;
        if (
          !op.controller.signal.aborted &&
          isRecoverableLibraryCreateError(error)
        ) {
          locked = false;
          say(
            "创建被明确拒绝（HTTP 4xx），请检查文档、权限及字段；修改后需重新核对确认。",
          );
        } else say(uncertain);
      } finally {
        if (active === op) active = undefined;
        if (!disposed) paint();
      }
    })();
  });
  renderMapping();
  return () => {
    disposed = true;
    generation++;
    active?.controller.abort();
    active = undefined;
    for (const cleanup of listeners) cleanup();
    clearMappingListeners();
    mapping.replaceChildren();
    selects.clear();
  };
}
