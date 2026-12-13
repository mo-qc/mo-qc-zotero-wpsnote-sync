import { expect } from "chai";
import { readPaperBody } from "../../src/modules/analysis/paperBody";
import { ingestPaper } from "../../src/modules/pko/ingest";

interface Environment {
  files: Map<string, string>;
  stats: Map<string, { size: number; lastModified: number }>;
  reads: string[];
  pdfWorkerCalls: number;
  notifierCalls: number;
  zipOpens: string[];
}

function installEnvironment(options: {
  attachments: Record<number, any>;
  files?: Record<string, string>;
  stats?: Record<string, { size: number; lastModified: number }>;
  pdfText?: { text: string; extractedPages: number };
}): Environment {
  const g = globalThis as any;
  const environment: Environment = {
    files: new Map(Object.entries(options.files || {})),
    stats: new Map(Object.entries(options.stats || {})),
    reads: [],
    pdfWorkerCalls: 0,
    notifierCalls: 0,
    zipOpens: [],
  };
  g.ztoolkit = { log: () => undefined };
  g.PathUtils = {
    join: (...parts: string[]) => parts.join("/").replace(/\/{2,}/g, "/"),
    parent: (path: string) => path.slice(0, path.lastIndexOf("/")) || "/",
  };
  g.IOUtils = {
    exists: async (path: string) => environment.files.has(path),
    read: async (path: string) => {
      environment.reads.push(path);
      const text = environment.files.get(path);
      if (text === undefined)
        throw Object.assign(new Error("missing"), { name: "NotFoundError" });
      return new TextEncoder().encode(text);
    },
    stat: async (path: string) => {
      const stat = environment.stats.get(path);
      if (!stat)
        throw Object.assign(new Error("missing"), { name: "NotFoundError" });
      return stat;
    },
  };
  g.Zotero = {
    DataDirectory: { dir: "/data" },
    Items: { get: (id: number) => options.attachments[id] },
    Prefs: { get: () => false },
    PDFWorker: {
      getFullText: async () => {
        environment.pdfWorkerCalls++;
        if (!options.pdfText) throw new Error("PDF worker unavailable");
        return options.pdfText;
      },
    },
    Notifier: {
      trigger: () => {
        environment.notifierCalls++;
      },
    },
    File: { pathToFile: (path: string) => path },
  };
  g.Components = {
    classes: {
      "@mozilla.org/libjar/zip-reader;1": {
        createInstance: () => ({
          open: (path: string) => environment.zipOpens.push(path),
          findEntries: () => {
            const names = ["cache/full.md", "cache/manifest.json"];
            let index = 0;
            return {
              hasMore: () => index < names.length,
              getNext: () => names[index++],
            };
          },
          getInputStream: (name: string) => {
            const text = environment.files.get(`/zip/${name}`) || "";
            return {
              available: () => text.length,
              text,
              close: () => undefined,
            };
          },
          close: () => undefined,
        }),
      },
    },
    interfaces: { nsIZipReader: {} },
  };
  g.ChromeUtils = {
    importESModule: () => ({
      NetUtil: {
        readInputStreamToString: (stream: any) => stream.text,
      },
    }),
  };
  return environment;
}

function pdf(id = 11) {
  return {
    id,
    attachmentContentType: "application/pdf",
    attachmentFilename: "paper.pdf",
    getField: () => "paper.pdf",
    getFilePathAsync: async () => "/data/paper.pdf",
  };
}

function item(attachmentIds: number[]) {
  return {
    libraryID: 1,
    id: 7,
    key: "PAPER",
    getAttachments: () => attachmentIds,
    getField: (field: string) =>
      field === "title" ? "Paper" : field === "abstractNote" ? "摘要" : "",
  } as unknown as Zotero.Item;
}

