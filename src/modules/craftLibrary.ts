import { getPref } from "../utils/prefs";
import { CraftError, type CraftClient } from "./craftClient";
import { mappingKeyFor } from "./syncMapping";

export const libraryFields = [
  "identity",
  "authors",
  "year",
  "publication",
  "doi",
  "sourceUrl",
  "tags",
  "detailUrl",
  "readingStatus",
  "dateAdded",
  "publicationType",
] as const;
export type LibraryField = (typeof libraryFields)[number];

export interface CraftLibraryConfig {
  enabled: boolean;
  collectionId: string;
  fields: Partial<Record<LibraryField, string>>;
}

export interface CraftLibraryIntent {
  config: CraftLibraryConfig;
  title: string;
  values: Record<LibraryField, string>;
  tagNames?: readonly string[];
}

export interface LibraryState {
  collectionItemId?: string;
  detailDocumentId?: string;
  detailDocumentUrl?: string;
  lastIndexSync?: number;
  lastIndexError?: string;
  outcome?: "success" | "failed" | "unknown" | "not-attempted";
  pendingCreate?: boolean;
}

export interface CraftLibraryResult extends LibraryState {
  outcome: NonNullable<LibraryState["outcome"]>;
  collectionId: string;
  unchanged?: boolean;
  verifiedFields?: CraftLibraryConfig["fields"];
}

type LibraryClient = Pick<
  CraftClient,
  | "getCollectionSchema"
  | "listCollectionItems"
  | "addCollectionItems"
  | "updateCollectionItems"
>;
type LibraryProperty = {
  key: string;
  name: string;
  type: string;
  options?: string[];
};
type PropertyValue = string | number | string[];

export function isCraftLibraryFieldType(field: LibraryField, type: string) {
  return (
    type === "text" ||
    (type === "number" && field === "year") ||
    (type === "url" && field === "sourceUrl") ||
    (type === "date" && field === "dateAdded") ||
    (type === "multiSelect" && field === "tags") ||
    (type === "singleSelect" && field === "readingStatus")
  );
}

const fieldAliases: Record<LibraryField, string[]> = {
  identity: ["Zotero ID", "Zotero 标识"],
  authors: ["Authors", "Author", "作者"],
  year: ["Year", "年份", "出版年"],
  publication: ["Journal", "Publication", "期刊", "出版物"],
  doi: ["DOI"],
  sourceUrl: ["URL", "Source", "Source URL", "来源链接", "网址"],
  tags: ["Tags", "标签"],
  detailUrl: ["Row Link", "Detail Link", "详情链接", "详情页链接"],
  readingStatus: ["Reading Status", "阅读状态"],
  dateAdded: ["Date Added", "添加日期", "入库日期"],
  publicationType: ["Publication Type", "Item Type", "文献类型", "出版物类型"],
};

export function suggestCraftLibraryFields(
  schema: LibraryProperty[],
  saved: CraftLibraryConfig["fields"],
) {
  const fields = { ...saved };
  const used = new Set(Object.values(fields));
  for (const field of libraryFields) {
    if (fields[field]) continue;
    const aliases = new Set(
      fieldAliases[field].map((name) => name.toLowerCase()),
    );
    const candidates = schema.filter(
      ({ name, key, type }) =>
        !used.has(key) &&
        isCraftLibraryFieldType(field, type) &&
        (aliases.has(name.trim().toLowerCase()) || key === field),
    );
    if (candidates.length !== 1) continue;
    fields[field] = candidates[0].key;
    used.add(candidates[0].key);
  }
  return fields;
}

