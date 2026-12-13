import { expect } from "chai";
import { runAnalysis } from "../src/modules/analysis/runner";

describe("analysis Agent contract", function () {
  it("sends only allowed fields and applies rollback without granting writes", async function () {
    const globals = globalThis as any;
    const previous = globals.Zotero;
    let request: any;
    const decisions: unknown[][] = [];
    globals.Zotero = {
      ...previous,
      getMainWindow: () => ({}),
      LLMForZotero: {
        api: {
          agent: {
            runTurn: async (req: unknown, emit: (e: unknown) => void) => {
              request = req;
              emit({ type: "message_delta", text: "draftX" });
              emit({ type: "message_rollback", length: 1, text: "!" });
              emit({
                type: "confirmation_required",
                requestId: 7,
                action: { toolName: "wps_sync_item" },
              });
              emit({
                type: "usage",
                inputTokens: 25,
                contextWindow: "invalid",
              });
              emit({
                type: "final",
                text: " \n",
                quoteCitations: [{ id: "Q_1" }],
                webSourceAnchors: [{ id: "W_1", sources: [] }],
              });
              return { text: "duplicate" };
            },
            resolveConfirmation: (...args: unknown[]) => decisions.push(args),
          },
        },
      },
    };
    try {
      const item = {
        id: 21,
        libraryID: 1,
        getField: () => "",
        getAttachments: () => [],
      } as unknown as Zotero.Item;
      const result = await runAnalysis(item, {
        id: "test",
        name: "test",
        content: "Review {{body}}",
        mode: "agent",
      });
      expect(request).to.have.keys("conversationKey", "mode", "userText");
      expect(request.conversationKey).to.be.a("number");
      expect(request.userText.trim()).to.equal("Review");
      expect(result.markdown).to.equal("draft!");
      expect(result.usage).to.deep.equal({ inputTokens: 25 });
      expect(result.quotes).to.deep.equal([{ id: "Q_1" }]);
      expect(result.webSourceAnchors).to.deep.equal([
        { id: "W_1", sources: [] },
      ]);
      expect(decisions).to.deep.equal([[7, false]]);
    } finally {
      globals.Zotero = previous;
    }
  });

  it("adds only the active model and base when host inheritance lacks tool support", async function () {
    const globals = globalThis as any;
    const previous = globals.Zotero;
    let request: any;
    const capabilities: boolean[] = [];
    const groups = JSON.stringify([
      {
        apiBase: "https://provider.invalid/v1",
        apiKey: "test-secret",
        authMode: "api_key",
        providerProtocol: "openai_chat_compat",
        models: [{ id: "active-entry", model: "active-model" }],
      },
    ]);
    globals.Zotero = {
      ...previous,
      Prefs: {
        get: (key: string) =>
          key.endsWith("modelProviderGroups")
            ? groups
            : key.endsWith("lastUsedModelEntryId")
              ? "active-entry"
              : undefined,
      },
      getMainWindow: () => ({}),
      LLMForZotero: {
        api: {
          agent: {
            getCapabilities: async (req: any) => {
              const supported = typeof req.apiBase === "string";
              capabilities.push(supported);
              return { toolCalls: supported };
            },
            runTurn: async (req: unknown, emit: (e: unknown) => void) => {
              request = req;
              emit({ type: "message_delta", text: "done" });
              emit({
                type: "usage",
                inputTokens: -1,
                contextWindow: "invalid",
              });
              return { text: "done", quoteCitations: [{ id: "Q_1" }] };
            },
          },
        },
      },
    };
    try {
      const item = {
        id: 21,
        libraryID: 1,
        getField: () => "",
        getAttachments: () => [],
      } as unknown as Zotero.Item;
      const result = await runAnalysis(
        item,
        { id: "test", name: "test", content: "Review", mode: "agent" },
        { skillId: "evidence-based-qa" },
      );
      expect(request.forcedSkillIds).to.deep.equal(["evidence-based-qa"]);
      expect(capabilities).to.deep.equal([false, true]);
      expect(request).to.include({
        model: "active-model",
        apiBase: "https://provider.invalid/v1",
        apiKey: "test-secret",
        authMode: "api_key",
        providerProtocol: "openai_chat_compat",
      });
      expect(result.markdown).to.equal("done");
      expect(result.usage).to.equal(undefined);
      expect(result.quotes).to.deep.equal([{ id: "Q_1" }]);
    } finally {
      globals.Zotero = previous;
    }
  });

  it("returns cancellation before accessing Zotero or dispatching a request", async function () {
    const controller = new AbortController();
    controller.abort();
    const item = new Proxy(
      {},
      {
        get() {
          throw new Error("unexpected item access");
        },
      },
    ) as Zotero.Item;
    for (const mode of ["agent", "single"] as const) {
      const result = await runAnalysis(
        item,
        { id: "test", name: "test", content: "Review", mode },
        { signal: controller.signal },
      );
      expect(result.ok).to.equal(false);
      expect(result.error).to.equal("Analysis cancelled");
    }
  });
});
