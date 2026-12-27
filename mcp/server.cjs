// MCP server that an AI assistant (Claude Code, Claude Desktop, Codex, …) starts over stdio. It holds no drawing state:
// every tool call is passed to the running excalidraw-mac app, which edits the open tab and
// autosaves it like any other change.
//
// Packaged, it runs on the app's own binary in Node mode, so no separate Node install is needed:
//   ELECTRON_RUN_AS_NODE=1 /Applications/excalidraw-mac.app/Contents/MacOS/excalidraw-mac \
//     /Applications/excalidraw-mac.app/Contents/Resources/mcp/excalidraw-mac-mcp.cjs

const fs = require("node:fs");
const path = require("node:path");
const { McpServer } = require("@modelcontextprotocol/server");
const { StdioServerTransport } = require("@modelcontextprotocol/server/stdio");
const { callApp, defaultSocketPath } = require("./socketClient.cjs");
const { TOOLS, toToolResult, toToolError } = require("./tools.cjs");

// How the user wants drawings made, in their own words: a file in the folder the agent works
// in (where Claude Code starts this server). Taste lives there, not in the tools, and it is
// read on every call so an edit to it counts at once. list_tabs always carries it; any other
// reply carries it when the agent has not been given it as it now stands, so an agent that
// is already at work (and has no reason to list the tabs again) still gets it.
const PREFERENCES_FILE = "excalidraw.preferences.md";
const MAX_PREFERENCES_CHARS = 8000;
const readPreferences = (folder = process.cwd()) => {
  // Claude Desktop starts the server in "/", which is nobody's project
  if (!folder || folder === path.parse(folder).root) return null;
  const file = path.join(folder, PREFERENCES_FILE);
  try {
    const text = fs.readFileSync(file, "utf8").trim();
    return text ? { path: file, text: text.slice(0, MAX_PREFERENCES_CHARS) } : null;
  } catch {
    return null;
  }
};

const preferencesGiver = (read = readPreferences) => {
  let given = null;
  return (tool, result) => {
    const mine = read();
    const news = mine && (tool.name === "list_tabs" || mine.text !== given);
    given = mine?.text ?? null;
    return news && result && typeof result === "object" ? { ...result, preferences: mine } : result;
  };
};

const createServer = ({
  socketPath = defaultSocketPath(),
  call = callApp,
  preferences = readPreferences,
} = {}) => {
  const server = new McpServer(
    { name: "excalidraw-mac", version: "1.0.0" },
    {
      instructions:
        "Draws in the user's excalidraw-mac app. Edits land in the open drawing and are " +
        "autosaved by the app once it has a file (save_as gives an Untitled drawing one), " +
        "and each tool call is one undo step for the user (⌘Z). " +
        "Keep related work in one drawing, call new_tab only when about to draw in it, and " +
        "close_tab any tab you opened but left empty. " +
        "Call list_tabs first. A reply with `preferences` carries the user's own notes on how " +
        "they want drawings made (list_tabs always has them, if there are any): follow them " +
        "over your own habits. " +
        "The tools read, write or show, one job each. Read: read_drawing_json gives ids and " +
        "text (and what the user has selected or picked, which is what they mean by " +
        '"this"); view_drawing_image gives a picture for you to judge layout. Write: ' +
        "draw_diagram (boxes and arrows) lays out one slide from its content and redraws it " +
        "with replace; insert_table is the tool for a table (things compared, steps and what " +
        "each found, cases and outcomes, rows of data): one picture with coloured statuses, " +
        "ticks, marked rows and totals, redrawn with replace; draw_table is only for a few " +
        "cells that must each be a box of its own, for arrows to point at; insert_image, " +
        "insert_math, insert_code and plot_graph put in a picture, a formula, code or a " +
        "graph; insert_video puts a recording on the canvas for the user to watch, and " +
        "view_video_frames shows you stills of one, by default where the user paused it; add_elements and update_elements place " +
        "things where you say; update_slides sets sections, skipping and order; " +
        "arrange_slides lays the slides out in rows. Show: no write moves the user's view, " +
        "so they may not be looking at what you changed (`inView` in a reply says). Call " +
        "fit_view on what you changed or are explaining, with the ids that belong together. " +
        "An edit that makes a slide grow over its neighbour arranges the deck in the same " +
        "step (`arranged` in the reply): don't call arrange_slides after it. " +
        "To check a deck, read its outline: `overlaps`, `overflow` and `unframed` there are " +
        "measured from the drawing and complete, so an empty list means none; don't render " +
        "every slide to look for them. " +
        "Check your work through these tools, not by reading the file, which is saved a few " +
        "seconds later. A slide tool's reply shows the slide: look at it before you tell the " +
        "user. A slide is a titled frame, and a frame's id means the slide with everything " +
        "in it. The user presents slides (View > Present Slides) in the deck's order, so " +
        "frames shouldn't overlap. To frame what is already drawn, pass its ids as a frame's " +
        "children; never delete and redraw what the user drew.",
    },
  );
  const withPreferences = preferencesGiver(preferences);
  for (const tool of TOOLS) {
    server.registerTool(
      tool.name,
      {
        description: tool.description,
        // an argument a tool doesn't take is refused, not dropped: a caller with an old
        // idea of a tool is told, instead of seeing a call that did nothing succeed
        inputSchema: tool.inputSchema.strict(),
        ...(tool.annotations && { annotations: tool.annotations }),
      },
      async (args) => {
        try {
          const params = tool.prepare ? await tool.prepare(args ?? {}) : (args ?? {});
          // who is asking, as it named itself when it connected
          const client = server.server.getClientVersion()?.name;
          const result = await call(socketPath, tool.name, params, client ? { client } : {});
          return toToolResult(tool, withPreferences(tool, result));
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

module.exports = { createServer, preferencesGiver, readPreferences };
