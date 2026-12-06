import { expect } from "chai";
import {
  encryptString,
  decryptString,
  generateAccessToken,
} from "../src/utils/secret";

describe("secret", function () {
  it("encrypts and decrypts API keys / tokens", function () {
    const original = "note_4fb41f44b4f0a0e782647fef87a452b3";
    const encrypted = encryptString(original);
    expect(encrypted).to.not.equal(original);
    expect(decryptString(encrypted)).to.equal(original);
  });

  it("returns null for invalid base64", function () {
    expect(decryptString("not-valid-base64!!!")).to.be.null;
  });

  it("generates 64-char hex access tokens that differ per call", function () {
    const a = generateAccessToken();
    const b = generateAccessToken();
    expect(a).to.match(/^[0-9a-f]{64}$/);
    expect(b).to.match(/^[0-9a-f]{64}$/);
    expect(a).to.not.equal(b);
  });

  it("prefixes new encryptions with the encoding version", function () {
    expect(encryptString("token-1")).to.match(/^obf:v1:/);
  });

  it("still decodes values written before the prefix existed", function () {
    const original = "note_4fb41f44b4f0a0e782647fef87a452b3";
    const legacy = encryptString(original).replace(/^obf:v1:/, "");
    expect(decryptString(legacy)).to.equal(original);
  });

  it("no longer mangles base64-looking plaintext keys", function () {
    // 旧实现会对它们直接 XOR 并返回乱码；现在返回 null，由调用方按明文使用
    expect(decryptString("abcdefgh")).to.equal(null);
    expect(decryptString("aabbccdd")).to.equal(null);
    expect(decryptString("note1234")).to.equal(null);
  });
});
