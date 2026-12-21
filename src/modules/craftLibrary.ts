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
}

type LibraryClient = Pick<
  CraftClient,
  | "getCollectionSchema"
  | "listCollectionItems"
  | "addCollectionItems"
  | "updateCollectionItems"
>;
type LibraryProperty = { key: string; name: string; type: string };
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
  const config = getCraftLibraryConfig();
  const field = (name: string): string => {
    try {
      const value = item.getField(name);
      return typeof value === "string" ? value : String(value || "");
    } catch {
      return "";
    }
  };
  const creators = item.getCreators();
  return {
    config,
    title: field("title"),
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
      tags: item
        .getTags()
        .map(({ tag }) => tag)
        .join("; "),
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
  return properties.map((property) => {
    if (
      !object(property) ||
      !nonempty(property.key) ||
      !nonempty(property.name) ||
      !nonempty(property.type) ||
      keys.has(property.key)
    )
      invalid("Craft 文献库 schema 包含无效或重复字段");
    keys.add(property.key);
    return { key: property.key, name: property.name, type: property.type };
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
  if (!object(raw) || !Array.isArray(raw.collections))
    invalid("Craft collections 响应格式无效");
  assertComplete(raw);
  const ids = new Set<string>();
  return raw.collections.map((collection) => {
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

function parseRows(raw: unknown): LibraryRow[] {
  if (!object(raw) || !Array.isArray(raw.items))
    invalid("Craft 文献库 items 响应格式无效");
  assertComplete(raw);
  const ids = new Set<string>();
  return raw.items.map((row) => {
    if (
      !object(row) ||
      !nonempty(row.id) ||
      typeof row.title !== "string" ||
      !object(row.properties) ||
      ids.has(row.id)
    )
      invalid("Craft 文献库行格式无效或标识重复");
    ids.add(row.id);
    return { id: row.id, title: row.title, properties: row.properties };
  });
}

export async function upsertCraftLibrary(
  client: LibraryClient,
  intent: CraftLibraryIntent,
  detail: { id: string; url: string },
  previous: LibraryState = {},
  beforeWrite?: () => Promise<void>,
  saveState?: (state: LibraryState) => void | Promise<void>,
): Promise<CraftLibraryResult> {
  const collectionId = intent.config.collectionId;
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
      ...saved
    } = result;
    await saveState?.(saved);
    return result;
  };
  if (!intent.config.enabled || !nonempty(detail?.id) || !nonempty(detail?.url))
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
    const schema = parseLibrarySchema(
      await client.getCollectionSchema(collectionId),
    );
    const { fields } = intent.config;
    if (!nonempty(fields.identity) || !nonempty(fields.detailUrl))
      invalid("Craft 文献库必须映射 identity 和 detailUrl");
    const mapped = new Set<string>();
    const properties: Record<string, string> = {};
    for (const [field, key] of Object.entries(fields)) {
      if (
        !libraryFields.includes(field as LibraryField) ||
        !nonempty(key) ||
        mapped.has(key) ||
        schema.find((property) => property.key === key)?.type !== "text"
      )
        invalid("Craft 文献库字段缺失、重复映射或不是 text 类型");
      mapped.add(key);
      if (field !== "readingStatus")
        properties[key] =
          field === "detailUrl"
            ? detail.url
            : intent.values[field as LibraryField];
    }
    const identityKey = fields.identity!;
    const find = (rows: LibraryRow[]): LibraryRow | undefined => {
      const matches = rows.filter(
        (row) => row.properties[identityKey] === intent.values.identity,
      );
      if (matches.length > 1) invalid("Craft 文献库 identity 重复，拒绝写入");
      const local = rows.find((row) => row.id === previous.collectionItemId);
      if (local && local.properties[identityKey] !== intent.values.identity)
        invalid("Craft 文献库本地行标识与 identity 不一致");
      return matches[0];
    };
    const matches = (row: LibraryRow) =>
      row.title === intent.title &&
      Object.entries(properties).every(
        ([key, value]) => row.properties[key] === value,
      );
    const success = (row: LibraryRow, unchanged = false) =>
      finish("success", undefined, {
        collectionItemId: row.id,
        detailDocumentId: detail.id,
        detailDocumentUrl: detail.url,
        lastIndexSync: Date.now(),
        pendingCreate: false,
        ...(unchanged ? { unchanged: true } : {}),
      });
    const row = find(parseRows(await client.listCollectionItems(collectionId)));
    if (!row && previous.pendingCreate)
      return finish("unknown", "Craft 上次创建尚未确认，禁止重复创建");
    if (row && matches(row)) return success(row, true);
    try {
      await beforeWrite?.();
    } catch {
      return finish("not-attempted", "Craft 文献库写入前检查已取消或拒绝");
    }
    if (!row) {
      state = { ...state, pendingCreate: true, outcome: "unknown" };
      await saveState?.({ ...state });
    }
    let writeError: unknown;
    writeStarted = true;
    try {
      if (row) {
        await client.updateCollectionItems(collectionId, [
          { id: row.id, title: intent.title, properties },
        ]);
      } else {
        const initialProperties = { ...properties };
        if (fields.readingStatus)
          initialProperties[fields.readingStatus] = intent.values.readingStatus;
        await client.addCollectionItems(collectionId, [
          { title: intent.title, properties: initialProperties },
        ]);
      }
    } catch (error) {
      if (error instanceof CraftError && error.code === "ABORTED") throw error;
      if (
        error instanceof CraftError &&
        error.code !== "OUTCOME_UNKNOWN" &&
        error.status &&
        error.status >= 400 &&
        error.status < 500
      )
        return finish("failed", `Craft 文献库写入被拒绝 (${error.status})`);
      writeError = error;
    }
    // A write response alone is not evidence of ownership or a completed commit.
    const verified = find(
      parseRows(await client.listCollectionItems(collectionId)),
    );
    if (!verified || (row && verified.id !== row.id) || !matches(verified))
      return finish(
        "unknown",
        writeError
          ? "Craft 文献库写入结果未知且回读未确认"
          : "Craft 文献库回读不一致",
      );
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
        : "Craft 文献库校验或读取失败，未确认同步成功",
    );
  }
}
