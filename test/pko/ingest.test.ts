import { expect } from "chai";
import { readPaperBody } from "../../src/modules/analysis/paperBody";
import {
  assemblePaper,
  fingerprintAbstractSource,
  hashPkoText,
} from "../../src/modules/pko/ingest";
import { resolveSections } from "../../src/modules/pko/structure";

describe("PKO ingestion", function () {
  it("accepts a short nonempty abstract without changing the legacy threshold", async function () {
    const item = {
      getAttachments: () => [],
      getField: () => "研究发现样本之间存在显著差异。",
    } as unknown as Zotero.Item;
    const body = await readPaperBody(item, {
      includeManifest: true,
      convert: false,
    });
    expect(body.kind).to.equal("abstract");
    expect(body.text).to.equal("研究发现样本之间存在显著差异。");
    const legacy = await readPaperBody(item).catch((error) => error);
    expect(legacy.code).to.equal("empty-text");
  });

  it("invalidates only the edited block and findings from its section", async function () {
    const item = {
      id: 1,
      libraryID: 1,
      key: "DELTA",
      getField: () => "Delta",
    } as unknown as Zotero.Item;
    function input(markdown: string, attachmentId: number) {
      return {
        ...resolveSections(markdown, undefined),
        markdown,
        source: { kind: "pdf-worker" as const, attachmentId },
        sourceFingerprint: String(attachmentId),
        totalPages: 1,
        parseQueued: false,
      };
    }
    const before = await assemblePaper(
      item,
      input("# 方法\n旧结果\n# 讨论\n稳定结论", 7),
    );
    before.coveredSectionIds = before.sections.map(
      (section) => section.sectionId,
    );
    for (const sectionId of before.coveredSectionIds) {
      before.findings[sectionId] = {
        id: sectionId,
        sectionId,
        claim: "已研读",
        quoteIds: [],
        citeState: "unverified",
        webAnchorIds: [],
        sourceHash: sectionId,
        createdAt: 1,
        stale: false,
      };
    }
    before.findings.paper = {
      ...before.findings.syn0,
      id: "paper",
      sectionId: "",
      sourceHash: before.sourceFingerprint,
    };
    const unchanged = await assemblePaper(
      item,
      input("# 方法\n旧结果\n# 讨论\n稳定结论", 7),
      before,
    );
    expect(unchanged.findings.paper.stale).to.be.false;
    const after = await assemblePaper(
      item,
      input("# 方法\n更新结果\n# 讨论\n稳定结论", 8),
      before,
    );
    expect(
      after.blockOrder
        .map((id) => after.blocks[id])
        .filter((block) => block.stale)
        .map((block) => block.text),
    ).to.be.empty;
    expect(after.findings.paper.stale).to.be.true;
    expect(after.findings.syn0.stale).to.be.true;
    expect(after.findings.syn1.stale).to.be.true;
    expect(after.coveredSectionIds).to.be.empty;

    const changedSourceSameBody = await assemblePaper(
      item,
      input("# 方法\n旧结果\n# 讨论\n稳定结论", 9),
      before,
    );
    expect(
      changedSourceSameBody.blockOrder.every(
        (id) => !changedSourceSameBody.blocks[id].stale,
      ),
    ).to.be.true;
    expect(
      Object.values(changedSourceSameBody.findings).every(
        (finding) => finding.stale,
      ),
    ).to.be.true;
    expect(changedSourceSameBody.coveredSectionIds).to.be.empty;
  });

  it("keeps newly ingested text available after repeated refreshes", async function () {
    const item = {
      id: 1,
      libraryID: 1,
      key: "INSERT",
      getField: () => "Insert",
    } as unknown as Zotero.Item;
    function input(markdown: string, attachmentId: number) {
      return {
        ...resolveSections(markdown, undefined),
        markdown,
        source: { kind: "pdf-worker" as const, attachmentId },
        sourceFingerprint: String(attachmentId),
        totalPages: 1,
        parseQueued: false,
        cacheFingerprint: undefined,
      };
    }
    const before = await assemblePaper(
      item,
      input("# 方法\n甲\n\n乙\n\n丙", 7),
    );
    before.coveredSectionIds = ["syn0"];
    const revised = input("# 方法\n新段\n\n甲\n\n丙", 8);
    const after = await assemblePaper(item, revised, before);
    const repeated = await assemblePaper(item, revised, after);
    for (const result of [after, repeated]) {
      expect(
        result.blockOrder
          .filter((id) => !result.blocks[id].stale)
          .map((id) => result.blocks[id].text),
      ).to.include("新段");
      expect(result.coveredSectionIds).to.be.empty;
    }
  });

  it("fingerprints an abstract without entering the body fallback chain", async function () {
    let attachmentReads = 0;
    const item = {
      getAttachments: () => {
        attachmentReads++;
        return [];
      },
      getField: (field: string) =>
        field === "abstractNote" ? "摘要正文" : "Abstract",
    } as unknown as Zotero.Item;
    const fingerprint = await fingerprintAbstractSource(item);
    expect(fingerprint).to.equal(await hashPkoText("0:0:摘要正文"));
    expect(attachmentReads).to.equal(1);
  });
});
