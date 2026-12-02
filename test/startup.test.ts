import { expect } from "chai";
import { config } from "../package.json";

// 单元测试没有 Zotero 宿主环境，这里改为校验启动契约所需的配置本身，
// 真机实例是否存在由 zotero-dev MCP 的只读探针负责验证。
describe("startup", function () {
  it("declares a stable addon instance", function () {
    expect(config.addonInstance).to.be.a("string").and.not.empty;
    expect(config.addonRef).to.be.a("string").and.not.empty;
    expect((config as any).addonID).to.be.a("string").and.not.empty;
  });

  it("declares a fully qualified prefs prefix", function () {
    expect(config.prefsPrefix).to.be.a("string").and.not.empty;
    expect(config.prefsPrefix.startsWith("extensions.zotero.")).to.equal(true);
    expect(config.prefsPrefix).to.equal(`extensions.zotero.${config.addonRef}`);
  });
});
