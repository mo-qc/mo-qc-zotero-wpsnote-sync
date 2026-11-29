import { expect } from "chai";
import {
  resolveModelConfigFromGroups,
  buildLlmDeconstructPrompt,
} from "../src/modules/llmDeconstruct";

const GROUPS = JSON.stringify([
  {
    id: "g1",
    apiBase: "https://a.example/v1",
    apiKey: "sk-aaa",
    authMode: "api_key",
    providerProtocol: "openai_chat_compat",
    models: [
      { id: "m1", model: "model-a" },
      { id: "m2", model: "model-b" },
    ],
  },
  {
    id: "g2",
    apiBase: "https://b.example/v1",
    apiKey: "",
    authMode: "api_key",
    providerProtocol: "openai_chat_compat",
    models: [{ id: "m3", model: "model-c" }],
  },
]);

describe("llmDeconstruct", function () {
  describe("resolveModelConfigFromGroups", function () {
    it("命中 lastUsed 条目并带上 provider 配置", function () {
      const cfg = resolveModelConfigFromGroups(GROUPS, "m2");
      expect(cfg).to.deep.include({
        model: "model-b",
        apiBase: "https://a.example/v1",
        apiKey: "sk-aaa",
        authMode: "api_key",
        providerProtocol: "openai_chat_compat",
      });
    });

    it("lastUsed 指向无 key 的 provider 时跳过并兜底到有 key 的组", function () {
      const cfg = resolveModelConfigFromGroups(GROUPS, "m3");
      expect(cfg?.model).to.equal("model-a");
      expect(cfg?.apiKey).to.equal("sk-aaa");
    });

    it("lastUsed 缺失时取第一个有 key 组的首个模型", function () {
      const cfg = resolveModelConfigFromGroups(GROUPS, undefined);
      expect(cfg?.model).to.equal("model-a");
    });

    it("坏 JSON / 空输入返回 null", function () {
      expect(resolveModelConfigFromGroups("not-json", "m1")).to.equal(null);
      expect(resolveModelConfigFromGroups(null, "m1")).to.equal(null);
      expect(resolveModelConfigFromGroups("[]", "m1")).to.equal(null);
      expect(
        resolveModelConfigFromGroups(
          JSON.stringify([{ models: [{ id: "m", model: "x" }] }]),
          "m",
        ),
      ).to.equal(null);
    });
  });

  describe("buildLlmDeconstructPrompt", function () {
    it("薄壳引导 load_skill，含题名、四层拆解与写回子笔记指令", function () {
      const item = {
        key: "ABCD1234",
        getField: (f: string) => (f === "title" ? "Test Paper Title" : ""),
      } as unknown as Zotero.Item;
      const prompt = buildLlmDeconstructPrompt(item);
      expect(prompt).include("Test Paper Title");
      expect(prompt).include("load_skill('paper-deconstruction')");
      expect(prompt).include("结构、逻辑、语言、细节");
      expect(prompt).include("note_write");
      expect(prompt).include("[PaperNote]");
      // skill 未注册时的内联 fallback 结构
      expect(prompt).include("若 load_skill 找不到");
      expect(prompt).include("素材记录");
    });
  });
});
