import { describe, it, expect, vi } from "vitest";
import { createRequire } from "module";
import { cases } from "../test/cases.js";

const require = createRequire(import.meta.url);
const {
  APP_URL,
  CONTENT_SECURITY_POLICY,
  createAppProtocolHandler,
  resolveBundleFile,
} = require("./appProtocol");

const ROOT = "/app/dist";

describe("resolveBundleFile", () => {
  it("maps app URLs to files in the bundle", () => {
    expect(resolveBundleFile(APP_URL, ROOT)).toBe("/app/dist/index.html");
    expect(resolveBundleFile("excalidraw-app://bundle/fonts/Comic%20Shanns/a.woff2", ROOT)).toBe(
      "/app/dist/fonts/Comic Shanns/a.woff2",
    );
    expect(resolveBundleFile(`${APP_URL}?a=1#b`, ROOT)).toBe("/app/dist/index.html");
  });

  cases([
    "excalidraw-app://bundle/..%2F..%2Fetc/passwd",
    "excalidraw-app://bundle/%2e%2e%2fdist-other/x.js",
    "excalidraw-app://bundle/",
    "excalidraw-app://elsewhere/index.html",
    "excalidraw-app://bundle/%00",
    "excalidraw-app://bundle/%",
    "file:///app/dist/index.html",
    "https://example.com/index.html",
    "not a url",
  ])("refuses %s", (url) => {
    expect(resolveBundleFile(url, ROOT)).toBe(null);
  });
});

describe("createAppProtocolHandler", () => {
  const respond = (fetchFile, request = { url: APP_URL, method: "GET" }) =>
    createAppProtocolHandler({ rootDir: ROOT, fetchFile })(request);

  it("serves a file with the security policy, keeping its type", async () => {
    const fetchFile = vi.fn(
      async () => new Response("<html>", { headers: { "content-type": "text/html" } }),
    );
    const response = await respond(fetchFile);
    expect(fetchFile).toHaveBeenCalledWith("file:///app/dist/index.html");
    expect(response.status).toBe(200);
    expect(await response.text()).toBe("<html>");
    expect(response.headers.get("content-type")).toBe("text/html");
    expect(response.headers.get("content-security-policy")).toBe(CONTENT_SECURITY_POLICY);
    expect(response.headers.get("x-content-type-options")).toBe("nosniff");
  });

  it("answers 404 for a missing file", async () => {
    const response = await respond(async () => {
      throw new Error("ERR_FILE_NOT_FOUND");
    });
    expect(response.status).toBe(404);
  });

  it("refuses other methods and paths outside the bundle without reading anything", async () => {
    const fetchFile = vi.fn();
    expect((await respond(fetchFile, { url: APP_URL, method: "POST" })).status).toBe(403);
    const outside = { url: "excalidraw-app://bundle/..%2Fmain.js", method: "GET" };
    expect((await respond(fetchFile, outside)).status).toBe(403);
    expect(fetchFile).not.toHaveBeenCalled();
  });
});

describe("CONTENT_SECURITY_POLICY", () => {
  const sourcesOf = (name) =>
    CONTENT_SECURITY_POLICY.split("; ")
      .find((directive) => directive.startsWith(`${name} `))
      .split(" ")
      .slice(1);

  it("runs only the app's own scripts", () => {
    expect(sourcesOf("default-src")).toEqual(["'none'"]);
    expect(sourcesOf("script-src")).toEqual(["'self'", "'wasm-unsafe-eval'"]);
  });

  it("connects only to the app and the shape library site", () => {
    expect(sourcesOf("connect-src").filter((source) => source.startsWith("http"))).toEqual([
      "https://libraries.excalidraw.com",
    ]);
  });
});
