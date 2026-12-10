import { expect } from "chai";
import { resolveModelConfigFromGroups } from "../src/modules/analysis/modelConfig";

describe("analysis model config selection", function () {
  const groups = [
    {
      id: "provider-a",
      apiBase: "https://provider.invalid/v1",
      apiKey: "secret",
      models: [{ id: "model-a", model: "model-a" }],
    },
  ];

  it("treats the sole configured model as a deterministic selection", function () {
    const config = resolveModelConfigFromGroups(JSON.stringify(groups), null);
    expect(config?.model).to.equal("model-a");
    expect(config?.usedFallback).to.equal(undefined);
  });

  it("keeps fallback marked when multiple models exist without a selection", function () {
    const multiple = [
      {
        ...groups[0],
        models: [...groups[0].models, { id: "model-b", model: "model-b" }],
      },
    ];
    const config = resolveModelConfigFromGroups(JSON.stringify(multiple), null);
    expect(config?.usedFallback).to.equal(true);
  });

  it("uses the explicitly selected model when multiple choices exist", function () {
    const multiple = [
      {
        ...groups[0],
        models: [...groups[0].models, { id: "model-b", model: "model-b" }],
      },
    ];
    const config = resolveModelConfigFromGroups(
      JSON.stringify(multiple),
      "model-b",
    );
    expect(config?.model).to.equal("model-b");
    expect(config?.usedFallback).to.equal(undefined);
  });
});
