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
        "Call list_tabs first and read_drawing_json before changing an existing drawing. " +
        "read_drawing_json also says what the user has selected, which is what they mean by " +
        '"this"; fit_view with highlight points at elements for them. ' +
        "A drawing is for a person to take in at a glance, so draw less than you know: one " +
        "point per slide, 5 to 9 boxes, 2 to 5 words in a box, one direction of flow. What " +
        "doesn't fit goes in your reply or on another slide, never in smaller text or more " +
        "columns. Match the plainest slide the user drew themselves. " +
        "Draw boxes and arrows with draw_diagram and a title: the app lays them out as one " +
        "slide and you redraw it with replace when it changes; rows and columns (a comparison, " +
        "steps with results, a timeline) with draw_table. add_elements is for notes on top. " +
        "Check your work through these tools, not by reading the file, which is saved a few " +
        "seconds later. A slide tool's reply shows the slide: look at it, and act on any advice " +
        "before you tell the user; view_drawing_image (ids: [a slide's id]) shows any other slide. " +
        "A slide is a titled frame: the user presents them (View > Present Slides) in reading " +
        "order (row by row, left to right) unless they reordered them, so frames shouldn't " +
        "overlap. To frame what is already drawn, pass its ids as a frame's children; never " +
        "delete and redraw what the user drew.",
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
