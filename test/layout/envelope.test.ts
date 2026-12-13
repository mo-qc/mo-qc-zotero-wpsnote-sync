import { strict as assert } from "node:assert";
import {
  bindLayoutEnvelope,
  bindVerifiedCraftReadback,
} from "../../src/modules/pko/layout/envelope";

const blocks = [
  {
    role: "title",
    idempotencyKey: "1:X:@title:craft",
    markdown: "# Title",
    layer: "L2" as const,
  },
];
const input = {
  pkoId: "1:X",
  composeDigest: "digest",
  surface: "craft" as const,
  profileId: "native-v1",
  envelopeId: "53f03f22-ad37-475a-9d34-fc2ca6572277",
  writerTag: "wpsnote-sync",
  writtenAt: 123,
  blocks,
  synchronizedIds: ["block-title"],
  syncStart: 2,
};

describe("layout envelope binding", function () {
  it("maps only the synchronized IDs, with the envelope directly before the anchor", function () {
    const envelope = bindLayoutEnvelope(input);
    assert.deepEqual(envelope.zones, { syncStart: 2, anchor: 4, userStart: 5 });
    assert.deepEqual(envelope.blockMap, {
      [blocks[0].idempotencyKey]: "block-title",
    });
    assert.deepEqual(envelope.surfaces, ["craft"]);
  });

  it("requires matching content before the unique anchor and ignores the handwritten tail", function () {
    const request = {
      ...input,
      anchorId: "marker",
      readback: [
        { id: "header-1", markdown: "Header 1" },
        { id: "header-2", markdown: "Header 2" },
        { id: "block-title", markdown: "# Title" },
        { id: "envelope", markdown: "Envelope" },
        { id: "marker", markdown: "**✍️ 以下为我的笔记**" },
        { id: "handwritten", markdown: "# Title" },
      ],
      envelopeBlockId: "envelope",
    };
    assert.deepEqual(bindVerifiedCraftReadback(request).blockMap, {
      [blocks[0].idempotencyKey]: "block-title",
    });
    const ambiguous = request.readback.map((row) =>
      row.id === "header-1"
        ? { ...row, markdown: "**✍️ 以下为我的笔记**" }
        : row,
    );
    assert.throws(() =>
      bindVerifiedCraftReadback({ ...request, readback: ambiguous }),
    );
    const changed = request.readback.map((row) =>
      row.id === "block-title" ? { ...row, markdown: "# Different" } : row,
    );
    assert.throws(() =>
      bindVerifiedCraftReadback({ ...request, readback: changed }),
    );
    const lostMarker = request.readback.map((row) =>
      row.id === "marker"
        ? { ...row, markdown: "Not a partition marker" }
        : row,
    );
    assert.throws(() =>
      bindVerifiedCraftReadback({ ...request, readback: lostMarker }),
    );
    assert.throws(() =>
      bindVerifiedCraftReadback({ ...request, anchorId: "handwritten" }),
    );
  });

  it("rejects incomplete or ambiguous readback rather than mapping protected blocks", function () {
    assert.throws(() => bindLayoutEnvelope({ ...input, synchronizedIds: [] }));
    assert.throws(() =>
      bindLayoutEnvelope({
        ...input,
        synchronizedIds: ["block-title", "user"],
      }),
    );
    assert.throws(() =>
      bindLayoutEnvelope({
        ...input,
        blocks: [...blocks, { ...blocks[0], idempotencyKey: "1:X:b:craft" }],
        synchronizedIds: ["duplicate", "duplicate"],
      }),
    );
  });
});
