import { describe, expect } from "vitest";
import { cases } from "../../../test/cases.js";
import { assistantName } from "./assistantName.js";

describe("assistantName", () => {
  cases([
    ["claude-code", "Claude"],
    ["claude-ai", "Claude"],
    ["Claude Desktop", "Claude"],
    ["codex-mcp-client", "Codex"],
    ["cursor-vscode", "Cursor"],
    ["Visual Studio Code", "VS Code"],
    ["github-copilot-developer", "Copilot"],
    ["gemini-cli-mcp-client", "Gemini"],
    ["opencode", "opencode"],
    ["Zed", "Zed"],
    ["amp", "Amp"],
    // a name that only holds a known one inside another word is its own
    ["example-client", "example-client"],
    ["glazed", "glazed"],
    ["My Own Agent", "My Own Agent"],
    ["  spaced   out  ", "spaced out"],
    ["two\nlines\tand a tab", "two lines and a tab"],
    ["x".repeat(200), `${"x".repeat(39)}\u2026`],
    ["", "An AI assistant"],
    ["   ", "An AI assistant"],
    [undefined, "An AI assistant"],
    [null, "An AI assistant"],
    [42, "An AI assistant"],
    [{ name: "claude" }, "An AI assistant"],
  ])("names %s", (client, name) => {
    expect(assistantName(client)).toBe(name);
  });
});
