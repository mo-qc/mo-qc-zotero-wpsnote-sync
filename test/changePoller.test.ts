import { expect } from "chai";
import { pollOnce } from "../src/modules/changePoller";
import { getAllMappings } from "../src/modules/syncMapping";
import { installTestGlobals, type TestGlobals } from "./testGlobals";

describe("changePoller read-only detection", function () {
  let globals: TestGlobals;

  afterEach(function () {
    globals?.restore();
  });

  it("keeps mappings and extra untouched for external read-only calls", async function () {
    globals = installTestGlobals({
      prefs: {
        mcpInterfaceType: "cloud",
        wpsMcpEndpoint: "http://127.0.0.1:0/mcp",
        // 非 Base64 字符，走明文回退，避开混淆解码
        wpsMcpApiKey: "test-key",
        syncMapping: JSON.stringify({
          GONEKEY1: {
            noteId: "note-1",
            lastSuccess: true,
            noteModified: "1700000000000",
          },
        }),
      },
      zotero: {
        // 条目已不存在：交互轮询会清掉这条孤儿映射
        Items: { getByLibraryAndKey: () => undefined },
        HTTP: {
          request: async () => {
            throw new Error("offline in test");
          },
        },
      },
    });

    await pollOnce({ interactive: false });
    expect(Object.keys(getAllMappings())).to.include("1:GONEKEY1");

    // 同一数据下，后台交互轮询才允许清理孤儿映射
    await pollOnce();
    expect(Object.keys(getAllMappings())).to.not.include("1:GONEKEY1");
  });
});
