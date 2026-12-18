// Packages the built app (npm run build first) for this Mac:
//   dist/mac-<arch>/excalidraw-mac.app
//   dist/excalidraw-mac-<version>-<arch>.dmg
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { FuseV1Options, FuseVersion, flipFuses } from "@electron/fuses";
import { packager } from "@electron/packager";

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const fromRoot = (...parts) => path.join(repoRoot, ...parts);
const pkg = JSON.parse(fs.readFileSync(fromRoot("package.json"), "utf8"));
const arch = process.arch;
const distDir = fromRoot("dist");
const bridge = fromRoot("mcp/dist/excalidraw-mac-mcp.cjs");

// --- What goes into app.asar ---

const FILES = ["/package.json", "/main.js", "/preload.js", "/excalidraw-app/icon.png"];
const FOLDERS = ["/electron", "/shared", "/excalidraw-app/dist", "/node_modules"];

// An allowlist, so a stray file in the project is never shipped. `name` is the path from the
// project root ("" for the root itself). Packager drops devDependencies on its own.
const isShipped = (name) => {
  if (name === "" || name === "/excalidraw-app" || FILES.includes(name)) return true;
  if (name.startsWith("/node_modules/.")) return false;
  if (!name.startsWith("/node_modules/") && /\.test\.js$/.test(name)) return false;
  return FOLDERS.some((folder) => name === folder || name.startsWith(`${folder}/`));
};

// --- Info.plist: the files the app opens ---

const extendInfo = {
  CFBundleDocumentTypes: [
    {
      CFBundleTypeName: "Excalidraw Drawing",
      CFBundleTypeExtensions: ["excalidraw"],
      CFBundleTypeRole: "Editor",
      LSHandlerRank: "Owner",
      LSItemContentTypes: ["com.geraldkoh.excalidraw"],
    },
    {
      CFBundleTypeName: "Image with an Excalidraw drawing",
      CFBundleTypeRole: "Viewer",
      LSHandlerRank: "Alternate",
      LSItemContentTypes: ["public.png", "public.svg-image"],
    },
  ],
  UTExportedTypeDeclarations: [
    {
      UTTypeIdentifier: "com.geraldkoh.excalidraw",
      UTTypeDescription: "Excalidraw Drawing",
      UTTypeConformsTo: ["public.json", "public.data"],
      UTTypeTagSpecification: { "public.filename-extension": ["excalidraw"] },
    },
  ],
};

// --- Steps ---

const run = (command, args) =>
  execFileSync(command, args, { stdio: ["ignore", "ignore", "inherit"] });

const makeIcon = (work) => {
  const iconset = path.join(work, "icon.iconset");
  fs.mkdirSync(iconset);
  for (const size of [16, 32, 128, 256, 512]) {
    for (const scale of [1, 2]) {
      const pixels = String(size * scale);
      const file = `icon_${size}x${size}${scale === 2 ? "@2x" : ""}.png`;
      run("sips", [
        "-z",
        pixels,
        pixels,
        fromRoot("excalidraw-app/icon.png"),
        "--out",
        path.join(iconset, file),
      ]);
    }
  }
  const icon = path.join(work, "icon.icns");
  run("iconutil", ["-c", "icns", iconset, "-o", icon]);
  return icon;
};

const makeApp = async (work) => {
  // an extra resource keeps its own name, so the bridge goes in through a folder called mcp
  const mcpFolder = path.join(work, "mcp");
  fs.mkdirSync(mcpFolder);
  fs.copyFileSync(bridge, path.join(mcpFolder, path.basename(bridge)));

  const [output] = await packager({
    dir: repoRoot,
    out: path.join(work, "out"),
    name: pkg.name,
    platform: "darwin",
    arch,
    electronVersion: JSON.parse(fs.readFileSync(fromRoot("node_modules/electron/package.json")))
      .version,
    appBundleId: "com.geraldkoh.excalidrawmac",
    appCategoryType: "public.app-category.developer-tools",
    appCopyright: `Copyright © ${new Date().getFullYear()} ${pkg.author}`,
    icon: makeIcon(work),
    asar: true,
    ignore: (name) => !isShipped(name),
    extraResource: [fromRoot("config.json"), mcpFolder],
    extendInfo,
    protocols: [{ name: "Excalidraw Library Install", schemes: ["excalidraw-mac"] }],
    quiet: true,
  });

  const appPath = path.join(distDir, `mac-${arch}`, `${pkg.name}.app`);
  fs.rmSync(distDir, { recursive: true, force: true });
  fs.mkdirSync(path.dirname(appPath), { recursive: true });
  // cp -c clones on APFS, and keeps the symlinks inside Electron's frameworks
  run("cp", ["-cR", path.join(output, `${pkg.name}.app`), appPath]);
  return appPath;
};

// Electron features switched off in the binary itself, so they can't be turned on from outside.
// strictlyRequireAllFuses fails the build when a new Electron adds one, so it gets a decision.
const setFuses = (appPath) =>
  flipFuses(appPath, {
    version: FuseVersion.V1,
    strictlyRequireAllFuses: true,
    // changing the binary breaks its ad-hoc signature, and Apple Silicon won't run it without one
    resetAdHocDarwinSignature: true,
    // the MCP bridge runs on the app's own binary in Node mode (electron/mcpConnect.js)
    [FuseV1Options.RunAsNode]: true,
    [FuseV1Options.EnableNodeOptionsEnvironmentVariable]: false,
    [FuseV1Options.EnableNodeCliInspectArguments]: false,
    // only run the code that was packaged: a changed app.asar doesn't start
    [FuseV1Options.EnableEmbeddedAsarIntegrityValidation]: true,
    [FuseV1Options.OnlyLoadAppFromAsar]: true,
    // the page comes from its own scheme (electron/appProtocol.js)
    [FuseV1Options.GrantFileProtocolExtraPrivileges]: false,
    // the app keeps no cookies, and this would ask for Keychain access
    [FuseV1Options.EnableCookieEncryption]: false,
    [FuseV1Options.LoadBrowserProcessSpecificV8Snapshot]: false,
    [FuseV1Options.WasmTrapHandlers]: true,
  });

// The app next to a link to /Applications, to drag it onto
const makeDmg = (work, appPath) => {
  const volume = path.join(work, "volume");
  fs.mkdirSync(volume);
  run("cp", ["-cR", appPath, volume]);
  fs.symlinkSync("/Applications", path.join(volume, "Applications"));
  const dmg = path.join(distDir, `${pkg.name}-${pkg.version}-${arch}.dmg`);
  const args = ["-volname", `${pkg.name} ${pkg.version}`, "-srcfolder", volume];
  run("hdiutil", ["create", ...args, "-format", "ULFO", "-fs", "HFS+", "-ov", dmg]);
  return dmg;
};

for (const needed of [fromRoot("excalidraw-app/dist/index.html"), bridge]) {
  if (!fs.existsSync(needed)) {
    console.error(`${path.relative(repoRoot, needed)} is missing: run \`npm run build\` first.`);
    process.exit(1);
  }
}
const work = fs.mkdtempSync(path.join(os.tmpdir(), "excalidraw-mac-package-"));
try {
  const appPath = await makeApp(work);
  await setFuses(appPath);
  console.log(`app: ${path.relative(repoRoot, appPath)}`);
  console.log(`dmg: ${path.relative(repoRoot, makeDmg(work, appPath))}`);
} finally {
  fs.rmSync(work, { recursive: true, force: true });
}
