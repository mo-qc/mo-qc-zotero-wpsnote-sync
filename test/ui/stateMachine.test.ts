import { expect } from "chai";
import { dispatchAction, type UiState } from "../../src/modules/ui/dispatcher";

// Expected edges transcribed independently from §15.2.
const expected: Record<UiState, string> = {
  idle: "selecting ingesting candidate-review failed",
  selecting: "ingesting idle failed",
  ingesting: "structuring idle failed",
  structuring: "understanding composing idle failed",
  understanding: "composing idle failed",
  composing: "previewing idle failed",
  previewing: "awaiting-approval composing idle failed",
  "awaiting-approval": "distributing previewing idle failed",
  distributing: "reading-back done failed",
  "reading-back": "candidate-review done failed",
  "candidate-review": "composing finalizing done idle failed",
  finalizing: "distributing done failed",
  done: "idle selecting",
  failed: "idle selecting previewing",
};

const phases = Object.keys(expected) as UiState[];

describe("§15.2 transition matrix", function () {
  for (const phase of phases) {

    it(`enforces all destinations from ${phase}, including after abort`, function () {
      for (const to of phases) {
        const operation = { phase, controller: new AbortController() };
        const action = to === "distributing" ? { to, approval: {} } : { to };
        const edge = `${phase} → ${to}`;
        if (expected[phase].split(" ").includes(to)) {
          expect(dispatchAction(operation, action), edge).to.be.true;
          expect(operation.phase, edge).to.equal(to);
        } else {
          expect(() => dispatchAction(operation, action), edge).to.throw(
            "Invalid UI transition",
          );
          expect(operation.phase, edge).to.equal(phase);
        }
        const beforeAbort = operation.phase;
        operation.controller.abort();
        expect(dispatchAction(operation, action), edge).to.be.false;
        expect(operation.phase, edge).to.equal(beforeAbort);
      }
    });
  }
});
