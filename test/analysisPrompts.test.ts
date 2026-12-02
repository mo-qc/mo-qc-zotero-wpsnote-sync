import { expect } from "chai";
import {
  loadAnalysisPrompts,
  saveAnalysisPrompts,
  getDefaultAnalysisPrompt,
  upsertAnalysisPrompt,
  removeAnalysisPrompt,
  setDefaultAnalysisPrompt,
  fillAnalysisPrompt,
  type AnalysisPrompt,
} from "../src/modules/analysis/prompts";

const PREF_KEY = "extensions.zotero.zoterowpsnotesync.analysisPrompts";

/**
 * 复用全局 Zotero.Prefs mock：各测试文件共享同一实例，另建一套 storage
 * 会把别的用例读到的偏好顶掉（extractOptions 等就是这么被弄脏的）。
 */
function installMocks() {
  const g = globalThis as any;
  if (!g.Zotero?.Prefs) {
    const store = new Map<string, string>();
    g.Zotero = {
      Prefs: {
        get(key: string) {
          return store.get(key);
        },
        set(key: string, value: unknown) {
          store.set(key, String(value));
        },
      },
    };
  }
  if (!g.ztoolkit) g.ztoolkit = { log: () => undefined };
}

describe("analysis/prompts", function () {
  beforeEach(function () {
    installMocks();
    // 只清本模块自己的键，别动别的测试共享的偏好
    Zotero.Prefs.set(PREF_KEY, undefined as unknown as string);
  });

  it("首次加载写入预置指令，默认项指向第一条", function () {
    const list = loadAnalysisPrompts();
    expect(list.length).to.be.greaterThan(1);
    const def = getDefaultAnalysisPrompt();
    expect(def?.id).to.equal(list[0].id);
    expect(def?.isDefault).to.equal(true);
  });

  it("用户删光预置后不再自动塞回", function () {
    saveAnalysisPrompts([]);
    expect(loadAnalysisPrompts()).to.have.length(0);
    expect(getDefaultAnalysisPrompt()).to.equal(null);
  });

  it("upsert 新增与更新", function () {
    loadAnalysisPrompts();
    const entry: AnalysisPrompt = {
      id: "custom-1",
      name: "自定义",
      content: "读这篇论文并给出要点。",
      mode: "single",
    };
    let list = upsertAnalysisPrompt(entry);
    expect(list.some((p) => p.id === "custom-1")).to.equal(true);
    list = upsertAnalysisPrompt({ ...entry, name: "自定义改" });
    expect(list.find((p) => p.id === "custom-1")?.name).to.equal("自定义改");
    expect(list.filter((p) => p.id === "custom-1")).to.have.length(1);
  });

  it("setDefault 只保留一个默认项", function () {
    const list = loadAnalysisPrompts();
    const second = list[1];
    const next = setDefaultAnalysisPrompt(second.id);
    const defaults = next.filter((p) => p.isDefault);
    expect(defaults).to.have.length(1);
    expect(defaults[0].id).to.equal(second.id);
    expect(getDefaultAnalysisPrompt()?.id).to.equal(second.id);
  });

  it("remove 之后自动补一个默认项", function () {
    const list = loadAnalysisPrompts();
    const def = list[0];
    const next = removeAnalysisPrompt(def.id);
    expect(next.some((p) => p.id === def.id)).to.equal(false);
    expect(next.filter((p) => p.isDefault)).to.have.length(1);
  });

  it("空名称或空内容的指令被拒收", function () {
    const before = loadAnalysisPrompts().length;
    upsertAnalysisPrompt({
      id: "bad",
      name: "   ",
      content: "有内容",
      mode: "single",
    });
    expect(loadAnalysisPrompts().length).to.equal(before);
  });

  it("fillAnalysisPrompt 替换已知占位符", function () {
    const filled = fillAnalysisPrompt(
      "《{{title}}》 by {{authors}} ({{year}} · {{venue}})",
      {
        title: "A Study",
        authors: "Rao",
        year: "2026",
        venue: "JPS",
      },
    );
    expect(filled).to.equal("《A Study》 by Rao (2026 · JPS)");
  });

  it("缺元数据时占位符回落到占位文案，不留下花括号", function () {
    const filled = fillAnalysisPrompt("{{title}} / {{authors}}", {});
    expect(filled).to.not.contain("{{");
    expect(filled).to.contain("未命名论文");
  });
});
