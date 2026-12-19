// MCP server that Claude Code or Claude Desktop starts over stdio. It holds no drawing state:
// every tool call is passed to the running excalidraw-mac app, which edits the open tab and
// autosaves it like any other change.
//
// Packaged, it runs on the app's own binary in Node mode, so no separate Node install is needed:
//   ELECTRON_RUN_AS_NODE=1 /Applications/excalidraw-mac.app/Contents/MacOS/excalidraw-mac \
//     /Applications/excalidraw-mac.app/Contents/Resources/mcp/excalidraw-mac-mcp.cjs

const { McpServer } = require("@modelcontextprotocol/server");
const { StdioServerTransport } = require("@modelcontextprotocol/server/stdio");
const { callApp, defaultSocketPath } = require("./socketClient.cjs");
const { TOOLS, toToolResult, toToolError } = require("./tools.cjs");

const createServer = ({ socketPath = defaultSocketPath(), call = callApp } = {}) => {
  const server = new McpServer(
    { name: "excalidraw-mac", version: "1.0.0" },
    {
      instructions:
        "Draws in the user's excalidraw-mac app. Edits land in the open drawing and are " +
        "autosaved by the app once it has a file (save_as gives an Untitled drawing one), " +
        "and each tool call is one undo step for the user (⌘Z). " +
        "Keep related work in one drawing, call new_tab only when about to draw in it, and " +
        "close_tab any tab you opened but left empty. " +
        "Call list_tabs first, read_drawing before changing an existing drawing, and " +
        "view_drawing to check the result. read_drawing also says what the user has " +
        'selected, which is what they mean by "this"; fit_view with highlight points at ' +
        "elements for them. " +
        "Use frames without being asked: when what you draw falls into sections that each make " +
        "sense on their own (parts of an explanation, stages, separate topics), give each section " +
        "a titled frame, and put what you add to a section in its frame. Leave a single small " +
        "diagram or a note unframed. To frame what is already drawn, pass its ids as the frame's " +
        "children; never delete and redraw it. " +
        "Every frame is also a slide the user can present (View > Present Slides), in reading " +
        "order (row by row, left to right) unless they reordered them, so frames shouldn't overlap.",
    },
  );
  for (const tool of TOOLS) {
    server.registerTool(
      tool.name,
      { description: tool.description, inputSchema: tool.inputSchema },
      async (args) => {
        try {
          return toToolResult(tool, await call(socketPath, tool.name, args ?? {}));
        } catch (err) {
          return toToolError(err);
        }
      },
    );
  }
  return server;
};

if (require.main === module) {
  createServer()
    .connect(new StdioServerTransport())
    .catch((err) => {
      console.error("[excalidraw-mac mcp] failed to start:", err);
      process.exit(1);
    });
}

module.exports = { createServer };
