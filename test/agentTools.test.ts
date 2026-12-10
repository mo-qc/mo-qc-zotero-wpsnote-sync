import { expect } from "chai";
import {
  registerAgentTools,
  unregisterAgentTools,
  TOOL_DEFS,
} from "../src/modules/agentTools";

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((r) => {
    resolve = r;
  });
  return { promise, resolve };
}

const tickAsync = () => new Promise((r) => setTimeout(r, 0));

describe("agent tool registration lifecycle", function () {
  const g = globalThis as any;
  let hadZotero = false;
  let originalZotero: any;
  let hadZtoolkit = false;
  let originalZtoolkit: any;

  beforeEach(function () {
    hadZotero = "Zotero" in g;
    originalZotero = g.Zotero;
    hadZtoolkit = "ztoolkit" in g;
    originalZtoolkit = g.ztoolkit;
    g.ztoolkit = { log: () => {} };
  });

  afterEach(function () {
    unregisterAgentTools();
    if (hadZotero) g.Zotero = originalZotero;
    else delete g.Zotero;
    if (hadZtoolkit) g.ztoolkit = originalZtoolkit;
    else delete g.ztoolkit;
  });

  function installHost(
    listTools: () => Promise<unknown>,
    registered: string[],
  ) {
    g.Zotero = {
      LLMForZotero: {
        api: {
          agent: {
            registerTool: (def: any) => {
              registered.push(def.spec.name);
            },
            unregisterTool: () => {},
            listTools,
          },
        },
      },
      Libraries: { userLibraryID: 1 },
    };
  }

  it("registers analysis preview with paired host review hooks", function () {
    const tool = TOOL_DEFS.find(
      (entry) => entry.spec.name === "wps_analyze_item",
    );
    const commit = TOOL_DEFS.find(
      (entry) => entry.spec.name === "wps_commit_analysis",
    );
    expect(tool?.createResultReviewAction).to.be.a("function");
    expect(tool?.resolveResultReview).to.be.a("function");
    expect(commit?.createResultReviewAction).to.equal(undefined);
    expect(
      commit?.validate({ previewId: "pv_test", approvedByUser: false }).ok,
    ).to.equal(false);
    expect(
      commit?.validate({ previewId: "pv_test", approvedByUser: true }).ok,
    ).to.equal(true);
  });

  it("does not re-register after shutdown while a listing is in flight", async function () {
    const pending = deferred<unknown>();
    const registered: string[] = [];
    installHost(() => pending.promise, registered);

    registerAgentTools();
    await tickAsync(); // tick 进入 await listTools()
    unregisterAgentTools(); // 插件关闭
    pending.resolve([]); // 对方此刻才返回「一个工具都没有」

    await tickAsync();
    await tickAsync();
    expect(registered).to.deep.equal([]);
  });

  it("passes both result-review hooks to the host tool contract", async function () {
    const registered: any[] = [];
    const names: string[] = [];
    installHost(async () => names.map((name) => ({ name })), names);
    (g.Zotero.LLMForZotero.api.agent as any).registerTool = (def: any) => {
      names.push(def.spec.name);
      registered.push(def);
    };

    registerAgentTools();
    await tickAsync();
    await tickAsync();

    const analyze = registered.find(
      (entry) => entry.spec.name === "wps_analyze_item",
    );
    expect(analyze?.createResultReviewAction).to.be.a("function");
    expect(analyze?.resolveResultReview).to.be.a("function");
  });

  it("still registers missing tools while the plugin is alive", async function () {
    const registered: string[] = [];
    installHost(async () => registered.map((name) => ({ name })), registered);

    registerAgentTools();
    await tickAsync();
    await tickAsync();

    expect(registered).to.include("wps_sync_status");
    expect(registered).to.include("wps_sync_item");
  });
});
