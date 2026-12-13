import { expect } from "chai";
import {
  parseCraftBlocks,
  parseWpsBlocks,
  parseZoteroBlocks,
  parseReadback,
  readbackFailureMessage,
} from "../../src/modules/pko/readbackAdapter";

/**
 * Task 4.1 验收：缺块级几何/身份时 fail-closed，不推断来源；
 * 宿主不提供 writerTag 时显式降级为 hash 比对。
 */

describe("pko/readbackAdapter · 三端回读契约", function () {
  describe("craft", function () {
    it("顶层块可证明时正常解析，携带修改元数据", function () {
      const outcome = parseCraftBlocks({
        type: "page",
        id: "doc-1",
        content: [
          {
            id: "blk-1",
            markdown: "第一块",
            metadata: {
              lastModifiedAt: "2026-12-13T00:00:00Z",
              lastModifiedBy: "someone",
            },
          },
          { id: "blk-2", markdown: "第二块" },
        ],
      });
      expect(outcome.ok).to.equal(true);
      if (!outcome.ok) return;
      expect(outcome.metadataComplete).to.equal(false);
      expect(outcome.blocks).to.have.length(2);
      expect(outcome.blocks[0].lastModifiedBy).to.equal("someone");
      expect(outcome.blocks[0].lastModifiedAt).to.be.a("number");
    });

    it("嵌套块拒绝，不递归 flatten 猜测", function () {
      const outcome = parseCraftBlocks({
        type: "page",
        id: "doc-1",
        content: [
          {
            id: "blk-1",
            markdown: "外层",
            content: [{ id: "blk-nested", markdown: "内层" }],
          },
        ],
      });
      expect(outcome.ok).to.equal(false);
      if (outcome.ok) return;
      expect(outcome.reason).to.equal("nested-blocks");
    });

    it("块身份缺失拒绝", function () {
      const outcome = parseCraftBlocks({
        type: "page",
        id: "doc-1",
        content: [{ markdown: "没有 id" }],
      });
      expect(outcome.ok).to.equal(false);
      if (outcome.ok) return;
      expect(outcome.reason).to.equal("identity-missing");
    });

    it("非法时间戳拒绝（来源不可证明）", function () {
      const outcome = parseCraftBlocks({
        type: "page",
        id: "doc-1",
        content: [
          {
            id: "blk-1",
            markdown: "x",
            metadata: { lastModifiedAt: "not-a-date" },
          },
        ],
      });
      expect(outcome.ok).to.equal(false);
      if (outcome.ok) return;
      expect(outcome.reason).to.equal("invalid-timestamp");
    });

    it("拒绝非数组正文或缺失块正文，不把缺失值当作空文本", function () {
      for (const content of [
        { id: "blk" },
        [{ id: "blk" }],
        [{ id: "blk", markdown: "x", content: {} }],
      ]) {
        expect(
          parseCraftBlocks({ type: "page", id: "doc", content }).ok,
        ).to.equal(false);
      }
    });

    it("root 身份不符或空内容拒绝", function () {
      expect(
        parseCraftBlocks({ type: "text", id: "doc-1", content: [{ id: "a" }] })
          .ok,
      ).to.equal(false);
      expect(
        parseCraftBlocks({ type: "page", id: "doc-1", content: [] }).ok,
      ).to.equal(false);
    });
  });

  describe("wps", function () {
    it("块齐时解析成功，但元数据明确降级（无 writerTag）", function () {
      const outcome = parseWpsBlocks([
        { id: "w-1", text: "第一块" },
        { id: "w-2", text: "第二块" },
      ]);
      expect(outcome.ok).to.equal(true);
      if (!outcome.ok) return;
      // WPS 宿主不提供块级修改者/时间：只能按内容 hash 比对
      expect(outcome.metadataComplete).to.equal(false);
      expect(outcome.blocks).to.have.length(2);
      expect(outcome.blocks[0].lastModifiedBy).to.equal(undefined);
    });

    it("缺块 id 时 fail-closed，不猜测映射", function () {
      const outcome = parseWpsBlocks([{ text: "没有 id" }]);
      expect(outcome.ok).to.equal(false);
      if (outcome.ok) return;
      expect(outcome.reason).to.equal("identity-missing");
    });

    it("空响应 fail-closed", function () {
      expect(parseWpsBlocks([]).ok).to.equal(false);
    });
  });

  describe("zotero", function () {
    it("块齐时解析成功，携带修改时间但无 writerTag", function () {
      const outcome = parseZoteroBlocks([
        { id: "z-1", html: "<p>正文</p>", modifiedAt: 1000 },
        { id: "z-2", html: "<p>另一块</p>" },
      ]);
      expect(outcome.ok).to.equal(true);
      if (!outcome.ok) return;
      expect(outcome.metadataComplete).to.equal(false);
      expect(outcome.blocks[0].lastModifiedAt).to.equal(1000);
    });

    it("缺块身份或正文时 fail-closed", function () {
      expect(parseZoteroBlocks([{ html: "<p>x</p>" }]).ok).to.equal(false);
      expect(parseZoteroBlocks([{ id: "z-1" }]).ok).to.equal(false);
    });
  });

  describe("parseReadback 统一调度", function () {
    it("按端路由到对应解析器", function () {
      const craft = parseReadback("craft", {
        type: "page",
        id: "doc",
        content: [{ id: "a", markdown: "x" }],
      });
      expect(craft.ok).to.equal(true);
      const wps = parseReadback("wps", [{ id: "a", text: "x" }]);
      expect(wps.ok).to.equal(true);
    });

    it("不支持的端明确失败", function () {
      const outcome = parseReadback("obsidian" as never, []);
      expect(outcome.ok).to.equal(false);
    });
  });

  it("每个失败原因都有可读说明（给用户看的不是内部码）", function () {
    for (const reason of [
      "not-configured",
      "identity-missing",
      "geometry-unverified",
      "nested-blocks",
      "invalid-timestamp",
      "empty-response",
      "host-unavailable",
    ] as const) {
      expect(readbackFailureMessage(reason).length).to.be.greaterThan(0);
    }
  });
});
