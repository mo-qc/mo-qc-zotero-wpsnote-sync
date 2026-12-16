import type { PaperKnowledgeObject } from "../../types/pko";
import { hashPkoText, sectionSourceHash } from "./ingest";

export interface PkoStorage {
  read(name: string): Promise<string | undefined>;
  writeAtomic(name: string, text: string): Promise<void>;
}

function fileName(id: string) {
  if (!/^\d+:[A-Z0-9]+$/i.test(id)) throw new Error("Invalid PKO ID");
  return `${id.replace(":", "-")}.json`;
}

/** 可选字段补齐：旧记录缺字段时补默认值，不整体丢弃。 */
function withDefaults(value: PaperKnowledgeObject): PaperKnowledgeObject {
  value.views ??= {};
  value.candidates ??= [];
  value.reauthoringOverrides ??= [];
  value.versions ??= [];
  value.userZoneBlockIds ??= [];
  value.revision ??= 0;
  return value;
}

function isEnvelope(
  parsed: unknown,
): parsed is { version: number; payload: string; digest: string } {
  return (
    !!parsed &&
    typeof parsed === "object" &&
    typeof (parsed as { payload?: unknown }).payload === "string" &&
    typeof (parsed as { digest?: unknown }).digest === "string" &&
    "version" in parsed
  );
}

