// How strong the tests are: Stryker breaks the code in small ways ("mutants") and runs the
// tests that reach each break. `npm run test:strength` reads its report (scripts/strength.mjs).
//
// disableBail runs every test that reaches a mutant, not only the first that fails: that is
// what shows which tests catch something no other test does.
const only = process.env.STRENGTH_FILES?.split(",").filter(Boolean);
// What an earlier run found, when it is kept (the Strength workflow keeps it between runs):
// only the mutants and tests that changed since are run again.
const earlier = process.env.STRENGTH_INCREMENTAL;

const mutate = only ?? ["shared/tableRows.mjs", "excalidraw-app/src/assistant/sceneOps.js"];
// The main-process and bridge files are CommonJS, and their tests load them with require():
// Vitest can't tell from its own imports which tests go with them, so every test is run once
// to see which reach the file. For the rest, only the tests that import the file are run.
const loadedByRequire = mutate.some((file) =>
  /^(electron\/|mcp\/|main\.js$|preload\.js$)/.test(file),
);

// Nearly all of the tools file runs once as it loads (every tool's schema). A break there can
// only be seen by running every test again, which did not finish in 45 minutes: those breaks
// are left out, and what the tests call is measured (33 seconds).
const mostlyLoadTime = mutate.includes("mcp/tools.cjs");

export default {
  testRunner: "vitest",
  vitest: { configFile: "vitest.config.mjs", related: !loadedByRequire },
  // a file no test reaches is not a failure: the report says so
  allowEmpty: true,
  ignoreStatic: mostlyLoadTime,
  mutate,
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
