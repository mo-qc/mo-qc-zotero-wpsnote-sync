import { expect } from "chai";
import {
  markdownToHtml,
  renderCitations,
  approveAnalysisWrite,
  writeAnalysisNote,
  bodyKindLabel,
  ANALYSIS_NOTE_MARK,
} from "../src/modules/analysis/notes";

describe("analysis/notes", function () {
  it("rejects missing and mismatched approval before accessing notes", async function () {
    const item = { libraryID: 1, key: "TESTNOTE" } as Zotero.Item;
    const grant = approveAnalysisWrite(item, "approved");
    for (const [approval, markdown] of [
      [{}, "approved"],
      [grant, "changed"],
      [grant, "approved"],
    ] as const) {
      let message = "";
      try {
        await writeAnalysisNote(item, markdown, {
          approval,
          promptName: "test",
          bodyKind: "abstract",
        });
      } catch (error) {
        message = String(error);
      }
      expect(message).to.include("was not approved");
    }
  });

  it("binds reported usage to the approved source card", async function () {
    const item = { libraryID: 1, key: "USAGENOTE" } as Zotero.Item;
    const usage = {
      inputTokens: 120,
      outputTokens: 30,
      contextWindow: 1000,
      contextWindowIsAuthoritative: true,
      percentage: 15,
    };
    const rendered = await renderCitations(item, "draft", [], true, usage);
    expect(rendered).to.include("输入 120 / 输出 30 tok");
    expect(rendered).to.include("上下文占用 15%（服务商报告）");
    expect(await renderCitations(item, "draft", [], true)).to.include(
      "上下文占用 未报告",
    );
    const [result] = await Promise.allSettled([
      writeAnalysisNote(item, "draft", {
        approval: approveAnalysisWrite(item, "draft", "new", rendered, true),
        usage: { ...usage, outputTokens: 31 },
        promptName: "test",
        bodyKind: "abstract",
      }),
    ]);
    expect(result.status).to.equal("rejected");
    if (result.status === "rejected") {
      expect(String(result.reason)).to.include(
        "evidence changed since preview",
      );
    }
  });

  it("rejects a second approval while the same target is being checked", async function () {
    const item = {
      libraryID: 1,
      key: "RACENOTE",
      getNotes: () => [],
    } as unknown as Zotero.Item;
    const write = () =>
      writeAnalysisNote(item, "draft", {
        approval: approveAnalysisWrite(item, "draft", "stale snapshot"),
        promptName: "test",
        bodyKind: "abstract",
      });
    const results = await Promise.allSettled([write(), write()]);
    expect(
      results.map((result) =>
        result.status === "rejected" ? String(result.reason) : "saved",
      ),
    ).to.deep.equal([
      "Error: Analysis note changed since preview; review again",
      "Error: An analysis write is already running; review again",
    ]);
    const after = await Promise.allSettled([write()]);
    expect(after[0]).to.deep.include({ status: "rejected" });
    if (after[0].status === "rejected")
      expect(String(after[0].reason)).to.include("changed since preview");
  });

  it("keeps unchecked locations and model-supplied PDF links inactive", async function () {
    const item = { getAttachments: () => [] } as unknown as Zotero.Item;
    const markdown = await renderCitations(
      item,
      "[[cite:Q_1,Q_2,Q_3,Q_4,Q_5,Q_6,Q_7]] [fake](zotero://open-pdf/library/items/ABCDEFGH?page=2)",
      [
        { id: "Q_1" },
        { id: "Q_2", anchorMatch: "passage" },
        { id: "Q_3", pageHintIndex: 2 },
        { id: "Q_4", contextItemId: 7 },
        { id: "Q_6", pageHintLabel: " iv " },
        { id: "Q_7", pageHintLabel: "[fake](https://example.com)" },
      ],
    );
    expect(markdown).to.include(
      "[保守引用] [段落证据] 第 3 页 [页码定位不可用] [证据过期] [未核实] 第 iv 页 [页码定位不可用] [保守引用]",
    );
    expect(markdownToHtml(markdown)).not.to.include("href=");
  });

  it("links only a matching PDF fingerprint and invalidates a changed file", async function () {
    const globals = globalThis as any;
    const { Zotero: previous, IOUtils: previousIO } = globals;
    const pdf = {
      id: 7,
      key: "ABCDEFGH",
      attachmentContentType: "application/pdf",
      getFilePathAsync: async () => "/fixture.pdf",
    };
    const item = {
      libraryID: 1,
      getAttachments: () => [6, 7],
    } as unknown as Zotero.Item;
    let lastModified = 40;
    globals.Zotero = {
      ...previous,
      Items: {
        get: (id: number) =>
          id === 6 ? { ...pdf, id: 6, key: "FIRSTPDF" } : pdf,
      },
      Libraries: { userLibraryID: 1 },
      Groups: {
        getGroupIDFromLibraryID: (libraryID: number) =>
          libraryID === 101 ? 23 : undefined,
      },
    };
    globals.IOUtils = { stat: async () => ({ size: 20, lastModified }) };
    try {
      const quotes = [
        {
          id: "Q_1",
          contextItemId: 7,
          sourceFingerprint: "20:40",
          pageHintIndex: 2,
        },
      ];
      const ledger = await renderCitations(
        item,
        "[[cite:Q_1,Q_2,Q_3,Q_4]] [[quote:Q_1]]",
        [
          ...quotes.map((quote) => ({
            ...quote,
            attachmentFingerprint: "20:40",
          })),
          { id: "Q_2" },
          { id: "Q_3", anchorMatch: "passage" },
        ],
        true,
      );
      expect(ledger).to.include(
        "[Q_1](zotero://open-pdf/library/items/ABCDEFGH?page=3) · verified ·",
      );
      const groupItem = { ...item, libraryID: 101 } as Zotero.Item;
      expect(
        await renderCitations(
          groupItem,
          "[[cite:Q_1]]",
          quotes.map((quote) => ({ ...quote, attachmentFingerprint: "20:40" })),
        ),
      ).to.equal(
        "[第 3 页](zotero://open-pdf/groups/23/items/ABCDEFGH?page=3)",
      );
      expect(ledger).to.include("Q_2 · conservative · [保守引用]");
      expect(ledger).to.include("Q_3 · passage · [段落证据]");
      expect(ledger).to.include("Q_4 · unverified · [未核实]");
      const render = async () =>
        markdownToHtml(await renderCitations(item, "[[quote:Q_1]]", quotes));
      expect(await render()).to.include(
        'href="zotero://open-pdf/library/items/ABCDEFGH?page=3"',
      );
      expect(
        await renderCitations(item, "[[cite:Q_2]]", [
          { ...quotes[0], id: "Q_2", contextItemId: 9 },
        ]),
      ).to.equal("[证据过期]");
      expect(
        await renderCitations(item, "[[cite:Q_1]]", [
          { ...quotes[0], sourceFingerprint: "fnv1a32-deadbeef" },
        ]),
      ).to.equal("第 3 页 [页码定位不可用]");
      expect(
        await renderCitations(item, "[[cite:Q_1]]", [
          {
            ...quotes[0],
            sourceFingerprint: "fnv1a32-deadbeef",
            attachmentFingerprint: "20:40",
          },
        ]),
      ).to.equal("[第 3 页](zotero://open-pdf/library/items/ABCDEFGH?page=3)");
      const draft = "[[cite:Q_1]]";
      const approval = approveAnalysisWrite(
        item,
        draft,
        "new",
        await renderCitations(item, draft, quotes),
      );
      let noteCreations = 0;
      globals.Zotero.Item = class {
        constructor() {
          noteCreations++;
        }
      };
      const write = () =>
        writeAnalysisNote(item, draft, {
          approval,
          quotes,
          promptName: "test",
          bodyKind: "pdf-text",
        });
      lastModified = 41;
      expect(
        await renderCitations(item, draft, [
          {
            ...quotes[0],
            sourceFingerprint: "fnv1a32-deadbeef",
            attachmentFingerprint: "20:40",
          },
        ]),
      ).to.equal("[证据过期]");
      expect(await render()).to.equal("<p>[证据过期]</p>");
      const [changed] = await Promise.allSettled([write()]);
      expect(changed).to.deep.equal({
        status: "rejected",
        reason: new Error(
          "Analysis evidence changed since preview; review again",
        ),
      });
      lastModified = 40;
      const [replay] = await Promise.allSettled([write()]);
      expect(replay).to.deep.equal({
        status: "rejected",
        reason: new Error(
          "Analysis write was not approved or approval expired",
        ),
      });
      expect(noteCreations).to.equal(0);
    } finally {
      globals.Zotero = previous;
      globals.IOUtils = previousIO;
    }
  });

  it("defers writing until the Better Notes editor closes", async function () {
    const globals = globalThis as any;
    const previous = globals.Zotero;
    const html = `<div data-schema-version="9">${ANALYSIS_NOTE_MARK}</div>`;
    let writes = 0;
    let occupied = true;
    let resolveOccupied: () => void;
    const checkedOccupied = new Promise<void>((resolve) => {
      resolveOccupied = resolve;
    });
    const note = {
      id: 8,
      libraryID: 1,
      parentID: 11,
      isNote: () => true,
      getNote: () => html,
      setNote: () => ++writes,
      saveTx: () => ++writes,
    };
    const item = {
      id: 11,
      libraryID: 1,
      key: "OPENNOTE",
      getNotes: () => [8],
    } as unknown as Zotero.Item;
    globals.Zotero = {
      ...previous,
      Items: { getAsync: async () => note },
      BetterNotes: {
        api: {
          editor: {
            getEditorInstance: () => {
              if (!occupied) return undefined;
              resolveOccupied();
              return {};
            },
          },
        },
      },
    };
    try {
      const pending = writeAnalysisNote(item, "draft", {
        approval: approveAnalysisWrite(
          item,
          "draft",
          JSON.stringify([8, html]),
        ),
        promptName: "test",
        bodyKind: "abstract",
      });
      await Promise.race([checkedOccupied, pending]);
      expect(writes).to.equal(0);
      occupied = false;
      expect((await pending).created).to.equal(false);
      expect(writes).to.equal(2);
    } finally {
      globals.Zotero = previous;
    }
  });

  it("preserves the host envelope and writes once with notifier data", async function () {
    const globals = globalThis as any;
    const previous = globals.Zotero;
    const meta = '<div data-schema-version="9" data-custom="keep">';
    const tail = "</div><!-- host tail -->";
    const before = meta + "<p>手写前言 &amp; 保留</p>";
    const after = "<p>手写补注</p>" + tail;
    const html =
      before +
      ANALYSIS_NOTE_MARK +
      "<p>旧草稿</p><p><em>分析指令：test ｜ 正文来源：abstract ｜ 生成时间：昨天</em></p>" +
      after;
    let body = html;
    const saves: unknown[] = [];
    const note = {
      id: 8,
      key: "NOTEKEY1",
      libraryID: 1,
      parentID: 11,
      isNote: () => true,
      getNote: () => body,
      setNote: (next: string) => {
        body = next;
      },
      saveTx: async (args: unknown) => {
        saves.push(args);
      },
    };
    const item = {
      id: 11,
      libraryID: 1,
      key: "SHELL001",
      getNotes: () => [8],
    } as unknown as Zotero.Item;
    globals.Zotero = {
      ...previous,
      Items: { getAsync: async () => note },
      BetterNotes: { api: { sync: { getNoteStatus: () => ({ meta, tail }) } } },
    };
    try {
      for (const draft of ["draft one", "draft two", "draft three"]) {
        const approval = approveAnalysisWrite(
          item,
          draft,
          JSON.stringify([8, body]),
        );
        const result = await writeAnalysisNote(item, draft, {
          approval,
          promptName: "test",
          bodyKind: "abstract",
        });
        expect(result).to.deep.equal({ noteKey: "NOTEKEY1", created: false });
        expect(body.slice(0, body.indexOf(ANALYSIS_NOTE_MARK))).to.equal(
          before,
        );
        expect(body.slice(-after.length)).to.equal(after);
        expect(body).to.include(draft);
        expect(body).not.to.include("旧草稿");
      }
      expect(saves).to.have.length(3);
      expect(saves[0]).to.have.property("notifierData");
    } finally {
      globals.Zotero = previous;
    }
  });

  describe("markdownToHtml", function () {
    it("标题、段落与强调", function () {
      const html = markdownToHtml(
        "# 标题一\n\n这是**加粗**和*斜体*与 `代码`。\n\n## 标题二",
      );
      expect(html).to.contain("<h1>标题一</h1>");
      expect(html).to.contain("<h2>标题二</h2>");
      expect(html).to.contain("<strong>加粗</strong>");
      expect(html).to.contain("<em>斜体</em>");
      expect(html).to.contain("<code>代码</code>");
    });

    it("无序与有序列表分组正确", function () {
      const html = markdownToHtml("- 一\n- 二\n\n1. 甲\n2. 乙");
      expect(html).to.contain("<ul>");
      expect(html).to.contain("<li>一</li>");
      expect(html).to.contain("<ol>");
      expect(html).to.contain("<li>甲</li>");
    });

    it("代码块内容原样保留并转义", function () {
      const html = markdownToHtml("```\n<tag>&\n```");
      expect(html).to.contain("<pre>");
      // 代码块内容必须转义，否则嵌进 Zotero 笔记会被当成 HTML 执行
      expect(html).to.not.contain("<tag>");
      expect(html).to.contain("lt;tag");
      expect(html).to.contain("amp;");
    });

    it("表格行压成 | 分隔的段落，不吞单元格", function () {
      const html = markdownToHtml("| a | b |\n| c | d |");
      expect(html).to.contain("a | b");
      expect(html).to.contain("c | d");
    });

    it("链接保留 href 与文字", function () {
      const html = markdownToHtml("[官网](https://example.com)");
      expect(html).to.contain('<a href="https://example.com">官网</a>');
    });

    it("水平线与引用", function () {
      const html = markdownToHtml("---\n\n> 引用一句");
      expect(html).to.contain("<hr/>");
      expect(html).to.contain("<blockquote>引用一句</blockquote>");
    });
  });

  describe("bodyKindLabel", function () {
    it("映射正文来源的显示名", function () {
      expect(bodyKindLabel("mineru-cache")).to.contain("MinerU");
      expect(bodyKindLabel("mineru-package")).to.contain("MinerU");
      expect(bodyKindLabel("pdf-text")).to.contain("PDF");
      expect(bodyKindLabel("abstract")).to.contain("摘要");
    });
  });

  it("隐藏标记稳定，供幂等更新识别", function () {
    expect(ANALYSIS_NOTE_MARK).to.contain("zotero-wps-sync-analysis-note");
  });
});