function libraryProperties(
  schema: LibraryProperty[],
  intent: CraftLibraryIntent,
  detailUrl?: string,
): Record<string, PropertyValue> {
  const properties: Record<string, PropertyValue> = {};
  const mapped = new Set<string>();
  for (const field of libraryFields) {
    const key = intent.config.fields[field];
    if (!key) continue;
    const property = schema.find((column) => column.key === key);
    if (
      !property ||
      mapped.has(key) ||
      !isCraftLibraryFieldType(field, property.type)
    )
      invalid(`Craft 字段映射缺失、重复或类型不兼容：${field} → ${key}`);
    mapped.add(key);
    if (field === "readingStatus") continue;
    const value = field === "detailUrl" ? detailUrl : intent.values[field];
    if (value === undefined) continue;
    switch (property.type) {
      case "number":
        if (/^\d{4}$/.test(value)) properties[key] = Number(value);
        break;
      case "date":
        if (/^\d{4}-\d{2}-\d{2}$/.test(value)) properties[key] = value;
        break;
      case "url":
        if (!value || /^https?:\/\//i.test(value)) properties[key] = value;
        break;
      case "multiSelect":
        properties[key] = [
          ...new Set(intent.tagNames ?? value.split("; ").filter(Boolean)),
        ];
        break;
      default:
        properties[key] = value;
    }
  }
  return properties;
}

function matchesProperties(
  row: LibraryRow,
  properties: Record<string, PropertyValue>,
) {
  return Object.entries(properties).every(([key, expected]) => {
    const actual = row.properties[key];
    if (Array.isArray(expected))
      return actual == null
        ? !expected.length
        : Array.isArray(actual) &&
            JSON.stringify([...actual].sort()) ===
              JSON.stringify([...expected].sort());
    return actual === expected || (expected === "" && actual == null);
  });
}

type LibraryRow = {
  id: string;
  title: string;
  properties: Record<string, unknown>;
};

function object(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function nonempty(value: unknown): value is string {
  return typeof value === "string" && value.trim().length > 0;
}

function invalid(message: string): never {
  throw new CraftError(message, 0, "INVALID_LIBRARY");
}

export function getCraftLibraryConfig(): CraftLibraryConfig {
  // The preference declarations are supplied by the integration layer.
  const read = getPref as (key: string) => unknown;
  const enabled = read("craftLibraryEnabled") === true;
  const collectionId = read("craftLibraryCollectionId");
  const raw = read("craftLibraryFields");
  let parsed: unknown;
  if (raw !== undefined && typeof raw !== "string")
    invalid("Craft 文献库字段映射必须是 JSON 字符串");
  try {
    parsed = JSON.parse(typeof raw === "string" && raw.trim() ? raw : "{}");
  } catch {
    return invalid("Craft 文献库字段映射不是有效 JSON");
  }
  if (!object(parsed)) invalid("Craft 文献库字段映射必须是对象");
  const fields: CraftLibraryConfig["fields"] = {};
  for (const [key, value] of Object.entries(parsed)) {
    if (!libraryFields.includes(key as LibraryField) || !nonempty(value))
      invalid("Craft 文献库字段映射包含无效字段");
    fields[key as LibraryField] = value;
  }
  return {
    enabled,
    collectionId: typeof collectionId === "string" ? collectionId.trim() : "",
    fields,
  };
}

export function prepareCraftLibraryIntent(
  item: Zotero.Item,
): CraftLibraryIntent | undefined {
  if (getPref("craftLibraryEnabled" as Parameters<typeof getPref>[0]) !== true)
    return undefined;
  return { config: getCraftLibraryConfig(), ...getCraftIndexValues(item) };
}

export function getCraftIndexValues(
  item: Zotero.Item,
): Omit<CraftLibraryIntent, "config"> {
  const field = (name: string): string => {
    try {
      const value = item.getField(name);
      return typeof value === "string" ? value : String(value || "");
    } catch {
      return "";
    }
  };
  const creators = item.getCreators();
  const tagNames = item.getTags().map(({ tag }) => tag);
  const typeId = item.itemTypeID;
  return {
    title: field("title"),
    tagNames,
    values: {
      identity: mappingKeyFor(item),
      authors: creators
        .map((creator) =>
          [creator.firstName, creator.lastName].filter(Boolean).join(" "),
        )
        .filter(Boolean)
        .join("; "),
      year: field("date").match(/\b\d{4}\b/)?.[0] || "",
      publication:
        [
          "publicationTitle",
          "bookTitle",
          "university",
          "proceedingsTitle",
          "publisher",
        ]
          .map(field)
          .find(Boolean) || "",
      doi: field("DOI"),
      sourceUrl: field("url"),
      tags: tagNames.join("; "),
      dateAdded: (String(item.dateAdded || field("dateAdded")).match(
        /^\d{4}-\d{2}-\d{2}/,
      ) ?? [""])[0],
      publicationType: typeId
        ? Zotero.ItemTypes?.getLocalizedString?.(typeId) ||
          Zotero.ItemTypes?.getName?.(typeId) ||
          ""
        : "",
      detailUrl: "（详情同步成功后填入）",
      readingStatus: "未读",
    },
  };
}

export function standardLibrarySchema(name: string) {
  const names: Record<LibraryField, string> = {
    identity: "Zotero 标识",
    authors: "作者",
    year: "年份",
    publication: "出版物",
    doi: "DOI",
    sourceUrl: "来源链接",
    tags: "标签",
    detailUrl: "详情链接",
    readingStatus: "阅读状态",
    dateAdded: "入库日期",
    publicationType: "文献类型",
  };
  return {
    name,
    contentPropDetails: { name: "标题" },
    properties: libraryFields.map((key) => ({
      name: names[key],
      key,
      type: "text" as const,
    })),
  };
}

export function parseLibrarySchema(raw: unknown): LibraryProperty[] {
  if (!object(raw)) invalid("Craft 文献库 schema 必须是对象");
  const hasProperties = Object.hasOwn(raw, "properties");
  const hasDetails = Object.hasOwn(raw, "propertyDetails");
  if (hasProperties === hasDetails)
    invalid("Craft 文献库 schema 字段格式缺失或有歧义");
  // Accept only explicit property arrays; never infer keys from names or indices.
  const properties = hasProperties ? raw.properties : raw.propertyDetails;
  if (!Array.isArray(properties)) invalid("Craft 文献库 schema 字段必须是数组");
  const keys = new Set<string>();
  return properties.flatMap((property) => {
    if (
      !object(property) ||
      typeof property.key !== "string" ||
      !nonempty(property.name) ||
      !nonempty(property.type)
    )
      invalid("Craft 文献库 schema 包含无效字段");
    // Craft may expose a column with no API key. It cannot be mapped or written.
    if (!property.key.trim()) return [];
    if (keys.has(property.key)) invalid("Craft 文献库 schema 包含重复字段");
    keys.add(property.key);
    const options = Array.isArray(property.options)
      ? property.options.flatMap((option) => {
          const name = object(option) ? option.name : option;
          return typeof name === "string" ? [name] : [];
        })
      : undefined;
    return [
      {
        key: property.key,
        name: property.name,
        type: property.type,
        ...(options ? { options } : {}),
      },
    ];
  });
}

function assertComplete(raw: Record<string, unknown>): void {
  for (const key of ["hasMore", "nextCursor", "pagination"]) {
    const value = raw[key];
    if (
      value !== undefined &&
      value !== null &&
      value !== false &&
      value !== ""
    )
      invalid("Craft 文献库列表可能不完整，不支持猜测分页");
  }
}

export function parseCollections(
  raw: unknown,
): Array<{ id: string; name: string }> {
  if (
    !object(raw) ||
    Object.hasOwn(raw, "items") === Object.hasOwn(raw, "collections")
  )
    invalid("Craft collections 响应格式无效");
  const items = raw.items ?? raw.collections;
  if (!Array.isArray(items)) invalid("Craft collections 响应格式无效");
  assertComplete(raw);
  const ids = new Set<string>();
  return items.map((collection) => {
    if (!object(collection) || typeof collection.name !== "string")
      invalid("Craft collection 格式无效");
    const id = collection.id ?? collection.collectionBlockId;
    if (
      !nonempty(id) ||
      (collection.id !== undefined &&
        collection.collectionBlockId !== undefined &&
        collection.id !== collection.collectionBlockId) ||
      ids.has(id)
    )
      invalid("Craft collection 标识无效或重复");
    ids.add(id);
    return { id, name: collection.name };
  });
}

function getLibraryTitleKey(schema: unknown): string {
  if (!object(schema) || schema.contentPropDetails === undefined)
    return "title";
  const details = schema.contentPropDetails;
  if (object(details) && details.key === undefined) return "title";
  if (
    !object(details) ||
    !nonempty(details.key) ||
    details.key === "id" ||
    details.key === "properties"
  )
    invalid("Craft 文献库标题字段没有可用的 API 键");
  return details.key;
}

function parseRows(raw: unknown, titleKey: string): LibraryRow[] {
  if (!object(raw) || !Array.isArray(raw.items))
    invalid("Craft 文献库 items 响应格式无效");
  assertComplete(raw);
  const ids = new Set<string>();
  return raw.items.map((row) => {
    const title = object(row) ? (row.title ?? row[titleKey]) : undefined;
    if (
      !object(row) ||
      !nonempty(row.id) ||
      typeof title !== "string" ||
      !object(row.properties) ||
      ids.has(row.id)
    )
      invalid("Craft 文献库行格式无效或标识重复");
    ids.add(row.id);
    return { id: row.id, title, properties: row.properties };
  });
}

export async function verifyCraftLibraryRow(
  client: Pick<LibraryClient, "getCollectionSchema" | "listCollectionItems">,
  intent: CraftLibraryIntent,
  expectedId: string,
  expectedUrl: string,
): Promise<CraftLibraryResult> {
  const { collectionId, fields } = intent.config;
  try {
    const rawSchema = await client.getCollectionSchema(collectionId);
    const schema = parseLibrarySchema(rawSchema);
    const titleKey = getLibraryTitleKey(rawSchema);
    const identityKey = fields.identity;
    const detailKey = fields.detailUrl;
    if (
      !nonempty(identityKey) ||
      schema.find((property) => property.key === identityKey)?.type !==
        "text" ||
      (detailKey &&
        schema.find((property) => property.key === detailKey)?.type !== "text")
    )
      invalid("Craft 文献库 identity 或 detailUrl 字段无效");
    const matches = parseRows(
      await client.listCollectionItems(collectionId),
      titleKey,
    ).filter((row) => row.properties[identityKey] === intent.values.identity);
    if (matches.length !== 1)
      throw new CraftError(
        "Craft 索引 identity 缺失或重复",
        0,
        "CRAFT_ROW_MISMATCH",
      );
    const row = matches[0];
    const expectedProperties = libraryProperties(schema, intent, expectedUrl);
    if (
      row.id !== expectedId ||
      row.title !== intent.title ||
      !matchesProperties(row, expectedProperties)
    )
      throw new CraftError(
        "Craft 索引行与已核实目标不一致",
        0,
        "CRAFT_ROW_MISMATCH",
      );
    return {
      collectionId,
      collectionItemId: row.id,
      detailDocumentId: expectedId,
      detailDocumentUrl: expectedUrl,
      outcome: "success",
      unchanged: true,
    };
  } catch (error) {
    return {
      collectionId,
      outcome: "unknown",
      lastIndexError: error instanceof Error ? error.message : String(error),
    };
  }
}

export async function upsertCraftLibrary(
  client: LibraryClient,
  intent: CraftLibraryIntent,
  detail: { id: string; url: string } | undefined,
  previous: LibraryState = {},
  beforeWrite?: () => Promise<void>,
  saveState?: (state: LibraryState) => void | Promise<void>,
  rowSpaceId?: string,
  pending?: {
    rowId: string;
    onMissing?: () => Promise<boolean>;
  },
): Promise<CraftLibraryResult> {
  const collectionId = intent.config.collectionId;
  const rowPageMode = detail === undefined && nonempty(rowSpaceId);
  const detailFor = (row: LibraryRow) =>
    rowPageMode
      ? {
          id: row.id,
          url: `craftdocs://open?spaceId=${encodeURIComponent(rowSpaceId!)}&blockId=${encodeURIComponent(row.id)}`,
        }
      : detail!;
  let state = { ...previous };
  let writeStarted = false;
  const finish = async (
    outcome: CraftLibraryResult["outcome"],
    error?: string,
    extra: Partial<CraftLibraryResult> = {},
  ): Promise<CraftLibraryResult> => {
    const result: CraftLibraryResult = {
      ...state,
      collectionId,
      outcome,
      lastIndexError: error,
      ...extra,
    };
    const {
      collectionId: _collectionId,
      unchanged: _unchanged,
      verifiedFields: _verifiedFields,
      ...saved
    } = result;
    await saveState?.(saved);
    return result;
  };
  if (
    !intent.config.enabled ||
    (!rowPageMode && (!nonempty(detail?.id) || !nonempty(detail?.url)))
  )
    return finish("not-attempted", "Craft 详情尚未成功同步或文献库已关闭");

  try {
    if (!nonempty(collectionId)) invalid("Craft 文献库目标未配置");
    if (typeof intent.title !== "string") invalid("Craft 文献库标题无效");
    for (const field of libraryFields) {
      if (typeof intent.values[field] !== "string")
        invalid("Craft 文献库字段值必须是字符串");
    }
    if (!nonempty(intent.values.identity))
      invalid("Craft 文献库 identity 为空");
    const rawSchema = await client.getCollectionSchema(collectionId);
    const schema = parseLibrarySchema(rawSchema);
    const titleKey = getLibraryTitleKey(rawSchema);
    const { fields } = intent.config;
    if (
      !nonempty(fields.identity) ||
      (!rowPageMode && !nonempty(fields.detailUrl))
    )
      invalid(
        "Craft 文献库必须映射 Zotero 标识字段；独立文档模式还需详情链接字段",
      );
    const properties = libraryProperties(
      schema,
      intent,
      rowPageMode ? undefined : detail!.url,
    );
    const tagKey = fields.tags;
    const allowNewSelectOptions =
      !!tagKey &&
      Array.isArray(properties[tagKey]) &&
      properties[tagKey].some(
        (tag) =>
          !schema.find(({ key }) => key === tagKey)?.options?.includes(tag),
      );
    const identityKey = fields.identity!;
    const find = (rows: LibraryRow[]): LibraryRow | undefined => {
      const matches = rows.filter(
        (row) => row.properties[identityKey] === intent.values.identity,
      );
      if (matches.length > 1) invalid("Craft 文献库 identity 重复，拒绝写入");
      const local = rows.find((row) => row.id === state.collectionItemId);
      if (local && local.properties[identityKey] !== intent.values.identity)
        invalid("Craft 文献库本地行标识与 identity 不一致");
      return matches[0];
    };
    const matches = (row: LibraryRow) =>
      row.title === intent.title && matchesProperties(row, properties);
    const success = (row: LibraryRow, unchanged = false) =>
      finish("success", undefined, {
        collectionItemId: row.id,
        detailDocumentId: detailFor(row).id,
        detailDocumentUrl: detailFor(row).url,
        lastIndexSync: Date.now(),
        pendingCreate: false,
        verifiedFields: Object.fromEntries(
          Object.entries(fields).filter(([, key]) => {
            const value = properties[key];
            return Array.isArray(value)
              ? value.length > 0
              : value !== undefined && value !== "";
          }),
        ),
        ...(unchanged ? { unchanged: true } : {}),
      });
    const rows = parseRows(
      await client.listCollectionItems(collectionId),
      titleKey,
    );
    const row = find(rows);
    if (pending && row?.id !== pending.rowId) {
      if (
        rows.some((entry) => entry.id === pending.rowId) ||
        !(await pending.onMissing?.())
      )
        return finish("unknown", "Craft 待核对的详情页与当前索引行不一致");
      if (state.collectionItemId === pending.rowId)
        state = { pendingCreate: state.pendingCreate };
    }
    if (!row && previous.pendingCreate)
      return finish("unknown", "Craft 上次创建尚未确认，禁止重复创建");
    if (rowPageMode && row) {
      const target = detailFor(row);
      if (fields.detailUrl) properties[fields.detailUrl] = target.url;
      state = {
        ...state,
        collectionItemId: row.id,
        detailDocumentId: target.id,
        detailDocumentUrl: target.url,
        pendingCreate: false,
        outcome: "unknown",
      };
    }
    if (row && matches(row)) return success(row, true);
    try {
      await beforeWrite?.();
    } catch {
      return finish("not-attempted", "Craft 文献库写入前检查已取消或拒绝");
    }
    if (!row) {
      state = { ...state, pendingCreate: true, outcome: "unknown" };
      await saveState?.({ ...state });
      try {
        await beforeWrite?.();
      } catch {
        state = { ...previous };
        return finish("not-attempted", "Craft 文献库写入前检查已取消或拒绝");
      }
    }
    const craftLibraryWriteError = (error: CraftError) =>
      error.code === "CRAFT_EDGE_DENIED" || error.code === "CRAFT_ACCESS_DENIED"
        ? error.message
        : `Craft 文献库写入被拒绝 (${error.status})`;
    let writeError: unknown;
    writeStarted = true;
    try {
      const selectOptions = allowNewSelectOptions
        ? ([true] as const)
        : ([] as const);
      if (row) {
        await client.updateCollectionItems(
          collectionId,
          [{ id: row.id, title: intent.title, properties }],
          titleKey,
          ...selectOptions,
        );
      } else {
        const initialProperties = { ...properties };
        const status = schema.find(({ key }) => key === fields.readingStatus);
        if (status?.type === "text")
          initialProperties[status.key] = intent.values.readingStatus;
        else if (status?.type === "singleSelect") {
          const unread = status.options?.find((option) =>
            ["to read", "unread", "未读", "待读"].includes(
              option.toLowerCase(),
            ),
          );
          if (unread) initialProperties[status.key] = unread;
        }
        await client.addCollectionItems(
          collectionId,
          [{ title: intent.title, properties: initialProperties }],
          titleKey,
          ...selectOptions,
        );
      }
    } catch (error) {
      if (error instanceof CraftError && error.code === "ABORTED") throw error;
      if (
        error instanceof CraftError &&
        error.code !== "OUTCOME_UNKNOWN" &&
        error.status &&
        [400, 401, 403, 404, 422, 429].includes(error.status)
      ) {
        if (!row) state = { ...previous, pendingCreate: false };
        return finish("failed", craftLibraryWriteError(error));
      }
      writeError = error;
    }
    // A write response alone is not evidence of ownership or a completed commit.
    const verified = find(
      parseRows(await client.listCollectionItems(collectionId), titleKey),
    );
    if (!verified || (row && verified.id !== row.id) || !matches(verified))
      return finish(
        "unknown",
        writeError
          ? "Craft 文献库写入结果未知且回读未确认"
          : "Craft 文献库回读不一致",
      );
    if (rowPageMode && !row) {
      const target = detailFor(verified);
      state = {
        ...state,
        collectionItemId: verified.id,
        detailDocumentId: target.id,
        detailDocumentUrl: target.url,
        pendingCreate: false,
        outcome: "unknown",
      };
      if (!fields.detailUrl) return success(verified);
      await saveState?.({ ...state });
      try {
        await beforeWrite?.();
      } catch {
        return finish("not-attempted", "Craft 文献库写入前检查已取消或拒绝");
      }
      properties[fields.detailUrl] = target.url;
      writeError = undefined;
      try {
        await client.updateCollectionItems(collectionId, [
          { id: verified.id, properties: { [fields.detailUrl]: target.url } },
        ]);
      } catch (error) {
        if (error instanceof CraftError && error.code === "ABORTED")
          throw error;
        if (
          error instanceof CraftError &&
          error.code !== "OUTCOME_UNKNOWN" &&
          error.status &&
          error.status >= 400 &&
          error.status < 500
        )
          return finish("failed", craftLibraryWriteError(error));
        writeError = error;
      }
      const linked = find(
        parseRows(await client.listCollectionItems(collectionId), titleKey),
      );
      if (!linked || linked.id !== verified.id || !matches(linked))
        return finish(
          "unknown",
          writeError
            ? "Craft 文献库写入结果未知且回读未确认"
            : "Craft 文献库回读不一致",
        );
      return success(linked);
    }
    return success(verified);
  } catch (error) {
    const cancelled = error instanceof CraftError && error.code === "ABORTED";
    return finish(
      writeStarted || previous.pendingCreate
        ? "unknown"
        : cancelled
          ? "not-attempted"
          : "failed",
      cancelled
        ? "Craft 文献库同步已取消"
        : error instanceof CraftError && error.code === "INVALID_LIBRARY"
          ? error.message
          : "Craft 文献库校验或读取失败，未确认同步成功",
    );
  }
}
