import { expect } from "chai";
import {
  classifyChanges,
  mergeCandidates,
  type ReadBlock,
  type VerifiedReadBaseline,
} from "../../src/modules/pko/reflect";
import type {
  PaperKnowledgeObject,
  ReauthoringCandidate,
} from "../../src/types/pko";
import type { ReauthoringEnvelope } from "../../src/types/layout";

/**
 * Task 4.1 验收：无变更零候选、锚点后零候选、候选去重、旧缓存兼容、
 * 几何变更拒绝、userZone 保护、来源不推断。
 */

const SURFACE = "craft" as const;

function envelope(
  overrides: Partial<ReauthoringEnvelope> = {},
): ReauthoringEnvelope {
  return {
    envelopeId: "env:test",
    pkoId: "1:TESTITEM",
    composeDigest: "compose-digest",
    surfaces: ["craft", "wps"],
    zones: { syncStart: 0, anchor: 3, userStart: 4 },
    blockMap: { "key-a": "blk-a", "key-b": "blk-b", "key-c": "blk-c" },
    writerTag: "zws-craft-sync",
    writtenAt: 1,
    layoutProfileId: "profile",
    ...overrides,
  };
}

function baseline(
  overrides: Partial<VerifiedReadBaseline> = {},
): VerifiedReadBaseline {
  return {
    envelope: envelope(),
    anchorId: "blk-anchor",
    blocks: {
      "blk-a": { text: "A original", pkoBlockId: "pko-a", sectionId: "sec-1" },
      "blk-b": { text: "B original", pkoBlockId: "pko-b", sectionId: "sec-1" },
      "blk-c": { text: "C original", pkoBlockId: "pko-c", sectionId: "sec-2" },
    },
    ...overrides,
  };
}

function pko(
  overrides: Partial<PaperKnowledgeObject> = {},
): PaperKnowledgeObject {
  return {
    pkoId: "1:TESTITEM",
    itemId: 2,
    userZoneBlockIds: [],
    findings: {},
    candidates: [],
    versions: [],
    views: {},
    reauthoringOverrides: [],
    ...overrides,
  } as PaperKnowledgeObject;
}

/** 未变更的回读：受管区三块 + 锚点 + 用户区一块 */
function unchangedRead(): ReadBlock[] {
  return [
    { id: "blk-a", markdown: "A original" },
    { id: "blk-b", markdown: "B original" },
    { id: "blk-c", markdown: "C original" },
    { id: "blk-anchor", markdown: "[SYNC-END]" },
    { id: "blk-user", markdown: "手写区内容" },
  ];
}

