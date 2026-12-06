const z = require("zod/v4");

// The tools Claude sees. Each one forwards to the running app; the app checks everything
// again, so these schemas are for Claude's benefit (clear inputs) as much as for safety.

const tabId = z
  .string()
  .optional()
  .describe("Tab id from list_tabs. Leave out to use the active tab of the focused window.");

const color = z.string().describe('A CSS hex color such as "#1971c2", or "transparent".');

const elementSpec = z.object({
  id: z.string().optional().describe("Your own id for this element, so arrows can point at it."),
  type: z.enum(["rectangle", "ellipse", "diamond", "text", "arrow", "line"]),
  x: z.number(),
  y: z.number(),
  width: z.number().positive().optional(),
  height: z.number().optional(),
  text: z.string().optional().describe('Text content, for type "text".'),
  label: z.string().optional().describe("Text centered inside a shape, or written along an arrow."),
  from: z
    .string()
    .optional()
    .describe(
      "Arrow start: id of a shape in this call or already in the drawing. The arrow is attached " +
        "to it and starts at its outline; x/y are then ignored for that end.",
    ),
  to: z
    .string()
    .optional()
    .describe("Arrow end: id of a shape in this call or already in the drawing (see from)."),
  strokeColor: color.optional(),
  backgroundColor: color.optional(),
  fillStyle: z.enum(["solid", "hachure", "cross-hatch"]).optional(),
  strokeStyle: z.enum(["solid", "dashed", "dotted"]).optional(),
  strokeWidth: z.number().min(0.5).max(8).optional(),
  roughness: z.number().min(0).max(2).optional().describe("0 = clean, 1 = sketchy (default)."),
  opacity: z.number().min(0).max(100).optional(),
  fontSize: z.number().min(8).max(120).optional(),
});

const elementUpdate = z.object({
  id: z.string(),
  x: z.number().optional(),
  y: z.number().optional(),
  width: z.number().optional(),
  height: z.number().optional(),
  angle: z.number().optional().describe("Rotation in radians."),
  text: z.string().optional().describe('New text, for type "text" only.'),
  label: z.string().optional().describe("New label text for a labelled shape."),
  strokeColor: color.optional(),
  backgroundColor: color.optional(),
  fillStyle: z.enum(["solid", "hachure", "cross-hatch"]).optional(),
  strokeStyle: z.enum(["solid", "dashed", "dotted"]).optional(),
  strokeWidth: z.number().min(0.5).max(8).optional(),
  roughness: z.number().min(0).max(2).optional(),
  opacity: z.number().min(0).max(100).optional(),
  fontSize: z.number().min(8).max(120).optional(),
});

const TOOLS = [
  {
    name: "list_tabs",
    description:
      "List the drawings open in excalidraw-mac: tab id, name, file path, whether it has unsaved " +
      "changes, and which tab is active. Start here to find the drawing to work on.",
    inputSchema: z.object({}),
  },
  {
    name: "read_drawing",
    description:
      "Read a drawing's elements (id, type, position, size, text or label, colors, arrow " +
      "connections). Use it before editing an existing drawing.",
    inputSchema: z.object({ tabId }),
  },
  {
    name: "view_drawing",
    description: "Render a drawing to a PNG image so you can check how it looks after editing it.",
    inputSchema: z.object({ tabId }),
    image: true,
  },
  {
    name: "draw_diagram",
    description:
      "Draw a connected diagram (flowchart, architecture, pipeline) from nodes and edges. The app " +
      "lays it out automatically and places it beside anything already in the drawing. Prefer " +
      "this over add_elements for boxes-and-arrows diagrams.",
    inputSchema: z.object({
      tabId,
      nodes: z
        .array(
          z.object({
            id: z.string(),
            label: z.string().optional().describe("Defaults to the id. Use \\n for line breaks."),
            shape: z.enum(["rectangle", "ellipse", "diamond"]).optional(),
            backgroundColor: color.optional(),
          }),
        )
        .min(1)
        .max(80),
      edges: z
        .array(z.object({ from: z.string(), to: z.string(), label: z.string().optional() }))
        .max(160)
        .optional(),
      direction: z
        .enum(["LR", "TB", "RL", "BT"])
        .optional()
        .describe("LR = left to right (default), TB = top to bottom."),
    }),
  },
  {
    name: "add_elements",
    description:
      "Add shapes, text, arrows and lines to a drawing at the coordinates you give. Arrows " +
      "attach to shapes named by `from`/`to`, whether made in this call or already in the " +
      "drawing (ids from read_drawing), so they follow the shapes when moved. By default the " +
      "new elements are moved as a group beside the existing drawing, unless an arrow connects " +
      'them to it; pass placement "exact" to keep your coordinates (for example to annotate ' +
      "existing elements).",
    inputSchema: z.object({
      tabId,
      elements: z.array(elementSpec).min(1).max(200),
      placement: z.enum(["auto", "exact"]).optional(),
    }),
  },
  {
    name: "update_elements",
    description:
      "Move, resize, restyle or retext existing elements by id (ids come from read_drawing).",
    inputSchema: z.object({ tabId, updates: z.array(elementUpdate).min(1).max(200) }),
  },
  {
    name: "delete_elements",
    description: "Delete elements by id. Deleting a shape also deletes its label.",
    inputSchema: z.object({ tabId, ids: z.array(z.string()).min(1).max(500) }),
  },
  {
    name: "new_tab",
    description:
      "Open a new, empty Untitled tab and make it active. It is not saved to disk until the user " +
      "saves it with ⌘S, so tell them to do that if they want to keep it.",
    inputSchema: z.object({}),
  },
  {
    name: "open_file",
    description: "Open an existing .excalidraw file in a tab (or switch to it if already open).",
    inputSchema: z.object({
      filePath: z.string().describe("Absolute path to a .excalidraw file."),
    }),
  },
];

// The app's reply -> MCP tool result. Errors come back as tool errors Claude can read and fix.
const toToolResult = (tool, result) => {
  if (tool.image) {
    return {
      content: [
        { type: "image", data: result.image, mimeType: result.mimeType },
        { type: "text", text: JSON.stringify({ tabId: result.tabId }) },
      ],
    };
  }
  return { content: [{ type: "text", text: JSON.stringify(result, null, 2) }] };
};

const toToolError = (err) => ({
  isError: true,
  content: [{ type: "text", text: err?.message ?? String(err) }],
});

module.exports = { TOOLS, toToolResult, toToolError };