describe("PKO paper body fallbacks", function () {
  const g = globalThis as any;
  let original: Record<string, unknown>;

  beforeEach(function () {
    original = Object.fromEntries(
      [
        "Zotero",
        "ztoolkit",
        "PathUtils",
        "IOUtils",
        "Components",
        "ChromeUtils",
      ].map((key) => [key, g[key]]),
    );
  });

  afterEach(function () {
    for (const [key, value] of Object.entries(original)) {
      if (value === undefined) delete g[key];
      else g[key] = value;
    }
  });

  it("reads the PDF, Markdown and manifest cache without writing or queueing", async function () {
    const markdown = "# 摘要\n缓存正文";
    const manifest = JSON.stringify({
      structure: { version: 3 },
      totalChars: markdown.length,
      sections: [
        {
          sectionId: "s0",
          heading: "摘要",
          path: "摘要",
          level: 1,
          charStart: 0,
          charEnd: markdown.length,
          figures: [],
          tables: [],
          equationCount: 0,
        },
      ],
    });
    const environment = installEnvironment({
      attachments: { 11: pdf() },
      files: {
        "/data/llm-for-zotero-mineru/11/full.md": markdown,
        "/data/llm-for-zotero-mineru/11/manifest.json": manifest,
      },
      stats: {
        "/data/paper.pdf": { size: 10, lastModified: 20 },
        "/data/llm-for-zotero-mineru/11/full.md": {
          size: 30,
          lastModified: 40,
        },
        "/data/llm-for-zotero-mineru/11/manifest.json": {
          size: 50,
          lastModified: 60,
        },
      },
    });
    const source = await ingestPaper(item([11]));
    expect(source.source).to.include({
      kind: "mineru-cache",
      attachmentId: 11,
      fullMdPath: "/data/llm-for-zotero-mineru/11/full.md",
      manifestPath: "/data/llm-for-zotero-mineru/11/manifest.json",
    });
    expect(source.sourceMode).to.equal("mineru");
    expect(source.parseQueued).to.equal(false);
    expect(environment.reads).to.have.members([
      "/data/llm-for-zotero-mineru/11/full.md",
      "/data/llm-for-zotero-mineru/11/manifest.json",
    ]);
    expect(environment.pdfWorkerCalls).to.equal(0);
    expect(environment.notifierCalls).to.equal(0);
    expect(g.IOUtils).not.to.have.property("write");
    expect(g.IOUtils).not.to.have.property("writeUTF8");
  });

  it("falls back to a MinerU ZIP attachment without touching the PDF worker", async function () {
    const markdown = "# 摘要\nZIP 正文";
    const manifest = JSON.stringify({
      structure: { version: 3 },
      totalChars: markdown.length,
      sections: [],
    });
    const environment = installEnvironment({
      attachments: {
        11: pdf(),
        12: {
          id: 12,
          attachmentFilename: "LLM-for-Zotero-MinerU-cache-PAPER.zip",
          getField: () => "[LLM for Zotero] MinerU cache",
          getFilePathAsync: async () => "/data/cache.zip",
        },
      },
      files: {
        "/zip/cache/full.md": markdown,
        "/zip/cache/manifest.json": manifest,
      },
    });
    const body = await readPaperBody(item([11, 12]), {
      includeManifest: true,
      convert: false,
    });
    expect(body).to.include({
      kind: "mineru-package",
      text: markdown,
      manifestText: manifest,
      zipAttachmentId: 12,
      attachmentId: 11,
    });
    expect(environment.zipOpens).to.deep.equal([
      "/data/cache.zip",
      "/data/cache.zip",
    ]);
    expect(environment.pdfWorkerCalls).to.equal(0);
    expect(environment.notifierCalls).to.equal(0);
  });

  it("falls back to the PDF worker and never queues without the host plugin", async function () {
    const environment = installEnvironment({
      attachments: { 11: pdf() },
      stats: { "/data/paper.pdf": { size: 10, lastModified: 20 } },
      pdfText: { text: "PDF worker text", extractedPages: 3 },
    });
    const source = await ingestPaper(item([11]));
    expect(source.source.kind).to.equal("pdf-worker");
    expect(source.totalPages).to.equal(3);
    expect(source.markdown).to.equal("PDF worker text");
    expect(source.parseQueued).to.equal(false);
    expect(environment.pdfWorkerCalls).to.equal(1);
    expect(environment.notifierCalls).to.equal(0);
    expect(g.Zotero.LLMForZotero).to.equal(undefined);
  });
});
