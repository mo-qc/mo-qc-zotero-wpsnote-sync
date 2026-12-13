import { expect } from "chai";
import { PkoStore } from "../../src/modules/pko/store";
import { assemblePaper } from "../../src/modules/pko/ingest";
import { resolveSections } from "../../src/modules/pko/structure";

/**
 * Task 4.1 验收「旧缓存读取兼容」+ durable PKO 初始化边界：
 * 首次初始化可写入；旧格式可读；字段缺省补齐；未来版本明确拒绝；
 * 损坏主文件走备份恢复。
 */

const item = {
  libraryID: 1,
  id: 2,
  key: "TESTITEM",
  getField: () => "Test",
} as unknown as Zotero.Item;

async function paper(markdown: string) {
  return assemblePaper(item, {
    ...resolveSections(markdown, undefined),
    source: { kind: "abstract", attachmentId: 0 },
    sourceFingerprint: "fp",
    markdown,
    totalPages: undefined,
    parseQueued: false,
  });
}

function memoryStore() {
  const disk = new Map<string, string>();
  return {
    disk,
    store: new PkoStore({
      read: async (name) => disk.get(name),
      writeAtomic: async (name, text) => {
        disk.set(name, text);
      },
    }),
  };
}

describe("pko/durable · 初始化与旧缓存兼容", function () {
  it("首次保存即建立 durable 记录（不假设已存在）", async function () {
    const { disk, store } = memoryStore();
    const pko = await paper("# Methods\nOriginal");
    await store.save(pko);
    expect(disk.has("1-TESTITEM.json")).to.equal(true);
    const loaded = await store.load(pko.pkoId);
    expect(loaded?.pkoId).to.equal(pko.pkoId);
    expect(loaded?.revision).to.be.a("number");
  });

  it("更新前 PKO 不存在时给出明确错误而不是静默写入", async function () {
    const { store } = memoryStore();
    let error: Error | undefined;
    try {
      await store.update("1:TESTITEM", (draft) => {
        draft.findings = {};
      });
    } catch (e) {
      error = e as Error;
    }
    expect(error?.message).to.match(/unavailable/i);
  });

  it("旧格式（无 envelope 的裸 JSON）仍可读取", async function () {
    const { disk, store } = memoryStore();
    const pko = await paper("# Methods\nOriginal");
    // 模拟早期版本直接写 JSON 的记录
    disk.set("1-TESTITEM.json", JSON.stringify({ ...pko, revision: 3 }));
    const loaded = await store.load(pko.pkoId);
    expect(loaded?.revision).to.equal(3);
    expect(loaded?.pkoId).to.equal(pko.pkoId);
  });

  it("缺可选字段的旧记录补默认值而不是整体丢弃", async function () {
    const { disk, store } = memoryStore();
    const pko = await paper("# Methods\nOriginal");
    const legacy = JSON.parse(JSON.stringify(pko)) as Record<string, unknown>;
    // 早期记录可能没有这些可选字段
    delete legacy.views;
    delete legacy.candidates;
    delete legacy.versions;
    delete legacy.reauthoringOverrides;
    delete legacy.userZoneBlockIds;
    disk.set("1-TESTITEM.json", JSON.stringify(legacy));
    const loaded = await store.load(pko.pkoId);
    expect(loaded?.views).to.deep.equal({});
    expect(loaded?.candidates).to.deep.equal([]);
    expect(loaded?.versions).to.deep.equal([]);
    expect(loaded?.reauthoringOverrides).to.deep.equal([]);
    expect(loaded?.userZoneBlockIds).to.deep.equal([]);
  });

  it("未来 schema 版本明确拒绝，不静默错读", async function () {
    const { disk, store } = memoryStore();
    disk.set(
      "1-TESTITEM.json",
      JSON.stringify({
        version: 2,
        payload: "{}",
        digest: "whatever",
      }),
    );
    let error: Error | undefined;
    try {
      await store.load("1:TESTITEM");
    } catch (e) {
      error = e as Error;
    }
    expect(error?.message).to.match(/unsupported|version/i);
  });

  it("主文件损坏时走备份恢复并隔离坏文件", async function () {
    const { disk, store } = memoryStore();
    const pko = await paper("# Methods\nOriginal");
    await store.save(pko);
    await store.save(await paper("# Methods\nSecond"));
    const good = disk.get("1-TESTITEM.json")!;
    // 模拟写坏的主文件
    disk.set("1-TESTITEM.json", "broken JSON");
    disk.set("1-TESTITEM.json.backup", good);
    const recovered = await store.load(pko.pkoId);
    expect(recovered?.pkoId).to.equal(pko.pkoId);
    // 坏文件被隔离，不会反复阻塞读取
    expect(disk.has("1-TESTITEM.json.corrupt")).to.equal(true);
  });

  it("初始化后再更新不覆盖 durable 决策（候选/版本保留）", async function () {
    const { store } = memoryStore();
    const pko = await paper("# Methods\nOriginal");
    await store.save(pko);
    // 通过 update 写入候选决策
    await store.update(pko.pkoId, (draft) => {
      draft.candidates.push({
        id: "rc-1",
        pkoId: draft.pkoId,
        surface: "craft",
        beforeHash: "h1",
        afterText: "edited",
        afterHash: "h2",
        decision: "adopt",
      });
    });
    // 模拟 preparePaperKnowledge 的重新保存（incoming 快照不含候选）
    const refresh = await paper("# Methods\nOriginal v2");
    await store.save(refresh);
    const after = await store.readOnly(pko.pkoId);
    expect(after?.candidates).to.have.length(1);
    expect(after?.candidates[0].decision).to.equal("adopt");
  });
});
