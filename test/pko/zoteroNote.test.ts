import { strict as assert } from "node:assert";
import { readFileSync } from "node:fs";

describe("PKO Zotero preview entry", function () {
  it("keeps PKO assembly free from note writes and modal confirmation", function () {
    const source = readFileSync("src/modules/pko/zoteroNote.ts", "utf8");
    assert.doesNotMatch(
      source,
      /new Zotero\.Item|\.confirm\(|saveZoteroHtml|writeAnalysisNote/,
    );
  });
});
