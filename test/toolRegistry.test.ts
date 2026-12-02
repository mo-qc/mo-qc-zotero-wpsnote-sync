import { expect } from "chai";
import { extractToolNames, missingToolNames } from "../src/utils/toolRegistry";

describe("toolRegistry", function () {
  describe("extractToolNames", function () {
    it("兼容数组形状与 name/toolName 两种字段", function () {
      const names = extractToolNames([
        { name: "a", executionClass: "read" },
        { toolName: "b" },
        "c",
      ]);
      expect(names).to.deep.equal(["a", "b", "c"]);
    });

    it("兼容 { tools: [...] } 包装", function () {
      expect(extractToolNames({ tools: [{ name: "x" }] })).to.deep.equal(["x"]);
    });

    it("去重并忽略空名", function () {
      const names = extractToolNames([
        { name: "a" },
        { name: "a" },
        { name: "" },
        null,
        undefined,
        42,
      ]);
      expect(names).to.deep.equal(["a"]);
    });

    it("异常输入返回空数组", function () {
      expect(extractToolNames(undefined)).to.deep.equal([]);
      expect(extractToolNames("nope")).to.deep.equal([]);
      expect(extractToolNames({ tools: "nope" })).to.deep.equal([]);
    });
  });

  describe("missingToolNames", function () {
    it("保持 expected 顺序，只返回缺失项", function () {
      const listed = [{ name: "wps_sync_status" }, { name: "other" }];
      expect(
        missingToolNames(listed, [
          "wps_sync_status",
          "wps_sync_item",
          "paper_material_search",
        ]),
      ).to.deep.equal(["wps_sync_item", "paper_material_search"]);
    });

    it("全部存在时返回空数组", function () {
      expect(
        missingToolNames([{ name: "a" }, { name: "b" }], ["b", "a"]),
      ).to.deep.equal([]);
    });

    it("listTools 不可读时视为全部缺失", function () {
      expect(missingToolNames(null, ["a", "b"])).to.deep.equal(["a", "b"]);
    });
  });
});
