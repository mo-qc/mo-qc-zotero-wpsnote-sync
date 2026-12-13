import { strict as assert } from "node:assert";
import * as profiles from "../../src/modules/pko/layout/profile";

describe("presentation profile", function () {
  it("uses the native palette for an empty preference and rejects malformed overrides", function () {
    const parse = Reflect.get(profiles, "parsePresentationProfile");
    assert.deepEqual(
      parse("").palette,
      profiles.defaultPresentationProfile.palette,
    );
    assert.equal(parse("{"), null);
    assert.equal(
      parse('{"unknown":{"color":"#123456","colorDark":"#abcdef"}}'),
      null,
    );
  });

  it("accepts paired overrides and rejects partial or unsafe palettes", function () {
    const parse = Reflect.get(profiles, "parsePresentationProfile");
    assert.equal(typeof parse, "function");
    assert.deepEqual(
      parse('{"title":{"color":"#123456","colorDark":"#abcdef"}}').palette
        .title,
      ["#123456", "#abcdef"],
    );
    assert.deepEqual(
      parse('{"title":{"color":"#123456","colorDark":"#abcdef"}}').palette
        .notes,
      ["#fef3c7", "#78350f"],
    );
    assert.equal(parse('{"title":{"color":"#123456"}}'), null);
    assert.equal(
      parse('{"title":{"color":"red","colorDark":"#abcdef"}}'),
      null,
    );
  });
});
