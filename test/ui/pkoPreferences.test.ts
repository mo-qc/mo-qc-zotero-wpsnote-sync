import { expect } from "chai";
import { parsePkoNumber } from "../../src/modules/ui/pkoPreferences";

describe("PKO numeric preferences", function () {
  it("allows only zero or intervals from 30 to 3600 seconds", function () {
    for (const n of [0, 30, 120, 3600]) {
      expect(parsePkoNumber("reauthorPollSeconds", String(n))).to.equal(n);
    }
    for (const value of ["", " ", "29", "3601", "30.5", "0x20", "NaN"]) {
      expect(parsePkoNumber("reauthorPollSeconds", value)).to.be.undefined;
    }
  });

  it("enforces layout thresholds and nonnegative integer retention", function () {
    for (const n of [50, 1000]) {
      expect(parsePkoNumber("craftSubpageThreshold", String(n))).to.equal(n);
    }
    for (const value of ["49", "1001", "50.5"]) {
      expect(parsePkoNumber("craftSubpageThreshold", value)).to.be.undefined;
    }
    expect(parsePkoNumber("candidateRetentionDays", "0")).to.equal(0);
    for (const value of ["-1", "1.5", "2147483648"]) {
      expect(parsePkoNumber("candidateRetentionDays", value)).to.be.undefined;
    }
  });
});
