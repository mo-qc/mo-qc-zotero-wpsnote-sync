import { expect } from "chai";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { config } from "../package.json";
import { getString, initLocale } from "../src/utils/locale";
import { ZOTERO_NATIVE_CSS } from "../src/utils/nativeStyles";

const projectRoot = join(__dirname, "..");

function readSource(relativePath: string): string {
  return readFileSync(join(projectRoot, relativePath), "utf8");
}

describe("UI 原生化回归", function () {
  it("全局 locale 同时加载 addon.ftl 与 preferences.ftl", function () {
    const g = globalThis as any;
    const previousAddon = g.addon;
    const previousZtoolkit = g.ztoolkit;
    const hadLocalization = "Localization" in g;
    const previousLocalization = g.Localization;
    const resources: string[][] = [];

    class FakeLocalization {
      constructor(ids: string[]) {
        resources.push(ids);
      }
      formatMessagesSync(items: Array<{ id: string }>) {
        return items.map(({ id }) => ({
          value: id.endsWith("-pref-prompt-edit") ? "编辑" : null,
          attributes: null,
        }));
      }
    }

    try {
      delete g.Localization;
      g.addon = { data: {} };
      g.ztoolkit = {
        getGlobal: (name: string) =>
          name === "Localization" ? FakeLocalization : undefined,
      };
      initLocale();
      expect(resources).to.deep.equal([
        [`${config.addonRef}-addon.ftl`, `${config.addonRef}-preferences.ftl`],
      ]);
      expect(getString("pref-prompt-edit")).to.equal("编辑");
    } finally {
      g.addon = previousAddon;
      g.ztoolkit = previousZtoolkit;
      if (hadLocalization) g.Localization = previousLocalization;
      else delete g.Localization;
    }
  });

  it("原生样式表不引用未定义的 --zws-* 变量", function () {
    const definitions = new Set(
      Array.from(
        ZOTERO_NATIVE_CSS.matchAll(/(--zws-[\w-]+)\s*:/g),
        (match) => match[1],
      ),
    );
    const uses = new Set(
      Array.from(
        ZOTERO_NATIVE_CSS.matchAll(/var\((--zws-[\w-]+)/g),
        (match) => match[1],
      ),
    );
    expect(
      Array.from(uses).filter((name) => !definitions.has(name)),
    ).to.deep.equal([]);
    expect(ZOTERO_NATIVE_CSS).to.include("--zws-page-bg: Canvas");
  });

  it("XUL 设置页不使用 HTML dataset 或无 realm 的 Event 构造器", function () {
    const source = readSource("src/modules/preferenceScript.ts");
    expect(source).not.to.include("dataset.libraryid");
    expect(source).not.to.include("new Event(");
    expect(source).to.include('getAttribute("data-libraryid")');
    expect(source).to.include("synctopreference");
  });

  it("分析工作台使用 XUL menulist，且专用样式挂到 documentElement", function () {
    const source = readSource("src/modules/analysis/workbench.ts");
    expect(source).to.include('createXULElement("menulist")');
    expect(source).not.to.match(/makeHtml\(\s*doc,\s*"select"/);
    expect(source).to.include(
      "(win.document.documentElement || win.document).appendChild(style)",
    );
  });
});
