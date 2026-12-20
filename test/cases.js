import { inspect } from "node:util";
import { it, vi } from "vitest";

const labelOf = (row) => inspect(row, { depth: 2, breakLength: Infinity }).slice(0, 200);

// One test for a table of cases. Every row is run, and a failure names its row and says why.
// Use it where the rows differ only in their data: `it.each` makes a test of every row, which
// counts and reports one behaviour as many.
//
// Calls made to mocks are forgotten between rows. Anything else a row leaves behind is still
// there for the next one: pass `reset` (usually what the file gives to `beforeEach`) when the
// rows change something they share.
export const cases =
  (table, { reset } = {}) =>
  (name, run) =>
    it(`${name.replace(/%[sdjo]|\$[\w.]+/g, "…")} (${table.length} cases)`, async () => {
      // as `it.each` does: a row is spread into arguments only when every row is a list
      const spread = table.every(Array.isArray);
      const failures = [];
      for (const [index, row] of table.entries()) {
        if (index > 0) {
          vi.clearAllMocks();
          await reset?.();
        }
        try {
          await (spread ? run(...row) : run(row));
        } catch (err) {
          failures.push(`${labelOf(row)}: ${err.message}`);
        }
      }
      if (failures.length > 0) {
        throw new Error(
          `${failures.length} of ${table.length} cases failed:\n${failures.join("\n")}`,
        );
      }
    });
