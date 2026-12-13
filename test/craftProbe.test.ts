import { expect } from "chai";
import { CraftClient } from "../src/modules/craftClient";
import { syncItemCraft } from "../src/modules/craftSync";
import { probeCraftBoundary } from "../src/modules/pko/craftProbe";
import { installTestGlobals } from "./testGlobals";

const link = "https://example.invalid/api/v1";
const client = () => new CraftClient({ link, token: "fixture-token" });

describe("Craft boundary", function () {
  let originalFetch: typeof globalThis.fetch;

  beforeEach(function () {
    originalFetch = globalThis.fetch;
  });

  afterEach(function () {
    globalThis.fetch = originalFetch;
  });

  it("uses only the allowlisted GET routes and reports partial fields", async function () {
    const routes: string[] = [];
    globalThis.fetch = async (url, init) => {
      expect(init?.method).to.equal("GET");
      routes.push(String(url).slice(link.length));
      return Response.json(
        routes.length === 1 ? { space: { id: "fixture" } } : {},
      );
    };
    const result = await probeCraftBoundary(client(), "test-doc");
    expect(routes).to.deep.equal([
      "/connection",
      "/blocks?id=test-doc&maxDepth=0",
      "/internal-links?level=block",
      "/documents?location=trash",
    ]);
    expect(result).to.include({
      state: "partial",
      linkScopeOk: true,
      trashSemanticsOk: true,
      spaceId: "fixture",
    });
  });

  for (const [status, state, attempts] of [
    [401, "token_invalid", 1],
    [403, "blocked", 1],
    [429, "rate_limited", 2],
    [0, "unreachable", 1],
  ] as const) {
    it(`stops sync with E011 and zero writes on ${state}`, async function () {
      const globals = installTestGlobals({
        prefs: { craftApiLink: link, craftApiToken: "fixture-token" },
      });
      let requests = 0;
      const methods: string[] = [];
      globalThis.fetch = async (_url, init) => {
        requests++;
        methods.push(String(init?.method));
        if (!status) throw new Error("fixture-token /private/path");
        return Response.json(
          {
            code: "policy_default_denied",
            secret: "fixture-token /private/path",
          },
          { status, headers: { "Retry-After": "0" } },
        );
      };
      try {
        const item = {
          key: "FIXTURE1",
          getField: () => "",
        } as unknown as Zotero.Item;
        const result = await syncItemCraft(item);
        expect(result.errorCode).to.equal("E011");
        expect(requests).to.equal(attempts);
        expect(methods).to.deep.equal(Array(attempts).fill("GET"));
        const raw = String(
          Zotero.Prefs.get(
            "extensions.zotero.zoterowpsnotesync.craftCapability",
            true,
          ),
        );
        expect(JSON.parse(raw).state).to.equal(state);
        expect(raw)
          .not.to.include("fixture-token")
          .and.not.to.include("/private/path");
      } finally {
        globals.restore();
      }
    });
  }
});
