import { strict as assert } from "node:assert";
import { composePaper } from "../../src/modules/pko/compose";
import { buildCraftLayout } from "../../src/modules/pko/layout/craft";
import { defaultPresentationProfile } from "../../src/modules/pko/layout/profile";
import type {
  ComposeTree,
  PaperKnowledgeObject,
  PkoBlock,
} from "../../src/types/pko";

function fixture() {
  const block = (
    blockId: string,
    kind: PkoBlock["kind"],
    text: string,
  ): PkoBlock => ({
    blockId,
    kind,
    text,
    sectionId: "intro",
    sectionPath: "Intro",
    sourceHash: "source",
    stale: false,
    owner: "source",
  });
  const blocks = Object.fromEntries(
    [
      block("heading", "heading", "# Source heading"),
      block("line1", "separator", "***"),
      block("empty", "paragraph", "  "),
      block("line2", "separator", "***"),
      block("body", "paragraph", "Body"),
      block("private", "paragraph", "Private text"),
    ].map((entry) => [entry.blockId, entry]),
  );
  const pko = {
    pkoId: "1:TEST",
    title: "A complete title: [Part II]",
    blocks,
    userZoneBlockIds: ["private"],
    sections: [],
    findings: {},
  } satisfies Pick<
    PaperKnowledgeObject,
    "pkoId" | "title" | "blocks" | "userZoneBlockIds" | "sections" | "findings"
  >;
  const tree: ComposeTree = {
    pkoId: pko.pkoId,
    specId: "peer-review",
    payloadDigest: "compose",
    slots: [
      {
        slotId: "verbatim",
        heading: "Source",
        owner: "ai",
        digest: "slot",
        evidenceRefs: [],
        blockIds: Object.keys(blocks),
        rendered: "Private text",
      },
    ],
  };
  return { pko, tree };
}

