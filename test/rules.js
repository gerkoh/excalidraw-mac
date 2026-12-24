import fc from "fast-check";
import { it } from "vitest";

// One test for a rule that must hold for every input, tried on a few hundred inputs made
// from the same seed each run: the same inputs every time, so a failure can be run again.
// Use it where a behaviour can be said as a rule (what is written can be read back; the
// pages of a list are the list). A failure prints the smallest input that breaks the rule.
//
//   rule("pages are the list, cut up", [fc.nat(200), fc.integer({ min: 1, max: 100 })], (n, k) => …)
export const SEED = 20261224;
export const rule = (name, arbitraries, holds, { runs = 200 } = {}) =>
  it(`${name} (a rule, ${runs} inputs)`, () => {
    fc.assert(fc.property(...arbitraries, holds), { seed: SEED, numRuns: runs });
  });

export { fc };