describe("reauthor/classify · 回读变更分类", function () {
  it("无变更产生零候选（无变更零写请求）", async function () {
    const out = await classifyChanges(
      pko(),
      SURFACE,
      unchangedRead(),
      baseline(),
    );
    expect(out).to.have.length(0);
  });

  it("锚点之后的块不产生候选（手写区零候选）", async function () {
    const read = unchangedRead();
    // 用户区内容被改了——仍然不得产生候选
    read[4] = { id: "blk-user", markdown: "手写区被改得面目全非" };
    const out = await classifyChanges(pko(), SURFACE, read, baseline());
    expect(out).to.have.length(0);
  });

  it("只对受管区内真实改动产生候选，字段完整", async function () {
    const read = unchangedRead();
    read[1] = {
      id: "blk-b",
      markdown: "B edited",
      lastModifiedBy: "someone",
      lastModifiedAt: 99,
    };
    const out = await classifyChanges(pko(), SURFACE, read, baseline());
    expect(out).to.have.length(1);
    const candidate = out[0];
    expect(candidate.pkoId).to.equal("1:TESTITEM");
    expect(candidate.surface).to.equal("craft");
    expect(candidate.blockId).to.equal("pko-b");
    expect(candidate.sectionId).to.equal("sec-1");
    expect(candidate.beforeText).to.equal("B original");
    expect(candidate.afterText).to.equal("B edited");
    expect(candidate.modifiedBy).to.equal("someone");
    expect(candidate.modifiedAt).to.equal(99);
    expect(candidate.decision).to.equal("pending");
    // 来源不推断：即使 modifiedBy 存在也只给 unknown
    expect(candidate.guessedOrigin).to.equal("unknown");
    expect(candidate.envelopeId).to.equal("env:test");
    expect(candidate.remoteBlockId).to.equal("blk-b");
  });

  it("同一处改动二次回读候选去重（id 由内容 hash 决定）", async function () {
    const read = unchangedRead();
    read[0] = { id: "blk-a", markdown: "A edited" };
    const first = await classifyChanges(pko(), SURFACE, read, baseline());
    const second = await classifyChanges(pko(), SURFACE, read, baseline());
    expect(first).to.have.length(1);
    expect(second).to.have.length(1);
    expect(second[0].id).to.equal(first[0].id);
    expect(mergeCandidates(first, second)).to.have.length(1);
  });

  it("mergeCandidates 保留已处理决策，不被新快照覆盖", async function () {
    const read = unchangedRead();
    read[0] = { id: "blk-a", markdown: "A edited" };
    const [first] = await classifyChanges(pko(), SURFACE, read, baseline());
    const decided: ReauthoringCandidate = { ...first, decision: "adopt" };
    const merged = mergeCandidates([decided], [first]);
    expect(merged).to.have.length(1);
    expect(merged[0].decision).to.equal("adopt");
  });

  it("受管块被插入/删除/移动时拒绝分类，不猜映射", async function () {
    const read = unchangedRead();
    read.splice(1, 1); // 删掉 blk-b
    let error: Error | undefined;
    try {
      await classifyChanges(pko(), SURFACE, read, baseline());
    } catch (e) {
      error = e as Error;
    }
    expect(error?.message).to.match(/inserted, deleted or moved/);
  });

  it("相同块 ID 交换顺序时拒绝分类", async function () {
    const read = unchangedRead();
    [read[0], read[1]] = [read[1], read[0]];
    let error: unknown;
    try {
      await classifyChanges(pko(), SURFACE, read, baseline());
    } catch (caught) {
      error = caught;
    }
    expect(error).to.be.instanceOf(Error);
    expect((error as Error).message).to.include("inserted, deleted or moved");
  });

  it("锚点缺失或重复时拒绝分类", async function () {
    const read = unchangedRead();
    read[3] = { id: "blk-other", markdown: "not the anchor" };
    let error: Error | undefined;
    try {
      await classifyChanges(pko(), SURFACE, read, baseline());
    } catch (e) {
      error = e as Error;
    }
    expect(error?.message).to.match(/anchor is missing or ambiguous/);
  });

  it("userZone 保护块即使内容变化也不产生候选", async function () {
    const read = unchangedRead();
    read[0] = { id: "blk-a", markdown: "A edited in protected zone" };
    const out = await classifyChanges(
      pko({ userZoneBlockIds: ["pko-a"] }),
      SURFACE,
      read,
      baseline(),
    );
    expect(out).to.have.length(0);
  });

  it("旧缓存兼容：baseline 缺块记录时明确失败而不是静默跳过", async function () {
    const thin = baseline();
    delete (thin.blocks as Record<string, unknown>)["blk-c"];
    let error: Error | undefined;
    try {
      await classifyChanges(pko(), SURFACE, unchangedRead(), thin);
    } catch (e) {
      error = e as Error;
    }
    expect(error?.message).to.match(/baseline/i);
  });

  it("envelope 与 PKO 不匹配时拒绝", async function () {
    const wrong = baseline({
      envelope: envelope({ pkoId: "1:OTHER" }),
    });
    let error: Error | undefined;
    try {
      await classifyChanges(pko(), SURFACE, unchangedRead(), wrong);
    } catch (e) {
      error = e as Error;
    }
    expect(error?.message).to.match(/mismatch/i);
  });

  it("块身份重复时拒绝（无法证明块映射）", async function () {
    const read = unchangedRead();
    read[1] = { id: "blk-a", markdown: "duplicate id" };
    let error: Error | undefined;
    try {
      await classifyChanges(pko(), SURFACE, read, baseline());
    } catch (e) {
      error = e as Error;
    }
    expect(error?.message).to.match(/Ambiguous/);
  });
});
