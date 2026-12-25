import { expect } from "chai";
import { CraftError } from "../src/modules/craftClient";

(globalThis as any).Zotero = {
  Prefs: { get: () => undefined, set: () => {} },
  log: () => {},
};
(globalThis as any).ztoolkit = { log: () => {} };
// getString 依赖 addon.data.locale：本套件不再依赖其他套件遗留的全局
(globalThis as any).addon = {
  data: {
    locale: {
      current: {
        formatMessagesSync: (msgs: Array<{ id: string }>) =>
          msgs.map(() => ({ value: null, attributes: null })),
      },
    },
  },
};

import {
  computeContentHash,
  partitionFingerprint,
  replaceDocumentContent,
} from "../src/modules/craftSync";

interface MockBlock {
  id: string;
  markdown?: string;
}

/** 可编程 mock client：记录 insert/delete 调用，fetchBlocks 返回预置块 */
function makeClient(blocks: MockBlock[]) {
  const calls = {
    inserts: [] as Array<{
      pageId: string;
      markdown: string;
      position?: { position: string; pageId?: string; siblingId?: string };
    }>,
    deletes: [] as string[][],
    fetches: 0,
  };
  const client = {
    calls,
    async fetchCompleteBlocks(docId: string) {
      return this.fetchBlocks(docId);
    },
    async fetchBlocks(_docId: string, _opts?: unknown) {
      calls.fetches++;
      return { content: blocks.map((b) => ({ ...b })) } as any;
    },
    async insertBlocks(
      pageId: string,
      markdown: string,
      position?: { position: string; pageId?: string; siblingId?: string },
    ) {
      calls.inserts.push({ pageId, markdown, position });
      const block = { id: `new-${calls.inserts.length}`, markdown };
      const index = position?.siblingId
        ? blocks.findIndex((candidate) => candidate.id === position.siblingId)
        : blocks.length;
      blocks.splice(index, 0, block);
      return { items: [block] };
    },
    async deleteBlocks(ids: string[]) {
      calls.deletes.push(ids);
      // 从预置块中移除，模拟成功删除
      for (const id of ids) {
        const i = blocks.findIndex((b) => b.id === id);
        if (i >= 0) blocks.splice(i, 1);
      }
      return { items: ids } as any;
    },
  };
  return client;
}

const MARKER_ID = "marker-1";
const MARKER_MD = "以下为我的笔记";

