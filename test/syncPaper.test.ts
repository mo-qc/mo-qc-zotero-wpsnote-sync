import { isCraftFormulaReadback } from "../src/utils/blockDiff";
import { expect } from "chai";
import {
  findPaperSources,
  formatPaperText,
  localImageParts,
  splitPaperImages,
  wouldLosePaperImages,
} from "../src/modules/syncPaper";
import {
  replacePaperRegion,
  type PaperRegionProgress,
} from "../src/modules/paperRegion";

describe("full-text sync", function () {
  it("allows a previously partial paper to refresh while protecting pictures already synced", function () {
    const partial = { key: "PDF", missing: 1, availableImages: ["plot.png"] };
    expect(wouldLosePaperImages("PDF", ["plot.png"], partial)).to.equal(false);
    expect(wouldLosePaperImages("PDF", ["earlier.png"], partial)).to.equal(
      true,
    );
    expect(wouldLosePaperImages("PDF", undefined, partial)).to.equal(true);
    expect(wouldLosePaperImages("PDF", ["plot.png"], undefined)).to.equal(true);
    expect(wouldLosePaperImages("OLD", [], partial)).to.equal(true);
    expect(
      wouldLosePaperImages("OLD", undefined, { ...partial, missing: 0 }),
    ).to.equal(false);
  });

  it("resolves image references while leaving inline code and fenced definitions literal", async function () {
    const source = [
      "Example: `![literal](ignore.png)`.",
      "![Image with label][Fig 1]",
      "Caption",
      "[Fig 1]: <images/figure.png>",
      "```",
      "[Fig 1]: wrong.png",
      "```",
    ].join("\n");
    const reads: string[] = [];
    const result = await splitPaperImages(source, async (path) => {
      reads.push(path.join("/"));
      return new Uint8Array([0x89, 0x50, 0x4e, 0x47]);
    });
    expect(reads).to.deep.equal(["images/figure.png"]);
    expect(result.parts[0]).to.deep.equal({
      markdown: "Example: `![literal](ignore.png)`.",
    });
    expect(result.parts[2])
      .to.have.property("markdown")
      .that.includes("[Fig 1]: wrong.png");
    expect(result.parts[2])
      .to.have.property("markdown")
      .that.does.not.include("<images/figure.png>");
  });

  it("resumes an acknowledged image after a read failure without uploading it again", async function () {
    const old = { id: "old" };
    const marker = { id: "marker" };
    const blocks = [old, marker];
    let progress: PaperRegionProgress | undefined;
    let uploads = 0;
    let readFailure = false;
    const writer = {
      read: async () => {
        if (readFailure) {
          readFailure = false;
          throw new Error("read interrupted");
        }
        return [...blocks];
      },
      isMarker: (block: { id: string }) => block.id === marker.id,
      fingerprint: (block: { id: string }) => block.id,
      matchesText: () => false,
      isImage: (block: { id: string }) => block.id === "figure",
      insertText: async () => {},
      insertImage: async () => {
        uploads++;
        blocks.splice(1, 0, { id: "figure" });
        readFailure = true;
        return "figure";
      },
      remove: async (ids: string[]) => {
        expect(ids).to.deep.equal(["old"]);
        blocks.shift();
      },
    };
    const run = () =>
      replacePaperRegion(
        writer,
        [
          {
            image: {
              bytes: new Uint8Array(),
              mime: "image/png",
              extension: "png",
              alt: "",
            },
          },
        ],
        marker.id,
        progress,
        (next) => {
          progress = next;
        },
        async () => {},
        async () => {},
      );
    await run().then(
      () => {
        throw new Error("expected read failure");
      },
      (error) => {
        expect(error.message).to.equal("read interrupted");
      },
    );
    expect(progress?.acknowledgedImageId).to.equal("figure");
    expect(blocks[0]).to.equal(old);
    expect((await run()).map((block) => block.id)).to.deep.equal(["figure"]);
    expect(uploads).to.equal(1);
  });

  it("keeps two PDF sources separate and ignores a corrupt companion ZIP", async function () {
    const globals = globalThis as Record<string, unknown>;
    const values = ["Zotero", "IOUtils", "Components", "PathUtils"];
    const previous = new Map(values.map((name) => [name, globals[name]]));
    const attachments = [
      {
        id: 1,
        key: "PDFONE01",
        attachmentFilename: "one.pdf",
        isPDFAttachment: () => true,
        getField: () => "",
      },
      {
        id: 2,
        key: "PDFTWO02",
        attachmentFilename: "two.pdf",
        isPDFAttachment: () => true,
        getField: () => "",
      },
      {
        id: 3,
        key: "BADZIP03",
        attachmentFilename: "LLM-for-Zotero-MinerU-cache-invalid.zip",
        isPDFAttachment: () => false,
        getFilePathAsync: async () => "/broken.zip",
        getField: () => "",
      },
    ];
    let attempted = 0;
    try {
      globals.Zotero = {
        DataDirectory: { dir: "/data" },
        Items: { get: (id: number) => attachments[id - 1] },
        File: { pathToFile: (path: string) => path },
      };
      globals.PathUtils = {
        join: (...parts: string[]) => parts.join("/"),
        parent: (path: string) => path.slice(0, path.lastIndexOf("/")),
      };
      globals.IOUtils = {
        readUTF8: async (path: string) =>
          JSON.stringify({
            parentItemKey: "PARENT01",
            attachmentKey: path.includes("/1/") ? "PDFONE01" : "PDFTWO02",
          }),
        exists: async () => true,
      };
      globals.Components = {
        classes: {
          "@mozilla.org/libjar/zip-reader;1": {
            createInstance: () => ({
              open: () => {
                attempted++;
                throw new Error("invalid ZIP");
              },
            }),
          },
        },
        interfaces: {},
      };
      const item = {
        key: "PARENT01",
        getAttachments: () => [1, 2, 3],
      } as unknown as Zotero.Item;
      const sources = await findPaperSources(item);
      expect(sources.map((source) => source.key)).to.deep.equal([
        "PDFONE01",
        "PDFTWO02",
      ]);
      expect(attempted).to.equal(1);
    } finally {
      for (const [name, value] of previous) {
        if (value === undefined) delete globals[name];
        else globals[name] = value;
      }
    }
  });

  it("recognizes Craft native math readback for an unchanged display equation", function () {
    expect(
      isCraftFormulaReadback(
        "$$\nx^2 + 1\n$$",
        "```math_formula\nx^2 + 1\n```",
      ),
    ).to.be.true;
    expect(
      isCraftFormulaReadback(
        "$$\nx^2 + 1\n$$",
        "```math_formula\nx^2 + 2\n```",
      ),
    ).to.be.false;
  });

  it("keeps Markdown headings in WPS without interpreting fenced examples", function () {
    const rendered = formatPaperText(
      "# Main heading\n\n## Section\n\n```md\n# Example\n```",
      "wps",
    );
    expect(rendered)
      .to.include("<h1>Main heading</h1>")
      .and.include("<h2>Section</h2>");
    expect(rendered)
      .to.include("# Example")
      .and.not.to.include("<h1>Example</h1>");
  });

  it("limits image paths to relative files and preserves figure placement", async function () {
    for (const path of [
      "../secret.png",
      "%2e%2e/x.png",
      "/x.png",
      "https://x.test/a.png",
      "images%5c..%5cx.png",
    ]) {
      expect(localImageParts(path)).to.equal(undefined);
    }
    const image = new Uint8Array([0x89, 0x50, 0x4e, 0x47]);
    const lookedUp: string[] = [];
    const result = await splitPaperImages(
      "## Methods\n\n![Figure](images/a.png)\n\nFigure 1. Caption\n\n```\n![Example](code.png)\n```\n\n![Missing](images/b.png)",
      async (parts) => {
        lookedUp.push(parts.join("/"));
        return parts.at(-1) === "a.png" ? image : undefined;
      },
    );
    expect(lookedUp).to.deep.equal(["images/a.png", "images/b.png"]);
    expect(result).to.include({ missing: 1, images: 1 });
    expect(result.parts[0]).to.deep.equal({ markdown: "## Methods" });
    expect(result.parts[1]).to.have.nested.property("image.alt", "Figure");
    expect(result.parts[2])
      .to.have.property("markdown")
      .that.includes("Figure 1. Caption");
  });

  it("recovers accepted text writes and confirms media before removing the old body", async function () {
    const blocks = [
      { id: "old", text: "old" },
      { id: "marker", text: "---" },
      { id: "user", text: "personal" },
    ];
    let progress: PaperRegionProgress | undefined;
    let sends = 0;
    const insert = (id: string, text: string) => {
      blocks.splice(
        blocks.findIndex((b) => b.id === "marker"),
        0,
        { id, text },
      );
    };
    const writer = {
      read: async () => [...blocks],
      isMarker: (b: { id: string }) => b.id === "marker",
      fingerprint: (b: { text: string }) => b.text,
      matchesText: (text: string, observed: typeof blocks) =>
        observed.length === 1 && observed[0].text === text,
      isImage: (b: { text: string }) => b.text === "image",
      insertText: async (text: string) => {
        sends++;
        insert("text", text);
        throw new Error("lost response");
      },
      insertImage: async () => {
        expect(blocks[0].id).to.equal("old");
        insert("figure", "image");
        return "figure";
      },
      remove: async (ids: string[]) => {
        blocks.splice(
          blocks.findIndex((b) => b.id === ids[0]),
          ids.length,
        );
      },
    };
    const parts = [
      { text: "body" },
      {
        image: {
          bytes: new Uint8Array(),
          mime: "image/png",
          extension: "png",
          alt: "",
        },
      },
    ];
    const run = () =>
      replacePaperRegion(
        writer,
        parts,
        "marker",
        progress,
        (next) => {
          progress = next;
        },
        async () => {},
        async () => {},
      );
    try {
      await run();
      throw new Error("expected rejection");
    } catch (error) {
      expect(String(error)).to.include("lost response");
    }
    expect(blocks[0].id).to.equal("old");
    await run();
    expect(sends).to.equal(1);
    expect(blocks.map((b) => b.id)).to.deep.equal([
      "text",
      "figure",
      "marker",
      "user",
    ]);
  });

  it("stops at an ambiguous figure and never removes the old content", async function () {
    const old = { id: "old" };
    const marker = { id: "marker" };
    const figure = { id: "figure" };
    const blocks = [old, marker];
    let progress: PaperRegionProgress | undefined;
    let writes = 0;
    const run = () =>
      replacePaperRegion(
        {
          read: async () => [...blocks],
          isMarker: (b) => b === marker,
          fingerprint: (b) => b.id,
          matchesText: () => false,
          isImage: (b) => b === figure,
          insertText: async () => {},
          insertImage: async () => {
            writes++;
            blocks.splice(1, 0, figure);
            throw new Error("待核对");
          },
          remove: async () => {
            throw new Error("deletion is forbidden");
          },
        },
        [
          {
            image: {
              alt: "",
              bytes: new Uint8Array(),
              mime: "image/png",
              extension: "png",
            },
          },
        ],
        "marker",
        progress,
        (next) => {
          progress = next;
        },
        async () => {},
        async () => {},
      );
    for (let i = 0; i < 2; i++) {
      try {
        await run();
        throw new Error("expected rejection");
      } catch (error) {
        expect(String(error)).to.include("待核对");
      }
    }
    expect(writes).to.equal(1);
    expect(blocks[0]).to.equal(old);
  });
});
