/* eslint-disable -- work in progress: see scripts/profile/README.md */
// Rasterises SVG to PNG/JPEG for the stand-in app. One request per connection:
// {svg, width, height, type} + "\n"  ->  {data} + "\n"
const net = require("net");
const fs = require("fs");
const { chromium } = require("playwright");

const sock = process.argv[2];
try {
  fs.unlinkSync(sock);
} catch {}

(async () => {
  const browser = await chromium.launch();
  const context = await browser.newContext({ deviceScaleFactor: 1 });
  let queue = Promise.resolve();
  const render = async ({ svg, width, height, type = "png" }) => {
    const page = await context.newPage();
    try {
      await page.setViewportSize({ width: Math.ceil(width), height: Math.ceil(height) });
      await page.setContent(`<html><body style="margin:0;background:#fff">${svg}</body></html>`);
      const buf = await page.screenshot({ type, ...(type === "jpeg" && { quality: 70 }) });
      return buf.toString("base64");
    } finally {
      await page.close();
    }
  };
  net
    .createServer((c) => {
      let buf = "";
      c.setEncoding("utf8");
      c.on("data", (chunk) => {
        buf += chunk;
        const nl = buf.indexOf("\n");
        if (nl < 0) return;
        const req = JSON.parse(buf.slice(0, nl));
        queue = queue
          .then(() => render(req))
          .then(
            (data) => c.end(`${JSON.stringify({ data })}\n`),
            (err) => c.end(`${JSON.stringify({ error: String(err) })}\n`),
          );
      });
      c.on("error", () => {});
    })
    .listen(sock, () => console.log("render ready"));
})();