describe("Craft layout plan", function () {
  it("includes annotation type and escaped tags in the source caption", function () {
    const { pko, tree } = fixture();
    pko.blocks.body = {
      ...pko.blocks.body,
      kind: "annotation",
      pageLabel: "12",
      annotationType: "highlight",
      annotationTags: ["A < B"],
    };
    const { blocks } = buildCraftLayout(tree, pko, defaultPresentationProfile);
    assert.equal(
      blocks.find((b) => b.role === "annotation_caption")?.markdown,
      "<caption>📄 P.12 · highlight · A &lt; B</caption>",
    );
  });

  it("links the verified PDF attachment page, never the printed page label", function () {
    const { pko, tree } = fixture();
    pko.blocks.body = {
      ...pko.blocks.body,
      kind: "annotation",
      pageLabel: "iv",
      annotationPdfAnchor: { attachmentKey: "PDF12345", pageIndex: 6 },
    };
    const render = () =>
      buildCraftLayout(tree, pko, defaultPresentationProfile);
    assert.match(
      render().blocks.find((block) => block.role === "annotation_caption")!
        .markdown,
      /\[P\.iv\]\(zotero:\/\/open-pdf\/library\/items\/PDF12345\?page=7\)/,
    );
    pko.blocks.body.annotationPdfAnchor!.pageIndex = -1;
    const degraded = render();
    assert.ok(degraded.diagnostics.includes("annotation-anchor-unavailable"));
    assert.ok(
      !degraded.blocks.some((block) => block.markdown.includes("open-pdf")),
    );
  });

  it("keeps full annotation text and comment separate across numbered quote blocks", function () {
    const { pko, tree } = fixture();
    const text = Array.from(
      { length: 18 },
      (_, index) => `批注句子 ${index + 1}，${"完整原文内容。".repeat(20)}`,
    ).join(" ");
    pko.blocks.body = {
      ...pko.blocks.body,
      kind: "annotation",
      text,
      annotationComment: "我的独立评论",
      annotationType: "highlight",
      annotationTags: ["方法", "复核"],
      annotationKey: "ABCDEFGH",
      annotationPdfAnchor: { attachmentKey: "PDF12345", pageIndex: 2 },
    };
    const { blocks } = buildCraftLayout(tree, pko, defaultPresentationProfile);
    const quotes = blocks.filter((block) => block.role === "annotation_text");
    const captions = blocks.filter(
      (block) => block.role === "annotation_caption",
    );
    assert.ok(quotes.length > 1);
    assert.equal(
      quotes
        .map((block) => block.markdown)
        .join("\n")
        .match(/批注句子 \d+，完整原文内容。/g)?.length,
      18,
    );
    assert.equal(
      blocks.find((block) => block.role === "annotation_comment")?.markdown,
      "<caption>💬 我的独立评论</caption>",
    );
    assert.equal(
      captions.filter((block) => /（\d+\/\d+）/.test(block.markdown)).length,
      quotes.length,
    );
    assert.ok(captions.at(-1)?.markdown.includes("annotation=ABCDEFGH"));
    assert.ok(captions.at(-1)?.markdown.includes("方法 · 复核"));
  });

  it("prepares complete address targets and does not cut inline formulas", function () {
    const { pko, tree } = fixture();
    const prefix = "A. ".repeat(498);
    pko.blocks.body = {
      ...pko.blocks.body,
      kind: "paragraph",
      text:
        prefix +
        "Measured $-0.4 \\mathrm{V}$." +
        " Contact ada\\_lee@example.org; https: //www.example.org/s1." +
        " Author\\*",
    };
    const paragraphs = buildCraftLayout(tree, pko, defaultPresentationProfile)
      .blocks.filter((block) => block.role === "paragraph")
      .map((block) => block.markdown);
    const joined = paragraphs.join("\n\n");
    assert.ok(paragraphs.some((part) => part.includes("$-0.4 \\mathrm{V}$")));
    assert.ok(
      joined.includes("[ada_lee@example.org](mailto:ada_lee@example.org)"),
    );
    assert.ok(
      joined.includes(
        "[https://www.example.org/s1](https://www.example.org/s1).",
      ),
    );
    assert.ok(joined.endsWith("Author\\*"));
  });

  it("renders MinerU HTML tables without shifting columns", function () {
    const { pko, tree } = fixture();
    pko.blocks.body = {
      ...pko.blocks.body,
      kind: "table",
      md: '<table><tr><td colspan="2">cm<sup>2</sup></td><td>Value</td></tr><tr><td>A</td><td>B</td><td>9.2</td></tr></table>',
    };
    const { blocks } = buildCraftLayout(tree, pko, defaultPresentationProfile);
    const table = blocks.find((block) => block.role === "table");
    assert.equal(
      table?.markdown,
      "| cm² |  | Value |\n| --- | --- | --- |\n| A | B | 9.2 |",
    );
    assert.ok(table?.needsSecondRequest);
  });

  it("separates the merged EIS column labels without shifting data", function () {
    const { pko, tree } = fixture();
    pko.blocks.body = {
      ...pko.blocks.body,
      kind: "table",
      md: String.raw`<table><tr><td>Sample</td><td colspan="2"> $CPE_d/\Omega^{-1}cm^{-2}s^nR_c/\Omega \cdot cm^2$ </td></tr><tr><td>316L SS</td><td>5.427</td><td>9728</td></tr></table>`,
    };
    const { blocks } = buildCraftLayout(tree, pko, defaultPresentationProfile);
    assert.equal(
      blocks.find((block) => block.role === "table")?.markdown,
      [
        String.raw`| Sample | $CPE_d/\Omega^{-1}cm^{-2}s^n$ | $R_c/\Omega \cdot cm^2$ |`,
        "| --- | --- | --- |",
        "| 316L SS | 5.427 | 9728 |",
      ].join("\n"),
    );
  });

  it("removes overlapping copies of a source caption", function () {
    const { pko, tree } = fixture();
    pko.blocks.body = {
      ...pko.blocks.body,
      kind: "caption",
      text: "Table 2. Results for Ta‐Nb‐N in PEMFCTable 2. Results for Ta-Nb-N in PEMFC cathode environment.cathode environment.",
    };
    const { blocks } = buildCraftLayout(tree, pko, defaultPresentationProfile);
    assert.equal(
      blocks.find((block) => block.role === "caption")?.markdown,
      "<caption>Table 2. Results for Ta-Nb-N in PEMFC cathode environment.</caption>",
    );
  });

  it("retains an annotation comment table as a separate block", function () {
    const { pko, tree } = fixture();
    const md = "| 作者姓 | 研究内容 |\n| --- | --- |\n| 张 | 涂层 |";
    pko.blocks.body = {
      ...pko.blocks.body,
      kind: "annotation",
      annotationComment: "研究笔记\n\n" + md,
    };
    const { blocks } = buildCraftLayout(tree, pko, defaultPresentationProfile);
    assert.equal(blocks.find((block) => block.role === "table")?.markdown, md);
    assert.equal(
      blocks.find((block) => block.role === "annotation_comment")?.markdown,
      "<caption>💬 研究笔记</caption>",
    );
  });

  it("emits separate Craft blocks for annotation paragraphs", function () {
    const { pko, tree } = fixture();
    pko.blocks.body = {
      ...pko.blocks.body,
      kind: "annotation",
      text: "Original line.\nContinued.\n\n \n译文。",
    };
    const { blocks } = buildCraftLayout(tree, pko, defaultPresentationProfile);
    const quotes = blocks.filter((block) => block.role === "annotation_text");
    assert.equal(quotes.length, 2);
    assert.match(quotes[0].markdown, /Original line\..*\n> .*Continued\./);
    assert.match(quotes[1].markdown, /^> .*译文。/);
    assert.equal(
      quotes[0].idempotencyKey.replace(/:craft$/, ":quote:2:craft"),
      quotes[1].idempotencyKey,
    );
    assert.equal(quotes[0].pkoBlockId, quotes[1].pkoBlockId);
  });

  it("uses Zotero annotation colors and a readable group heading", function () {
    const { pko, tree } = fixture();
    pko.blocks.body = {
      ...pko.blocks.body,
      kind: "annotation",
      annotationColor: "#F19837",
    };
    const { blocks } = buildCraftLayout(tree, pko, defaultPresentationProfile);
    assert.equal(
      blocks.find((b) => b.role === "annotation_group")?.markdown,
      "### 🟧 橙色 · 1 条",
    );
    assert.match(
      blocks.find((b) => b.role === "annotation_text")!.markdown,
      /color="#f19837" colorDark="#fbbf24"/,
    );
  });

  it("merges semantic colors without counting protected or duplicate annotations", function () {
    const { pko, tree } = fixture();
    pko.blocks.body = {
      ...pko.blocks.body,
      kind: "annotation",
      annotationColor: "#ffd400",
      annotationGroup: "A < B",
    };
    pko.blocks.other = {
      ...pko.blocks.body,
      blockId: "other",
      annotationColor: "#ff6666",
    };
    pko.blocks.hidden = {
      ...pko.blocks.body,
      blockId: "hidden",
      text: "Protected annotation",
    };
    pko.userZoneBlockIds.push("hidden");
    tree.slots
      .find((slot) => slot.blockIds.includes("body"))!
      .blockIds.push("other", "body", "hidden");
    const { blocks } = buildCraftLayout(tree, pko, defaultPresentationProfile);
    assert.deepEqual(
      blocks
        .filter((b) => b.role === "annotation_group")
        .map((b) => b.markdown),
      ["### A &lt; B · 2 条"],
    );
    assert.deepEqual(
      blocks
        .filter((b) => b.role === "annotation_text")
        .map((b) => /color="(\w+)"/.exec(b.markdown)?.[1]),
      ["yellow", "red"],
    );
    assert.ok(!blocks.some((b) => b.markdown.includes("Protected annotation")));
  });

  it("preserves source captions, formulas and checked nested list items", function () {
    const { pko, tree } = fixture();
    const body = pko.blocks.body;
    pko.blocks.body = { ...body, kind: "caption", text: "Figure < 2" };
    pko.blocks.math = {
      ...body,
      blockId: "math",
      kind: "formula",
      md: "$x^2$",
    };
    pko.blocks.check = {
      ...body,
      blockId: "check",
      kind: "checkbox",
      listLevel: 1,
      md: "  - [x] Read <this>",
      text: "Read <this>",
    };
    tree.slots[0].blockIds.push("math", "check");
    const { blocks } = buildCraftLayout(tree, pko, defaultPresentationProfile);
    assert.equal(
      blocks.find((b) => b.role === "caption")?.markdown,
      "<caption>Figure &lt; 2</caption>",
    );
    assert.equal(blocks.find((b) => b.role === "formula")?.markdown, "$x^2$");
    assert.equal(
      blocks.find((b) => b.role === "checkbox")?.markdown,
      "  - [x] Read &lt;this&gt;",
    );
  });

  it("shows sanitized difference reasons without exposing local asset paths", function () {
    const { pko, tree } = fixture();
    pko.blocks.body = {
      ...pko.blocks.body,
      kind: "figure",
      caption: "Figure 1",
      assetPath: "/private/local/figure.png",
    };
    tree.slots[0].blockIds.push("missing");
    const { blocks } = buildCraftLayout(tree, pko, defaultPresentationProfile);
    assert.ok(
      blocks.some(
        (b) => b.role === "difference" && b.markdown.includes("同步差异"),
      ),
    );
    assert.equal(blocks.filter((b) => b.role === "difference_item").length, 2);
    assert.ok(!blocks.some((b) => b.markdown.includes("/private/local")));
  });

  it("renders adopted slot text for Craft layouts", function () {
    const { pko, tree } = fixture();
    tree.slots[0].slotId = "extract";
    tree.slots[0].blockIds = ["body"];
    pko.reauthoringOverrides = [
      {
        candidateId: "candidate",
        blockId: "body",
        slotId: "extract",
        origin: "craft",
        text: "Rewritten text",
        digest: "digest",
      },
    ];
    const { blocks } = buildCraftLayout(tree, pko, defaultPresentationProfile);
    assert.equal(
      blocks.find((block) => block.pkoBlockId === "body")?.markdown,
      "Rewritten text",
    );
  });

  it("binds the slot heading to its live palette role", function () {
    const { pko, tree } = fixture();
    tree.slots[0].slotId = "user-annotations";
    const { blocks } = buildCraftLayout(tree, pko, defaultPresentationProfile);
    assert.equal(
      blocks.find((b) => b.role === "section")?.paletteRole,
      "annotations",
    );
  });

  it("keeps conservative evidence readable without activating unverified links", function () {
    const { pko, tree } = fixture();
    const findings = {
      evidence: {
        id: "evidence",
        sectionId: "intro",
        claim: "Claim <source>",
        quoteIds: [],
        citeState: "conservative" as const,
        webAnchorIds: [],
        stale: false,
      },
    };
    tree.slots[0].blockIds.push("evidence");
    const { blocks } = buildCraftLayout(
      tree,
      { ...pko, findings },
      defaultPresentationProfile,
    );
    const item = blocks.find((block) => block.role === "evidence_item");
    assert.match(
      item?.markdown ?? "",
      /^- <highlight[^>]*>保守<\/highlight> · Claim &lt;source&gt;$/,
    );
    assert.ok(!item?.markdown.includes("zotero://"));
    assert.equal(item?.paletteRole, "difference");
  });

  it("retains the unprocessed evidence state in native preview", function () {
    const { pko, tree } = fixture();
    tree.unprocessed = true;
    tree.slots[0].slotId = "evidence-ledger";
    tree.slots[0].blockIds = [];
    const { blocks } = buildCraftLayout(tree, pko, defaultPresentationProfile);
    assert.ok(blocks.some((block) => block.markdown === "未加工"));
  });

  it("does not render a stale annotation or count it in its group", function () {
    const { pko, tree } = fixture();
    pko.blocks.body = {
      ...pko.blocks.body,
      kind: "annotation",
      annotationColor: "#ffd400",
      stale: true,
      text: "Stale annotation text",
    };
    const { blocks, diagnostics } = buildCraftLayout(
      tree,
      pko,
      defaultPresentationProfile,
    );
    assert.ok(
      !blocks.some(
        (b) =>
          b.role === "annotation_group" ||
          b.markdown.includes("Stale annotation text"),
      ),
    );
    assert.ok(diagnostics.includes("missing-source-block"));
  });

  it("keeps one full title, normalizes separators and excludes the protected zone", function () {
    const { pko, tree } = fixture();
    const { blocks } = buildCraftLayout(tree, pko, defaultPresentationProfile);
    assert.deepEqual(
      blocks
        .filter((block) => /^# /m.test(block.markdown))
        .map((block) => block.role),
      ["title"],
    );
    assert.match(
      blocks[0].markdown,
      /color="#1e3a5f" colorDark="#bfdbfe".*A complete title: \\\[Part II\\\]/,
    );
    assert.equal(blocks.filter((block) => block.markdown === "***").length, 1);
    assert.ok(
      blocks.every(
        (block) =>
          block.markdown.trim() && !block.markdown.includes("Private text"),
      ),
    );
    assert.equal(
      blocks.find((block) => block.pkoBlockId === "body")?.idempotencyKey,
      "1:TEST:body:craft",
    );
    assert.deepEqual(
      buildCraftLayout(tree, pko, defaultPresentationProfile),
      buildCraftLayout(tree, pko, defaultPresentationProfile),
    );
  });

  it("normalizes multiline display math to standalone fence lines", function () {
    const { pko, tree } = fixture();
    pko.blocks.body = {
      ...pko.blocks.body,
      kind: "formula",
      md: "$$a+b\nc+d$$",
    };
    const { blocks } = buildCraftLayout(tree, pko, defaultPresentationProfile);
    assert.equal(
      blocks.find((b) => b.role === "formula")?.markdown,
      "$$\na+b\nc+d\n$$",
    );
  });

  it("does not schedule formatting for a malformed table", function () {
    const { pko, tree } = fixture();
    pko.blocks.body = {
      ...pko.blocks.body,
      kind: "table",
      md: "| A | B |\n| --- | --- |\n| only one |",
    };
    const result = buildCraftLayout(tree, pko, defaultPresentationProfile);
    assert.ok(result.diagnostics.includes("unmapped-block:table"));
    assert.ok(!result.blocks.some((block) => block.postWrite));
  });

  it("preserves native formulas, code and tables without issuing second requests", function () {
    const { pko, tree } = fixture();
    const entries = [
      ["formula", "\\[x_1 + y\\]"],
      ["code", "```ts\nconst n = 1;\n```"],
      ["table", "| A | B |\n| --- | --- |\n| a\\|b | c |"],
    ] as const;
    for (const [kind, md] of entries) {
      pko.blocks[kind] = {
        ...pko.blocks.body,
        blockId: kind,
        kind,
        md,
        text: md,
      };
      tree.slots[0].blockIds.push(kind);
    }
    const result = buildCraftLayout(tree, pko, defaultPresentationProfile);
    const mapped = (id: string) =>
      result.blocks.find((block) => block.pkoBlockId === id);
    assert.equal(mapped("formula")?.markdown, "$$x_1 + y$$");
    assert.equal(mapped("code")?.markdown, entries[1][1]);
    assert.equal(mapped("table")?.markdown, entries[2][1]);
    assert.deepEqual(mapped("table")?.postWrite, [
      { op: "put", payload: { tableFormatting: { headerRow: true } } },
    ]);
  });

  it("renders safe link cards and records an unsafe link downgrade without retaining its target", function () {
    const { pko, tree } = fixture();
    for (const [id, text] of [
      ["safe", "[Publisher](https://example.org/paper)"],
      ["unsafe", "[Rejected](file:///private/secret)"],
    ] as const) {
      pko.blocks[id] = {
        ...pko.blocks.body,
        blockId: id,
        kind: "linkcard",
        text,
        md: text,
      };
      tree.slots[0].blockIds.push(id);
    }
    const result = buildCraftLayout(tree, pko, defaultPresentationProfile);
    assert.equal(
      result.blocks.find((block) => block.pkoBlockId === "safe")?.markdown,
      "[Publisher](https://example.org/paper)",
    );
    assert.equal(
      result.blocks.find((block) => block.pkoBlockId === "unsafe")?.markdown,
      "Rejected",
    );
    assert.ok(result.diagnostics.includes("unsafe-link-target"));
    assert.ok(!JSON.stringify(result).includes("/private/secret"));
  });

  it("keeps annotation text and comment separate and does not expose a local image path", function () {
    const { pko, tree } = fixture();
    pko.blocks.ann = {
      ...pko.blocks.body,
      blockId: "ann",
      kind: "annotation",
      text: "A [6–8]\nB | C",
      pageLabel: "3",
      annotationComment: "My comment",
    };
    pko.blocks.fig = {
      ...pko.blocks.body,
      blockId: "fig",
      kind: "figure",
      text: "Figure 1",
      caption: "Cell layout",
      assetPath: "/private/local.png",
    };
    tree.slots[0].blockIds.push("ann", "fig");
    const result = buildCraftLayout(tree, pko, defaultPresentationProfile);
    const ann = result.blocks.filter((block) => block.pkoBlockId === "ann");
    assert.deepEqual(
      ann.map((block) => block.role),
      [
        "annotation_head",
        "annotation_text",
        "annotation_comment",
        "annotation_caption",
      ],
    );
    assert.match(ann[1].markdown, /A .*6–8.*\n> .*B \| C/);
    assert.match(ann[2].markdown, /My comment/);
    assert.ok(result.diagnostics.includes("figure-upload-required"));
    assert.ok(
      result.blocks.some(
        (block) =>
          block.pkoBlockId === "fig" && block.markdown.includes("Cell layout"),
      ),
    );
    assert.ok(!JSON.stringify(result).includes("/private/local.png"));
  });

  it("splits long annotation quotes at sentences without dropping text", function () {
    const { pko, tree } = fixture();
    const first = `${"甲".repeat(900)}。`;
    const second = `${"乙".repeat(900)}。`;
    pko.blocks.long = {
      ...pko.blocks.body,
      blockId: "long",
      kind: "annotation",
      text: first + second,
    };
    tree.slots[0].blockIds.push("long");
    const quotes = buildCraftLayout(
      tree,
      pko,
      defaultPresentationProfile,
    ).blocks.filter((block) => block.role === "annotation_text");
    assert.equal(quotes.length, 2);
    assert.ok(
      buildCraftLayout(tree, pko, defaultPresentationProfile).blocks.some(
        (block) =>
          block.role === "annotation_caption" && block.markdown.includes("1/2"),
      ),
    );
    assert.ok(quotes[0].markdown.includes(first));
    assert.ok(quotes[1].markdown.includes(second));
    assert.notEqual(quotes[0].idempotencyKey, quotes[1].idempotencyKey);
  });

  it("projects one draft into three surfaces without copying Craft write intents", async function () {
    const { layout } = await import("../../src/modules/pko/layout/index");
    const { pko, tree } = fixture();
    const md = "| A | B |\n| --- | --- |";
    pko.blocks.table = {
      ...pko.blocks.body,
      blockId: "table",
      kind: "table",
      md,
      text: md,
    };
    tree.slots[0].blockIds.push("table");
    const { surfaces, composeDigest } = layout(tree, pko);
    assert.equal(composeDigest, tree.payloadDigest);
    assert.ok(
      surfaces.craft.blocks.find((block) => block.role === "table")?.postWrite,
    );
    for (const surface of ["wps", "zotero"] as const) {
      const table = surfaces[surface].blocks.find(
        (block) => block.role === "table",
      );
      assert.equal(table?.idempotencyKey, `1:TEST:table:${surface}`);
      assert.equal(table?.postWrite, undefined);
    }
  });

  it("keeps ephemeral annotations separate from the approved compose tree", async function () {
    const { collectLayoutAnnotations } =
      await import("../../src/modules/pko/layout/annotations");
    const { pko, tree } = fixture();
    tree.slots[0].slotId = "user-annotations";
    tree.commitDigest = "approved";
    const draft = await collectLayoutAnnotations(
      tree,
      { ...pko } as PaperKnowledgeObject,
      [
        {
          key: "ABCDEFGH",
          type: "highlight",
          text: "Quoted",
          comment: "Comment",
          pageLabel: "4",
          sortIndex: "",
          authorName: "",
          dateAdded: "",
          dateModified: "",
          tags: [],
        },
      ],
    );
    assert.equal(draft.tree.commitDigest, undefined);
    assert.notEqual(draft.tree.payloadDigest, tree.payloadDigest);
    assert.equal(tree.commitDigest, "approved");
    assert.ok(!tree.slots[0].blockIds.includes("1:TEST:annotation:ABCDEFGH"));
    const repeated = await collectLayoutAnnotations(draft.tree, draft.pko, [
      {
        key: "ABCDEFGH",
        type: "highlight",
        text: "Quoted",
        comment: "Comment",
        pageLabel: "4",
        sortIndex: "",
        authorName: "",
        dateAdded: "",
        dateModified: "",
        tags: [],
      },
    ]);
    assert.deepEqual(repeated.tree, draft.tree);

    const annotation = {
      key: "ABCDEFGH",
      type: "highlight",
      text: "Quoted",
      comment: "Comment",
      pageLabel: "4",
      sortIndex: "",
      authorName: "",
      dateAdded: "",
      dateModified: "",
      tags: [],
      pdfAnchor: { attachmentKey: "PDFKEY01", pageIndex: 3 },
    };
    const anchored = await collectLayoutAnnotations(draft.tree, draft.pko, [
      annotation,
    ]);
    const moved = await collectLayoutAnnotations(anchored.tree, anchored.pko, [
      { ...annotation, pdfAnchor: { ...annotation.pdfAnchor, pageIndex: 4 } },
    ]);
    assert.equal(moved.tree.slots[0].rendered, anchored.tree.slots[0].rendered);
    assert.notEqual(moved.tree.slots[0].digest, anchored.tree.slots[0].digest);
    assert.notEqual(moved.tree.payloadDigest, anchored.tree.payloadDigest);

    const annotationId = draft.tree.slots[0].blockIds.find((id) =>
      id.endsWith(":annotation:ABCDEFGH"),
    );
    assert.ok(annotationId);
    const protectedDraft = await collectLayoutAnnotations(
      draft.tree,
      { ...draft.pko, userZoneBlockIds: [annotationId] },
      [],
    );
    assert.deepEqual(protectedDraft.tree, draft.tree);
    const refreshed = draft.tree.slots[0];
    assert.ok(refreshed.rendered.includes("Quoted"));
    assert.ok(refreshed.rendered.includes("💬 Comment"));
    assert.ok(refreshed.rendered.includes("第 4 页 · highlight"));
    assert.ok(
      buildCraftLayout(
        draft.tree,
        draft.pko,
        defaultPresentationProfile,
      ).blocks.some((block) => block.role === "annotation_comment"),
    );
  });
});
