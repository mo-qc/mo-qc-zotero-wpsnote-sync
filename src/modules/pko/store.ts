import type { PaperKnowledgeObject } from "../../types/pko";
import { hashPkoText } from "./ingest";

export interface PkoStorage {
  read(name: string): Promise<string | undefined>;
  writeAtomic(name: string, text: string): Promise<void>;
}

function fileName(id: string) {
  if (!/^\d+:[A-Z0-9]+$/i.test(id)) throw new Error("Invalid PKO ID");
  return `${id.replace(":", "-")}.json`;
}

async function decode(raw: string | undefined, id: string) {
  if (raw === undefined) return undefined;
  try {
    const envelope = JSON.parse(raw);
    if (Number.isInteger(envelope.version) && envelope.version > 1) {
      return "incompatible" as const;
    }
    if (
      envelope.version !== 1 ||
      typeof envelope.payload !== "string" ||
      (await hashPkoText(envelope.payload)) !== envelope.digest
    )
      return undefined;
    const value = JSON.parse(envelope.payload) as PaperKnowledgeObject;
    if (
      value?.pkoId !== id ||
      !Array.isArray(value.sections) ||
      !Array.isArray(value.blockOrder) ||
      !value.blocks ||
      !value.source
    )
      return undefined;
    return value;
  } catch (error) {
    if (error instanceof SyntaxError || error instanceof TypeError)
      return undefined;
    throw error;
  }
}

export class PkoStore {
  private pending: Promise<unknown> = Promise.resolve();

  constructor(private readonly storage: PkoStorage) {}

  private enqueue<T>(operation: () => Promise<T>) {
    const result = this.pending.then(operation);
    this.pending = result.catch(() => undefined);
    return result;
  }

  load(id: string) {
    return this.enqueue(async () => {
      const name = fileName(id);
      const raw = await this.storage.read(name);
      const current = await decode(raw, id);
      if (current === "incompatible")
        throw new Error("Unsupported PKO storage version");
      if (current) return current;
      const backup = await this.storage.read(`${name}.backup`);
      const recovered = await decode(backup, id);
      if (recovered === "incompatible")
        throw new Error("Unsupported PKO backup version");
      if (recovered && backup !== undefined) {
        if (raw !== undefined)
          await this.storage.writeAtomic(`${name}.corrupt`, raw);
        await this.storage.writeAtomic(name, backup);
        return recovered;
      }
      if (raw !== undefined || backup !== undefined)
        throw new Error("PKO data and backup could not be recovered");
      return undefined;
    });
  }

  save(value: PaperKnowledgeObject) {
    const id = value.pkoId;
    const name = fileName(id);
    const payload = JSON.stringify(value);
    return this.enqueue(async () => {
      const previous = await this.storage.read(name);
      const before = await decode(previous, id);
      if (before === "incompatible")
        throw new Error("Unsupported PKO storage version");
      if (previous !== undefined && !before)
        throw new Error("Recover existing PKO before saving");
      if (before && previous !== undefined)
        await this.storage.writeAtomic(`${name}.backup`, previous);
      await this.storage.writeAtomic(
        name,
        JSON.stringify({
          version: 1,
          payload,
          digest: await hashPkoText(payload),
        }),
      );
    });
  }

  async flush() {
    await this.pending;
  }
}

function directory(): string {
  return PathUtils.join(Zotero.DataDirectory.dir, "zotero-wpsnote-pko");
}

export const pkoStore = new PkoStore({
  async read(name) {
    const path = PathUtils.join(directory(), name);
    try {
      return await IOUtils.readUTF8(path);
    } catch (error) {
      if (
        typeof error === "object" &&
        error !== null &&
        "name" in error &&
        error.name === "NotFoundError"
      )
        return undefined;
      throw error;
    }
  },
  async writeAtomic(name, text) {
    await IOUtils.makeDirectory(directory(), { ignoreExisting: true });
    const path = PathUtils.join(directory(), name);
    await IOUtils.writeUTF8(path, text, { tmpPath: `${path}.tmp` });
  },
});