async function decode(raw: string | undefined, id: string) {
  if (raw === undefined) return undefined;
  try {
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object") return undefined;

    // legacy：早期版本直接写 PKO JSON，没有 envelope 包装
    if (!isEnvelope(parsed)) {
      const legacy = parsed as PaperKnowledgeObject;
      if (legacy?.pkoId !== id) return undefined;
      return withDefaults(legacy);
    }

    if (Number.isInteger(parsed.version) && parsed.version > 1) {
      return "incompatible" as const;
    }
    if (
      parsed.version !== 1 ||
      (await hashPkoText(parsed.payload)) !== parsed.digest
    )
      return undefined;
    const value = JSON.parse(parsed.payload) as PaperKnowledgeObject;
    if (
      value?.pkoId !== id ||
      !Array.isArray(value.sections) ||
      !Array.isArray(value.blockOrder) ||
      !value.blocks ||
      !value.source
    )
      return undefined;
    return withDefaults(value);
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

  readOnly(id: string) {
    return this.enqueue(async () => {
      const current = await decode(await this.storage.read(fileName(id)), id);
      if (current === "incompatible")
        throw new Error("Unsupported PKO storage version");
      return current;
    });
  }

  /** Serialized read/modify/write with revision checking; mutation never escapes on failure. */
  update(
    id: string,
    mutate: (
      draft: PaperKnowledgeObject,
    ) => Promise<void | false> | void | false,
    expectedRevision?: number,
  ) {
    return this.enqueue(async () => {
      const name = fileName(id);
      const raw = await this.storage.read(name);
      const current = await decode(raw, id);
      if (!current || current === "incompatible")
        throw new Error("PKO unavailable");
      if (
        expectedRevision !== undefined &&
        (current.revision ?? 0) !== expectedRevision
      )
        throw new Error("PKO changed; reload before applying decisions");
      const draft: PaperKnowledgeObject = JSON.parse(JSON.stringify(current));
      if ((await mutate(draft)) === false) return current;
      if (draft.pkoId !== id) throw new Error("PKO identity cannot change");
      draft.revision = (current.revision ?? 0) + 1;
      draft.updatedAt = Date.now();
      await this.writeEnvelope(name, JSON.stringify(draft), raw, id);
      return draft;
    });
  }

  async pendingCandidateCount(id: string) {
    const current = await this.readOnly(id);
    return (
      current?.candidates?.filter(({ decision }) => decision === "pending")
        .length ?? 0
    );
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
        await this.writeEnvelope(
          name,
          JSON.stringify(recovered),
          undefined,
          id,
        );
        return recovered;
      }
      if (raw !== undefined || backup !== undefined)
        throw new Error("PKO data and backup could not be recovered");
      return undefined;
    });
  }

  appendFinding(
    id: string,
    expectedSource: string,
    finding: PaperKnowledgeObject["findings"][string],
  ) {
    const name = fileName(id);
    return this.enqueue(async () => {
      const raw = await this.storage.read(name);
      const current = await decode(raw, id);
      if (
        !current ||
        current === "incompatible" ||
        current.sourceFingerprint !== expectedSource
      )
        return false;
      if (
        current.findings[finding.id] &&
        JSON.stringify(current.findings[finding.id]) === JSON.stringify(finding)
      )
        return true;
      const sourceHash = finding.sectionId
        ? await sectionSourceHash(current, finding.sectionId)
        : current.sourceFingerprint;
      if (finding.sourceHash !== sourceHash) return false;
      current.findings[finding.id] = finding;
      current.revision = (current.revision ?? 0) + 1;
      current.updatedAt = Date.now();
      if (
        finding.sectionId &&
        !current.coveredSectionIds.includes(finding.sectionId)
      )
        current.coveredSectionIds.push(finding.sectionId);
      await this.writeEnvelope(name, JSON.stringify(current), raw, id);
      return true;
    });
  }

  private async writeEnvelope(
    name: string,
    payload: string,
    previous?: string,
    id?: string,
  ) {
    const envelope = JSON.stringify({
      version: 1,
      payload,
      digest: await hashPkoText(payload),
    });
    if (previous !== undefined) {
      const previousValue = id ? await decode(previous, id) : undefined;
      if (previousValue && previousValue !== "incompatible")
        await this.storage.writeAtomic(`${name}.backup`, previous);
    }
    await this.storage.writeAtomic(name, envelope);
  }

  initialize(value: PaperKnowledgeObject) {
    const id = value.pkoId;
    const name = fileName(id);
    const incoming: PaperKnowledgeObject = JSON.parse(JSON.stringify(value));
    return this.enqueue(async () => {
      const raw = await this.storage.read(name);
      const current = await decode(raw, id);
      if (current === "incompatible")
        throw new Error("Unsupported PKO storage version");
      if (current) return current;
      if (raw !== undefined)
        throw new Error("Recover existing PKO before initialization");
      incoming.revision = 1;
      incoming.reauthoringOverrides ??= [];
      incoming.candidates ??= [];
      incoming.versions ??= [];
      incoming.views ??= {};
      incoming.userZoneBlockIds ??= [];
      await this.writeEnvelope(name, JSON.stringify(incoming), undefined, id);
      return incoming;
    });
  }

  save(value: PaperKnowledgeObject) {
    const id = value.pkoId;
    const name = fileName(id);
    const incoming: PaperKnowledgeObject = JSON.parse(JSON.stringify(value));
    return this.enqueue(async () => {
      const previous = await this.storage.read(name);
      const before = await decode(previous, id);
      if (before === "incompatible")
        throw new Error("Unsupported PKO storage version");
      if (previous !== undefined && !before)
        throw new Error("Recover existing PKO before saving");
      incoming.reauthoringOverrides ??= [];
      incoming.candidates ??= [];
      incoming.versions ??= [];
      incoming.views ??= {};
      incoming.userZoneBlockIds ??= [];
      if (before) {
        if (
          before.sourceFingerprint !== incoming.sourceFingerprint ||
          before.itemId !== incoming.itemId ||
          before.final?.locked
        )
          throw new Error(
            "PKO source or final state changed; reload before saving",
          );
        const draft: PaperKnowledgeObject = JSON.parse(JSON.stringify(before));
        const revision = before.revision ?? 0;
        Object.assign(draft, incoming);
        draft.views = { ...incoming.views, ...before.views };
        draft.candidates = before.candidates;
        draft.versions = before.versions;
        draft.reauthoringOverrides = before.reauthoringOverrides ?? [];
        draft.final = before.final;
        draft.userZoneBlockIds = before.userZoneBlockIds;
        // findings 由 appendFinding 并发维护；save 传入的是较早快照，
        // 不得用它盖掉磁盘上已经索引的 finding（及其派生的覆盖区间）
        draft.findings = before.findings;
        draft.coveredSectionIds = before.coveredSectionIds;
        // 正文变了就标过期：finding 的 sourceHash 锚在旧 section 上，
        // 再引用它会把旧证据当成现文依据
        for (const [findingId, finding] of Object.entries(draft.findings)) {
          if (!finding.sectionId || finding.stale) continue;
          const nextHash = await sectionSourceHash(draft, finding.sectionId);
          if (nextHash && finding.sourceHash !== nextHash)
            draft.findings[findingId] = { ...finding, stale: true };
        }
        draft.revision = revision + 1;
        draft.updatedAt = Date.now();
        await this.writeEnvelope(
          name,
          JSON.stringify(draft),
          previous,
          incoming.pkoId,
        );
        return;
      }
      incoming.revision = 1;
      await this.writeEnvelope(name, JSON.stringify(incoming), previous, id);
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