describe("craft partition (P0)", function () {
  describe("computeContentHash", function () {
    it("same text → same hash", function () {
      expect(computeContentHash("hello world")).to.equal(
        computeContentHash("hello world"),
      );
    });

    it("different text → different hash", function () {
      expect(computeContentHash("hello")).to.not.equal(
        computeContentHash("hello!"),
      );
      expect(computeContentHash("")).to.not.equal(computeContentHash("a"));
    });

    it("returns 16-hex fingerprint", function () {
      expect(computeContentHash("x")).to.match(/^[0-9a-f]{16}$/);
    });
  });

  describe("replaceDocumentContent (partitioned)", function () {
    for (const partial of [false, true]) {
      it(`checks Craft's remote state before falling back from a rejected PUT (partial: ${partial})`, async function () {
        const user = { id: "user", markdown: "Private note" };
        const blocks = [
          { id: "a", markdown: "Retained paragraph" },
          { id: "b", markdown: "Old paragraph" },
          { id: MARKER_ID, markdown: MARKER_MD },
          user,
        ];
        const client = {
          ...makeClient(blocks),
          async updateBlocks() {
            if (partial) blocks[1] = { id: "b", markdown: "Remote edit" };
            throw new CraftError(
              "Parser rejected PUT",
              400,
              "MARKDOWN_PARSING_ERROR",
            );
          },
        };
        const update = replaceDocumentContent(
          client as any,
          "doc",
          "Retained paragraph\n\nNew paragraph",
          MARKER_ID,
          false,
          partitionFingerprint(blocks.slice(0, 2)),
        );
        if (partial) {
          const error = await update.catch((error: unknown) => error);
          expect(error).to.have.property("code", "CRAFT_OWNERSHIP_CONFLICT");
          expect(client.calls.inserts).to.be.empty;
          expect(client.calls.deletes).to.be.empty;
        } else {
          expect((await update).markerBlockId).to.equal(MARKER_ID);
          expect(client.calls.inserts).to.have.length(1);
          expect(client.calls.deletes).to.deep.equal([["a", "b"]]);
        }
        expect(blocks.at(-1)).to.equal(user);
      });
    }

    it("with marker by id: deletes only Zotero region, inserts before marker", async function () {
      const blocks: MockBlock[] = [
        { id: "old-a", markdown: "旧正文A" },
        { id: "old-b", markdown: "旧正文B" },
        { id: MARKER_ID, markdown: MARKER_MD },
        { id: "user-note", markdown: "我手写的读后感" },
      ];
      const client = makeClient(blocks);

      const res = await replaceDocumentContent(
        client as any,
        "doc-1",
        "新正文",
        MARKER_ID,
        false,
        partitionFingerprint(
          blocks.slice(
            0,
            blocks.findIndex((b) => b.id === MARKER_ID),
          ),
        ),
      );

      // 只删了 marker 之前的块，用户笔记区与 marker 保留
      expect(client.calls.deletes).to.deep.equal([["old-a", "old-b"]]);
      expect(blocks.map((b) => b.id)).to.deep.equal([
        "new-1",
        MARKER_ID,
        "user-note",
      ]);
      // 新正文插在 marker 之前
      expect(client.calls.inserts).to.have.length(1);
      expect(client.calls.inserts[0].position).to.deep.equal({
        position: "before",
        siblingId: MARKER_ID,
      });
      expect(res.markerBlockId).to.equal(MARKER_ID);
    });

    it("does not modify the partition when approval is revoked after readback", async function () {
      const blocks = [
        { id: "managed", markdown: "Old content" },
        { id: MARKER_ID, markdown: MARKER_MD },
        { id: "user", markdown: "Handwritten" },
      ];
      const client = makeClient(blocks);
      const rejected = await replaceDocumentContent(
        client as any,
        "doc-1",
        "New content",
        MARKER_ID,
        false,
        partitionFingerprint(blocks.slice(0, 1)),
        async () => {
          throw new Error("Approval revoked");
        },
      ).catch(String);
      expect(rejected).to.equal("Error: Approval revoked");
      expect(client.calls.deletes).to.have.length(0);
      expect(client.calls.inserts).to.have.length(0);
      expect(blocks.map((block) => block.markdown)).to.deep.equal([
        "Old content",
        MARKER_MD,
        "Handwritten",
      ]);
    });

    it("does not write when the managed content is unchanged", async function () {
      const blocks = [
        { id: "managed", markdown: "# Same title" },
        { id: MARKER_ID, markdown: MARKER_MD },
        { id: "private", markdown: "Handwritten  \ntext" },
      ];
      const original = JSON.stringify(blocks);
      const client = makeClient(blocks);
      const result = await replaceDocumentContent(
        client as any,
        "doc-1",
        "# Same title",
        MARKER_ID,
        false,
        partitionFingerprint(blocks.slice(0, 1)),
      );
      expect(result.markerBlockId).to.equal(MARKER_ID);
      expect(client.calls).to.deep.equal({
        inserts: [],
        deletes: [],
        fetches: 1,
      });
      expect(JSON.stringify(blocks)).to.equal(original);
    });

    it("rejects stale marker IDs and ambiguous markers without writing", async function () {
      for (const [ids, expected] of [
        [[MARKER_ID], "stale-id"],
        [[MARKER_ID, "impostor"], MARKER_ID],
      ] as const) {
        const client = makeClient(
          ids.map((id) => ({ id, markdown: MARKER_MD })),
        );
        const error = await replaceDocumentContent(
          client as any,
          "doc-1",
          "正文",
          expected,
        ).catch((e) => e);
        expect(error.code).to.equal("CRAFT_ANCHOR_REQUIRED");
        expect(client.calls.inserts).to.be.empty;
        expect(client.calls.deletes).to.be.empty;
      }
    });

    it("preserves existing content when no anchor can be verified", async function () {
      const blocks = [{ id: "old-a", markdown: "老内容" }];
      const client = makeClient(blocks);
      for (const initialize of [false, true]) {
        const error = await replaceDocumentContent(
          client as any,
          "doc-1",
          "新正文",
          undefined,
          initialize,
        ).catch((e) => e);
        expect(error.code).to.equal("CRAFT_ANCHOR_REQUIRED");
      }
      expect(client.calls.inserts).to.be.empty;
      expect(client.calls.deletes).to.be.empty;
      expect(blocks).to.deep.equal([{ id: "old-a", markdown: "老内容" }]);
    });

    it("does not write when ownership is absent or the synchronized region was edited", async function () {
      const client = makeClient([
        { id: "old-a", markdown: "用户修改" },
        { id: MARKER_ID, markdown: MARKER_MD },
      ]);
      for (const ownership of [
        undefined,
        partitionFingerprint([{ id: "old-a", markdown: "原始正文" }]),
      ]) {
        const error = await replaceDocumentContent(
          client as any,
          "doc-1",
          "正文",
          MARKER_ID,
          false,
          ownership,
        ).catch((e) => e);
        expect(error.code).to.equal("CRAFT_OWNERSHIP_CONFLICT");
      }
      expect(client.calls.inserts).to.be.empty;
      expect(client.calls.deletes).to.be.empty;
    });

    it("replaces an edited region only after confirmation and keeps personal notes", async function () {
      const blocks = [
        { id: "old-a", markdown: "用户修改" },
        { id: MARKER_ID, markdown: MARKER_MD },
        { id: "user-note", markdown: "手写" },
      ];
      const actual = partitionFingerprint(blocks.slice(0, 1));
      const client = makeClient(blocks);
      let confirmed = 0;
      const result = await replaceDocumentContent(
        client as any,
        "doc-1",
        "新版正文",
        MARKER_ID,
        false,
        "old fingerprint",
        async (ownership) => {
          expect(ownership).to.equal(actual);
          expect(confirmed).to.equal(1);
        },
        true,
        async () => {
          confirmed++;
          return true;
        },
      );
      expect(result.markerBlockId).to.equal(MARKER_ID);
      expect(blocks.map((block) => block.markdown)).to.deep.equal([
        "新版正文",
        MARKER_MD,
        "手写",
      ]);
    });

    it("empty markdown with marker: clears Zotero region only, keeps marker", async function () {
      const blocks: MockBlock[] = [
        { id: "old-a", markdown: "旧正文" },
        { id: MARKER_ID, markdown: MARKER_MD },
        { id: "user-note", markdown: "手写" },
      ];
      const client = makeClient(blocks);

      const res = await replaceDocumentContent(
        client as any,
        "doc-1",
        "   \n  ",
        MARKER_ID,
        false,
        partitionFingerprint(
          blocks.slice(
            0,
            blocks.findIndex((b) => b.id === MARKER_ID),
          ),
        ),
      );

      expect(client.calls.inserts).to.have.length(0);
      expect(client.calls.deletes).to.deep.equal([["old-a"]]);
      expect(blocks.map((b) => b.id)).to.deep.equal([MARKER_ID, "user-note"]);
      expect(res.markerBlockId).to.equal(MARKER_ID);
    });

    it("marker at index 0: nothing to delete, still inserts before marker", async function () {
      const blocks: MockBlock[] = [
        { id: MARKER_ID, markdown: MARKER_MD },
        { id: "user-note", markdown: "手写" },
      ];
      const client = makeClient(blocks);

      const res = await replaceDocumentContent(
        client as any,
        "doc-1",
        "新正文",
        MARKER_ID,
        false,
        partitionFingerprint(
          blocks.slice(
            0,
            blocks.findIndex((b) => b.id === MARKER_ID),
          ),
        ),
      );

      expect(client.calls.deletes).to.have.length(0);
      expect(client.calls.inserts[0].position).to.deep.equal({
        position: "before",
        siblingId: MARKER_ID,
      });
      expect(res.markerBlockId).to.equal(MARKER_ID);
    });
  });
});
