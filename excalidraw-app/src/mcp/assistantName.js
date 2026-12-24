// The name to show for whoever edited a drawing, from the name an MCP client gives itself when
// it connects ("claude-code", "codex-mcp-client", "cursor-vscode"). Clients that are known get
// the name people call them by; any other is shown as it named itself, and one that gave no
// name is "An AI assistant".
const KNOWN = [
  [/claude/i, "Claude"],
  [/codex/i, "Codex"],
  [/chatgpt|openai/i, "ChatGPT"],
  [/cursor/i, "Cursor"],
  [/copilot/i, "Copilot"],
  [/visual studio code|vscode|vs code/i, "VS Code"],
  [/gemini/i, "Gemini"],
  [/opencode/i, "opencode"],
  [/windsurf/i, "Windsurf"],
  [/\bzed\b/i, "Zed"],
  [/goose/i, "Goose"],
  [/\bamp\b/i, "Amp"],
];
const MAX_NAME = 40;
export const UNNAMED_ASSISTANT = "An AI assistant";

export const assistantName = (client) => {
  if (typeof client !== "string") return UNNAMED_ASSISTANT;
  // a name is one short line: no line breaks or other control characters from a stranger
  const name = [...client]
    .map((char) => (char < " " || char === "\u007f" ? " " : char))
    .join("")
    .replace(/\s+/g, " ")
    .trim();
  if (name === "") return UNNAMED_ASSISTANT;
  const known = KNOWN.find(([pattern]) => pattern.test(name));
  if (known) return known[1];
  return name.length > MAX_NAME ? `${name.slice(0, MAX_NAME - 1)}\u2026` : name;
};
