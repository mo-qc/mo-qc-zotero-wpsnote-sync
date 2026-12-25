import {
  libraryFields,
  parseLibrarySchema,
  type CraftLibraryConfig,
  type LibraryField,
} from "./craftLibrary";
import { CraftError, type CraftClient } from "./craftClient";

export interface CraftIndexTemplate {
  version: 1;
  name: string;
  title: string;
  columns: Array<{ source: LibraryField; name: string }>;
}

export interface CraftIndexCreation {
  scope: string;
  pageId: string;
  template: CraftIndexTemplate;
  existingBlocks: string[];
  collectionId?: string;
}

export class CraftIndexTemplateError extends Error {
  constructor(readonly reason: "invalid" | "pending" | "rejected" | "layout") {
    super(reason);
  }
}

export function parseCraftIndexTemplate(value: unknown): CraftIndexTemplate {
  const invalid = () => {
    throw new CraftIndexTemplateError("invalid");
  };
  if (!value || typeof value !== "object") return invalid();
  const raw = value as Partial<CraftIndexTemplate>;
  const name = (value: unknown) =>
    typeof value === "string" &&
    value.trim() &&
    Array.from(value).every((char) => char.charCodeAt(0) >= 32)
      ? value.trim().normalize("NFC")
      : invalid();
  if (raw.version !== 1 || !Array.isArray(raw.columns)) return invalid();
  const title = name(raw.title);
  const names = new Set([title.toLowerCase()]);
  const sources = new Set<LibraryField>();
  const columns = raw.columns.map((column) => {
    if (
      !column ||
      !libraryFields.includes(column.source) ||
      sources.has(column.source)
    )
      return invalid();
    const label = name(column.name);
    if (names.has(label.toLowerCase())) return invalid();
    names.add(label.toLowerCase());
    sources.add(column.source);
    return { source: column.source, name: label };
  });
  if (!sources.has("identity")) return invalid();
  const result: CraftIndexTemplate = {
    version: 1,
    name: name(raw.name),
    title,
    columns,
  };
  const schema = buildCraftIndexSchema(result);
  const labels = [
    schema.contentPropDetails.name,
    ...schema.properties.map(({ name }) => name),
  ];
  if (
    new Set(labels.map((label) => label.toLowerCase())).size !== labels.length
  )
    return invalid();
  return result;
}

export function buildCraftIndexSchema(template: CraftIndexTemplate) {
  const aliases = {
    identity: "Zotero ID",
    authors: "Authors",
    year: "Year",
    publication: "Publication",
    doi: "DOI",
    sourceUrl: "Source",
    tags: "Tags",
    detailUrl: "Row Link",
    readingStatus: "Reading Status",
    dateAdded: "Date Added",
    publicationType: "Publication Type",
  } satisfies Record<LibraryField, string>;
  // Craft derives its writable keys from column names. A column with no
  // Latin letter or digit may get an empty key, which cannot be mapped.
  const apiName = (name: string, alias: string) =>
    /[a-z0-9]/i.test(name) ? name : name + " · " + alias;
  return {
    name: template.name,
    contentPropDetails: { name: apiName(template.title, "Title") },
    properties: template.columns.map(({ name, source }) => ({
      name: apiName(name, aliases[source]),
      type: "text" as const,
    })),
  };
}

function matchCraftIndexSchema(raw: unknown, template: CraftIndexTemplate) {
  const schema = parseLibrarySchema(raw);
  const details = raw as {
    name?: string;
    contentPropDetails?: { name?: string };
  };
  const expected = buildCraftIndexSchema(template);
  if (
    details.name !== expected.name ||
    details.contentPropDetails?.name !== expected.contentPropDetails.name ||
    schema.length !== expected.properties.length
  )
    throw new CraftIndexTemplateError("layout");

  const fields: CraftLibraryConfig["fields"] = {};
  const keys = new Set<string>();
  for (const [index, column] of template.columns.entries()) {
    const property = schema[index];
    if (
      property.name !== expected.properties[index].name ||
      property.type !== "text" ||
      keys.has(property.key)
    )
      throw new CraftIndexTemplateError("layout");
    fields[column.source] = property.key;
    keys.add(property.key);
  }
  return fields;
}

type TemplateClient = Pick<
  CraftClient,
  "fetchBlocks" | "createCollection" | "getCollectionSchema"
>;

async function pageBlocks(client: TemplateClient, pageId: string) {
  const parent = await client.fetchBlocks(pageId, { maxDepth: 1 });
  if (
    parent.id !== pageId ||
    parent.type !== "page" ||
    !Array.isArray(parent.content)
  )
    throw new CraftIndexTemplateError("layout");
  return parent.content;
}

export async function createCraftIndexTemplate(
  client: TemplateClient,
  draft: Omit<CraftIndexCreation, "existingBlocks" | "collectionId">,
  checkpoint: (state: CraftIndexCreation | null) => void,
  validate: () => void,
) {
  const template = parseCraftIndexTemplate(draft.template);
  const children = await pageBlocks(client, draft.pageId);
  validate();
  const pending = {
    ...draft,
    template,
    existingBlocks: children.map(({ id }) => id),
  };
  checkpoint(pending);
  let result: unknown;
  try {
    result = await client.createCollection(
      buildCraftIndexSchema(template),
      draft.pageId,
    );
  } catch (error) {
    if (
      error instanceof CraftError &&
      [400, 401, 403, 404, 422, 429].includes(error.status ?? 0)
    ) {
      checkpoint(null);
      throw new CraftIndexTemplateError("rejected");
    }
    throw new CraftIndexTemplateError("pending");
  }
  const id = (result as { collectionBlockId?: unknown } | null)
    ?.collectionBlockId;
  if (typeof id !== "string" || !id.trim())
    throw new CraftIndexTemplateError("pending");
  const created = { ...pending, collectionId: id };
  checkpoint(created);
  return verifyCraftIndexTemplate(client, created, checkpoint, validate);
}

export async function verifyCraftIndexTemplate(
  client: TemplateClient,
  pending: CraftIndexCreation,
  checkpoint: (state: CraftIndexCreation | null) => void,
  validate: () => void,
) {
  const read = async (id: string) => {
    const fields = matchCraftIndexSchema(
      await client.getCollectionSchema(id),
      pending.template,
    );
    return { id, fields };
  };
  let verified;
  if (pending.collectionId) {
    verified = await read(pending.collectionId);
  } else {
    const previous = new Set(pending.existingBlocks);
    const children = await pageBlocks(client, pending.pageId);
    const matches = [];
    for (const { id, type } of children) {
      if (type !== "collection" || previous.has(id)) continue;
      try {
        matches.push(await read(id));
      } catch (error) {
        if (
          !(error instanceof CraftIndexTemplateError) ||
          error.reason !== "layout"
        )
          throw error;
      }
    }
    if (matches.length !== 1) throw new CraftIndexTemplateError("pending");
    verified = matches[0];
    checkpoint({ ...pending, collectionId: verified.id });
  }
  validate();
  return verified;
}
