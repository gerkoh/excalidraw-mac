// Which source files to measure (see scripts/strength.mjs), as the JSON list the Strength
// workflow makes its jobs from: [{ file, slug }].
//
//   node scripts/strengthFiles.mjs a.js b.js       the files named
//   node scripts/strengthFiles.mjs --changed main  what changed since `main`: source files,
//                                                  and the source beside a changed test
//   node scripts/strengthFiles.mjs --all           every source file
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import { fileURLToPath } from "node:url";

const SOURCE =
  /^(shared\/.+\.mjs|mcp\/.+\.cjs|electron\/.+\.js|excalidraw-app\/src\/.+\.jsx?|main\.js|preload\.js)$/;
const NOT_SOURCE = /\.test\.|\.config\.|^excalidraw-app\/src\/test\//;
// Source that isn't measured, and why:
//   mathjaxEngine.js   with Stryker's bookkeeping written into it the file no longer parses,
//                      so even the unbroken code fails its tests
//   imageInsert.js     one of its breaks ends the test process itself, and the run with it
//   main.js, tools.cjs nearly all of each runs once as the file loads (the app's wiring, the
//                      tools' schemas), so every break needs the whole suite run again:
//                      neither finished in 45 minutes
const UNMEASURABLE = new Set([
  "excalidraw-app/src/math/mathjaxEngine.js",
  "excalidraw-app/src/assistant/imageInsert.js",
  "main.js",
  "mcp/tools.cjs",
]);
const TEST = /\.test\.(js|jsx)$/;

export const isSource = (file) =>
  SOURCE.test(file) && !NOT_SOURCE.test(file) && !UNMEASURABLE.has(file);

// The source a test file is for: the file beside it with the same name.
export const sourceOf = (testFile, exists = fs.existsSync) =>
  ["js", "jsx", "mjs", "cjs"]
    .map((ending) => testFile.replace(TEST, `.${ending}`))
    .find((candidate) => exists(candidate)) ?? null;

export const choose = (files, exists = fs.existsSync) => {
  const chosen = new Set();
  for (const file of files) {
    if (TEST.test(file)) {
      const source = sourceOf(file, exists);
      if (source && isSource(source)) chosen.add(source);
    } else if (isSource(file) && exists(file)) chosen.add(file);
  }
  return [...chosen].sort().map((file) => ({ file, slug: file.replace(/[^\w.-]+/g, "_") }));
};

const git = (...args) =>
  execFileSync("git", args, { encoding: "utf8" }).split("\n").filter(Boolean);

const main = () => {
  const args = process.argv.slice(2);
  let files;
  if (args[0] === "--all") files = git("ls-files");
  else if (args[0] === "--changed")
    files = git("diff", "--name-only", `${args[1] ?? "main"}...HEAD`);
  else files = args.flatMap((arg) => arg.split(/[\s,]+/)).filter(Boolean);
  console.log(JSON.stringify(choose(files)));
};

if (process.argv[1] === fileURLToPath(import.meta.url)) main();
