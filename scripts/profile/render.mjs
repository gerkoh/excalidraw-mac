// Turns the stand-in app's SVG into PNG or JPEG with Playwright's Chromium, run headless and
// driven over DevTools, so the playwright package itself isn't needed. One request per
// connection:  {svg, width, height, type} + "\n"  ->  {data} + "\n"
import { spawn } from "node:child_process";
import fs from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";

const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

// The newest Chromium that `npx playwright install chromium` downloaded: the headless shell
// when there is one (no window, no Dock icon), else the full browser run with --headless.
// PROFILE_CHROMIUM names another Chromium or Chrome binary to use instead.
export const findChromium = (env = process.env, home = os.homedir()) => {
  if (env.PROFILE_CHROMIUM)
    return fs.existsSync(env.PROFILE_CHROMIUM) ? env.PROFILE_CHROMIUM : null;
  const cache =
    env.PLAYWRIGHT_BROWSERS_PATH ||
    (process.platform === "darwin"
      ? path.join(home, "Library/Caches/ms-playwright")
      : path.join(home, ".cache/ms-playwright"));
  const newest = (prefix) =>
    (fs.existsSync(cache) ? fs.readdirSync(cache) : [])
      .filter((name) => name.startsWith(prefix) && /^\d+$/.test(name.slice(prefix.length)))
      .sort((a, b) => Number(b.slice(prefix.length)) - Number(a.slice(prefix.length)))
      .map((name) => path.join(cache, name));
  const binaries = [
    ...newest("chromium_headless_shell-").flatMap((dir) =>
      (fs.readdirSync(dir).filter((name) => name.startsWith("chrome-")) ?? []).flatMap((sub) => [
        path.join(dir, sub, "chrome-headless-shell"),
        path.join(dir, sub, "headless_shell"),
      ]),
    ),
    ...newest("chromium-").flatMap((dir) => [
      path.join(
        dir,
        "chrome-mac-arm64/Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing",
      ),
      path.join(
        dir,
        "chrome-mac/Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing",
      ),
      path.join(dir, "chrome-mac/Chromium.app/Contents/MacOS/Chromium"),
      path.join(dir, "chrome-linux/chrome"),
      path.join(dir, "chrome-linux64/chrome"),
    ]),
  ];
  return binaries.find((file) => fs.existsSync(file)) ?? null;
};

// A DevTools session with the browser's one page.
const attach = async (port) => {
  const targets = await (await fetch(`http://127.0.0.1:${port}/json`)).json();
  const ws = new WebSocket(targets.find((entry) => entry.type === "page").webSocketDebuggerUrl);
  await new Promise((resolve, reject) => {
    ws.onopen = resolve;
    ws.onerror = () => reject(new Error("could not attach to Chromium"));
  });
  let nextId = 1;
  const pending = new Map();
  const waiting = new Map();
  ws.onmessage = ({ data }) => {
    const { id, method, result, error } = JSON.parse(data);
    if (!id) {
      waiting.get(method)?.();
      waiting.delete(method);
      return;
    }
    const { resolve, reject } = pending.get(id);
    pending.delete(id);
    if (error) reject(new Error(error.message));
    else resolve(result);
  };
  const send = (method, params = {}) =>
    new Promise((resolve, reject) => {
      const id = nextId++;
      pending.set(id, { resolve, reject });
      ws.send(JSON.stringify({ id, method, params }));
    });
  const next = (event) => new Promise((resolve) => waiting.set(event, resolve));
  return { send, next, close: () => ws.close() };
};

// Starts Chromium and listens on `socketPath`. `dir` holds the browser's throwaway profile and
// the page being drawn. Returns the browser's pid and a `stop` that ends only what it started.
export const startRenderer = async ({ chromium, dir, socketPath }) => {
  const profile = path.join(dir, "chromium");
  fs.mkdirSync(profile, { recursive: true });
  const browser = spawn(
    chromium,
    [
      "--headless",
      "--remote-debugging-port=0",
      `--user-data-dir=${profile}`,
      "--no-first-run",
      "--no-default-browser-check",
      "--hide-scrollbars",
      "--force-device-scale-factor=1",
      "about:blank",
    ],
    { stdio: "ignore" },
  );
  let gone = null;
  browser.on("error", (err) => (gone = err.message));
  browser.on("exit", (code) => (gone ??= `exited with ${code}`));
  const portFile = path.join(profile, "DevToolsActivePort");
  const deadline = Date.now() + 20000;
  while (!fs.existsSync(portFile) || !fs.readFileSync(portFile, "utf8").includes("\n")) {
    if (gone) throw new Error(`Chromium did not start (${chromium}): ${gone}`);
    if (Date.now() > deadline) {
      browser.kill();
      throw new Error(`Chromium did not start in time (${chromium})`);
    }
    await delay(100);
  }
  const page = await attach(fs.readFileSync(portFile, "utf8").split("\n")[0]);
  await page.send("Page.enable");

  const html = path.join(dir, "page.html");
  const render = async ({ svg, width, height, type = "png" }) => {
    await page.send("Emulation.setDeviceMetricsOverride", {
      width: Math.ceil(width),
      height: Math.ceil(height),
      deviceScaleFactor: 1,
      mobile: false,
    });
    // from a file, not a data: address: a drawing with pictures in it is too long for one
    fs.writeFileSync(html, `<html><body style="margin:0;background:#fff">${svg}</body></html>`);
    const loaded = page.next("Page.loadEventFired");
    await page.send("Page.navigate", { url: pathToFileURL(html).href });
    await loaded;
    const { data } = await page.send("Page.captureScreenshot", {
      format: type,
      ...(type === "jpeg" && { quality: 70 }),
    });
    return data;
  };

  let queue = Promise.resolve();
  const server = net.createServer((connection) => {
    let buffer = "";
    connection.setEncoding("utf8");
    connection.on("data", (chunk) => {
      buffer += chunk;
      const end = buffer.indexOf("\n");
      if (end < 0) return;
      const request = JSON.parse(buffer.slice(0, end));
      queue = queue
        .then(() => render(request))
        .then(
          (data) => connection.end(`${JSON.stringify({ data })}\n`),
          (err) => connection.end(`${JSON.stringify({ error: String(err) })}\n`),
        );
    });
    connection.on("error", () => {});
  });
  await new Promise((resolve, reject) => {
    server.on("error", reject);
    server.listen(socketPath, resolve);
  });

  return {
    pid: browser.pid,
    // resolves once the browser is gone, so its profile folder can be deleted
    stop() {
      server.close();
      page.close();
      return new Promise((resolve) => {
        if (gone) return resolve();
        browser.on("exit", resolve);
        browser.kill();
      });
    },
  };
};
