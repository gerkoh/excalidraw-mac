// How strong the tests are: Stryker breaks the code in small ways ("mutants") and runs the
// tests that reach each break. `npm run test:strength` reads its report (scripts/strength.mjs).
//
// disableBail runs every test that reaches a mutant, not only the first that fails: that is
// what shows which tests catch something no other test does.
const only = process.env.STRENGTH_FILES?.split(",").filter(Boolean);
// What an earlier run found, when it is kept (the Strength workflow keeps it between runs):
// only the mutants and tests that changed since are run again.
const earlier = process.env.STRENGTH_INCREMENTAL;

export default {
  testRunner: "vitest",
  vitest: { configFile: "vitest.config.mjs" },
  mutate: only ?? ["shared/tableRows.mjs", "excalidraw-app/src/assistant/sceneOps.js"],
  disableBail: true,
  coverageAnalysis: "perTest",
  reporters: ["json", "progress"],
  jsonReporter: { fileName: process.env.STRENGTH_REPORT ?? "reports/strength/mutation.json" },
  tempDirName: process.env.STRENGTH_TMP ?? ".stryker-tmp",
  ignorePatterns: [
    "dist",
    "docs",
    "reports",
    "excalidraw-app/dist",
    "mcp/dist",
    "excalidraw-app/node_modules",
  ],
  timeoutMS: 20000,
  ...(earlier && { incremental: true, incrementalFile: earlier }),
};
