import { describe, it, expect } from "vitest";
import { LIBRARY_RETURN_URL, isAllowedLibraryUrl, parseLibraryInstallUrl } from "./libraryUrl.mjs";
import { cases } from "../test/cases.js";

const LIBRARY_URL =
  "https://libraries.excalidraw.com/libraries/youritjang/software-architecture.excalidrawlib";

// what libraries.excalidraw.com builds: `${referrer}#addLibrary=${encodeURIComponent(url)}&token=${token}`
const installUrl = (libraryUrl, { token = "editor-id", query = false } = {}) => {
  const params = `addLibrary=${encodeURIComponent(libraryUrl)}${token ? `&token=${token}` : ""}`;
  return `${LIBRARY_RETURN_URL}${query ? "?" : "#"}${params}`;
};

describe("isAllowedLibraryUrl", () => {
  cases([
    ["http (not https)", "http://libraries.excalidraw.com/libraries/a/b.excalidrawlib"],
    ["other excalidraw host", "https://excalidraw.com/libraries/a/b.excalidrawlib"],
    ["other excalidraw subdomain", "https://evil.excalidraw.com/a.excalidrawlib"],
    ["subdomain of the library host", "https://x.libraries.excalidraw.com/a.excalidrawlib"],
    ["lookalike suffix host", "https://libraries.excalidraw.com.evil.com/a.excalidrawlib"],
    ["lookalike prefix host", "https://evillibraries.excalidraw.com/a.excalidrawlib"],
    ["lookalike hyphenated host", "https://evil-libraries.excalidraw.com/a.excalidrawlib"],
    ["host in the path", "https://evil.com/libraries.excalidraw.com/a.excalidrawlib"],
    ["host in the query", "https://evil.com/?u=https://libraries.excalidraw.com/a"],
    ["host as userinfo", "https://libraries.excalidraw.com@evil.com/a.excalidrawlib"],
    ["credentials", "https://user:pass@libraries.excalidraw.com/a.excalidrawlib"],
    ["username only", "https://user@libraries.excalidraw.com/a.excalidrawlib"],
    ["non-default port", "https://libraries.excalidraw.com:8443/a.excalidrawlib"],
    ["trailing-dot host", "https://libraries.excalidraw.com./a.excalidrawlib"],
    ["punycode lookalike", "https://xn--librries-9za.excalidraw.com/a.excalidrawlib"],
    [
      "github raw (trusted upstream, not here)",
      "https://raw.githubusercontent.com/excalidraw/excalidraw-libraries/main/a.excalidrawlib",
    ],
    ["javascript:", "javascript:alert(1)//libraries.excalidraw.com"],
    ["file:", "file:///etc/passwd"],
    ["file: with the host", "file://libraries.excalidraw.com/a.excalidrawlib"],
    ["data:", "data:application/json,{}"],
    ["ftp:", "ftp://libraries.excalidraw.com/a.excalidrawlib"],
    ["our own scheme", "excalidraw-mac://libraries.excalidraw.com/a"],
    ["protocol-relative", "//libraries.excalidraw.com/a.excalidrawlib"],
    ["relative path", "/libraries/a/b.excalidrawlib"],
    ["bare host", "libraries.excalidraw.com/a.excalidrawlib"],
    ["empty string", ""],
    ["not a URL", "not a url"],
  ])("rejects %s", (_label, url) => {
    expect(isAllowedLibraryUrl(url)).toBe(false);
  });

  cases([
    ["undefined", undefined],
    ["null", null],
    ["a number", 42],
    ["a URL object", new URL(LIBRARY_URL)],
    ["an array", [LIBRARY_URL]],
  ])("rejects %s (non-string)", (_label, value) => {
    expect(isAllowedLibraryUrl(value)).toBe(false);
  });
});

describe("parseLibraryInstallUrl", () => {
  it("parses the hash form libraries.excalidraw.com redirects to", () => {
    expect(parseLibraryInstallUrl(installUrl(LIBRARY_URL, { token: "abc123" }))).toEqual({
      libraryUrl: LIBRARY_URL,
      token: "abc123",
    });
  });

  cases([
    ["action in a different case", "excalidraw-mac://AddLibrary#addLibrary="],
    ["trailing slash", "excalidraw-mac://addlibrary/#addLibrary="],
  ])("accepts the %s", (_label, prefix) => {
    expect(parseLibraryInstallUrl(`${prefix}${encodeURIComponent(LIBRARY_URL)}`)).toEqual({
      libraryUrl: LIBRARY_URL,
      token: null,
    });
  });

  cases([
    ["http library URL", installUrl("http://libraries.excalidraw.com/a.excalidrawlib")],
    ["other host", installUrl("https://evil.com/a.excalidrawlib")],
    ["lookalike host", installUrl("https://libraries.excalidraw.com.evil.com/a.excalidrawlib")],
    ["host in path", installUrl("https://evil.com/libraries.excalidraw.com/a.excalidrawlib")],
    ["javascript: library URL", installUrl("javascript:alert(1)")],
    ["file: library URL", installUrl("file:///etc/passwd")],
    ["missing addLibrary", `${LIBRARY_RETURN_URL}#token=abc`],
    ["empty addLibrary", `${LIBRARY_RETURN_URL}#addLibrary=&token=abc`],
    ["no params at all", LIBRARY_RETURN_URL],
    ["unknown action", `excalidraw-mac://open#addLibrary=${encodeURIComponent(LIBRARY_URL)}`],
    [
      "extra path",
      `excalidraw-mac://addlibrary/evil#addLibrary=${encodeURIComponent(LIBRARY_URL)}`,
    ],
    ["other scheme", `https://addlibrary#addLibrary=${encodeURIComponent(LIBRARY_URL)}`],
    [
      "lookalike scheme",
      `excalidraw-macx://addlibrary#addLibrary=${encodeURIComponent(LIBRARY_URL)}`,
    ],
    ["not a URL", "not a url"],
    ["empty string", ""],
  ])("rejects %s", (_label, url) => {
    expect(parseLibraryInstallUrl(url)).toBeNull();
  });
});
