const z = require("zod/v4");

// The tools Claude sees. Each one forwards to the running app; the app checks everything
// again, so these schemas are for Claude's benefit (clear inputs) as much as for safety.

const tabId = z
  .string()
  .optional()
  .describe("Tab id from list_tabs. Leave out to use the active tab of the focused window.");

const color = z.string().describe('A CSS hex color such as "#1971c2", or "transparent".');

const arrowhead = z.enum(["arrow", "triangle", "dot", "bar", "diamond", "none"]);
const fontFamily = z
  .enum(["hand-drawn", "normal", "code"])
  .describe('Font of text and labels: "hand-drawn" (default), "normal" or "code".');
const textAlign = z.enum(["left", "center", "right"]);

const slideImage = z
  .boolean()
  .optional()
  .describe("The reply includes a picture of the slide; false leaves it out.");

const elementSpec = z.object({
  id: z.string().optional().describe("Your own id for this element, so arrows can point at it."),
  type: z.enum(["rectangle", "ellipse", "diamond", "text", "arrow", "line", "frame"]),
  x: z
    .number()
    .optional()
    .describe(
      "Required, except for a frame with children (it is sized to fit them) and an arrow " +
        "with both from and to.",
    ),
  y: z.number().optional().describe("Required, with the same exceptions as x."),
  width: z.number().positive().optional(),
  height: z.number().optional(),
  text: z.string().optional().describe('Text content, for type "text".'),
  label: z
    .string()
    .optional()
    .describe(
      "Text centered inside a shape (a few words), written along an arrow, or a frame's title.",
    ),
  children: z
    .array(z.string())
    .optional()
    .describe(
      "For a frame: ids of elements to put inside it, from this call or already in the drawing " +
        "(ids from read_drawing_json), which stay where they are. Arrows between them come along. The " +
        "frame is sized around them and they move with it; give x, y, width and height as well " +
        "to make it larger.",
    ),
  frameId: z
    .string()
    .optional()
    .describe("Id of a frame to put this element in; the frame grows if needed. Not for frames."),
  group: z
    .string()
    .optional()
    .describe("Any name: elements with the same group are selected and moved together."),
  points: z
    .array(z.tuple([z.number(), z.number()]))
    .min(2)
    .max(50)
    .optional()
    .describe(
      "For arrows and lines: waypoints relative to x/y, from first to last, so the line bends " +
        "(e.g. [[0,0],[0,80],[200,80]]). With from/to, only the middle points are used as bends.",
    ),
  curved: z
    .boolean()
    .optional()
    .describe("Arrows and lines: smooth curves (default) or sharp corners (default with points)."),
  startArrowhead: arrowhead.optional().describe('Arrowhead at the start (default "none").'),
  endArrowhead: arrowhead.optional().describe('Arrowhead at the end (default "arrow").'),
  fontFamily: fontFamily.optional(),
  textAlign: textAlign.optional(),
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
  label: z
    .string()
    .optional()
    .describe("New label text for a labelled shape, a frame's title, or a text element's text."),
  frameId: z
    .string()
    .optional()
    .describe(
      'Put the element in this frame, which grows if needed, or "none" to take it out of its ' +
        "frame. It stays where it is; arrows between elements in the frame follow.",
    ),
  strokeColor: color.optional(),
  backgroundColor: color.optional(),
  fillStyle: z.enum(["solid", "hachure", "cross-hatch"]).optional(),
  strokeStyle: z.enum(["solid", "dashed", "dotted"]).optional(),
  strokeWidth: z.number().min(0.5).max(8).optional(),
  roughness: z.number().min(0).max(2).optional(),
  opacity: z.number().min(0).max(100).optional(),
  fontSize: z.number().min(8).max(120).optional(),
  startArrowhead: arrowhead.optional(),
  endArrowhead: arrowhead.optional(),
  fontFamily: fontFamily.optional(),
  textAlign: textAlign.optional(),
});

const TOOLS = [
  {
    name: "list_tabs",
    description:
      "List the drawings open in excalidraw-mac: tab id, name, file path, whether it has unsaved " +
      "changes, which tab is active, and `empty: true` for an Untitled tab with nothing in it. Start here to find the drawing to work on.",
    inputSchema: z.object({}),
  },
  {
    name: "read_drawing_json",
    description:
      "Read a drawing's elements (id, type, position, size, text or label, colors, arrow " +
      "connections), what the user has selected, and what part of the canvas they can see. " +
      'Use it before editing an existing drawing. When the user says "this", "these" or ' +
      '"here" ("explain this", "expand this part"), they mean `selection`; if nothing is ' +
      'selected, they mean what is in `view` (its inView is "all", the ids in view, or a ' +
      "count). `slide` is the slide they have picked: the one on screen while presenting, or " +
      'else the one chosen in the Slides panel (null when none is). It is what "this slide" ' +
      'means, and scope "selection" lists its contents when nothing on the canvas is selected. ' +
      "A large drawing comes back as an outline: its slides (frames) with their " +
      "ids, titles and how much each holds. Read one slide by passing its id in `ids`, or " +
      "find elements by their words with `find`. To see how a slide looks, use view_drawing_image: " +
      "a picture shows layout that a list of elements doesn't.",
    inputSchema: z.object({
      tabId,
      scope: z
        .enum(["all", "outline", "selection", "view"])
        .optional()
        .describe(
          'Which elements to list: "all" (default; an outline when there are too many), ' +
            '"outline" (just the slides), "selection" (selected elements and the contents of ' +
            'selected frames) or "view" (elements visible in the window).',
        ),
      ids: z
        .array(z.string())
        .optional()
        .describe("Only these elements; a frame id lists that slide with everything in it."),
      image: z
        .boolean()
        .optional()
        .describe(
          'With ids or scope "selection": also return a picture of those elements, to judge ' +
            "how a slide looks in the same call.",
        ),
      find: z
        .string()
        .optional()
        .describe(
          "Only elements whose text or label contains this (case ignored), in a drawing of any " +
            "size; each one's frameId is the slide it is on.",
        ),
    }),
  },
  {
    name: "view_drawing_image",
    description:
      "Render a drawing to a PNG image so you can check how it looks after editing it. Pass the " +
      "id of the slide you just drew: one slide fills the image and its text can be read, " +
      "while the whole of a large drawing comes out too small to check.",
    inputSchema: z.object({
      tabId,
      ids: z
        .array(z.string())
        .optional()
        .describe("Only these elements; a frame id shows that slide with everything in it."),
    }),
  },
  {
    name: "fit_view",
    description:
      "Zoom and scroll the drawing so everything (or the given element or frame ids) fits in " +
      "the window, never past 100%, and switch to that tab. Use it when you finish, so the user " +
      "sees the whole result. With highlight, it also selects the given elements so the user " +
      'sees exactly which ones you mean: use it to point while explaining ("these three ' +
      'boxes"). Highlighting only changes the selection: no undo step, nothing to save.',
    inputSchema: z.object({
      tabId,
      ids: z.array(z.string()).optional().describe("Only fit these elements (or frames)."),
      highlight: z
        .boolean()
        .optional()
        .describe("Also select the given ids in the app, replacing the user's selection."),
    }),
  },
  {
    name: "export_image",
    description:
      "Save the drawing as a PNG or SVG file named after it (plan.excalidraw -> plan.png) and " +
      "return the path it was written to, e.g. for a README or slides. The folder is the user's " +
      "export folder if they set one (a name taken by another drawing's image gets -1, -2, ...), " +
      "otherwise the drawing's own folder: tell the user the returned path. Use this instead of taking " +
      "screenshots. The drawing must have been saved once. The file also carries the drawing " +
      "itself, so it can be opened again in excalidraw-mac (or excalidraw.com) and edited. Set " +
      "includeImage to also get the PNG back to look at.",
    inputSchema: z.object({
      tabId,
      format: z.enum(["png", "svg"]).optional().describe('Default "png".'),
      fileName: z
        .string()
        .optional()
        .describe("Plain file name without folders; defaults to the drawing's name."),
      scale: z.number().min(1).max(4).optional().describe("PNG resolution multiplier, default 2."),
      background: z
        .boolean()
        .optional()
        .describe("Include the canvas background (default true); false for transparent."),
      darkMode: z.boolean().optional().describe("Export with dark colours (default false)."),
      includeImage: z.boolean().optional().describe("Also return the PNG to look at."),
    }),
  },
  {
    name: "draw_diagram",
    description:
      "Draw anything with boxes and arrows (a flow, a process, a decision tree, an architecture) " +
      "from nodes and edges. You give the structure; the app does the layout, in one direction " +
      "with no crossing back and forth, and places it beside what is already in the drawing. " +
      "Give a `title` and it is one slide: a titled frame whose id comes back as `slide`. To " +
      "change a slide, send the whole diagram again with `replace`: it is redrawn in the same " +
      "place, so never patch coordinates by hand. Write for a reader who glances: a label names " +
      "the step in 2 to 5 words, a slide has 5 to 9 boxes, and one slide makes one point. " +
      "Detail and reasoning belong in your reply, not in the boxes. The reply shows the slide " +
      "as a picture, and carries `advice` when it is wordy or crowded: act on it.",
    inputSchema: z.object({
      tabId,
      nodes: z
        .array(
          z.object({
            id: z.string(),
            label: z
              .string()
              .max(90)
              .optional()
              .describe("2 to 5 words naming the step. Defaults to the id; long ones are wrapped."),
            note: z
              .string()
              .max(100)
              .optional()
              .describe(
                "One short line beside the box (to its right when the flow runs down, under it " +
                  "when it runs across), for the one thing its label can't say " +
                  '("12-hour preview, not logged"). Most boxes need none.',
              ),
            kind: z
              .enum(["step", "start", "end", "decision", "data"])
              .optional()
              .describe(
                "What it is, drawn as the usual shape: step (box, default), start and end " +
                  "(oval), decision (diamond), data (dashed box: a file, a table, saved state).",
              ),
            actor: z
              .string()
              .max(30)
              .optional()
              .describe(
                'Who does this step ("Customer", "Agent", "Database"). Each actor gets its own ' +
                  "colour, on a node of any kind, and a key is drawn, so don't pick colours " +
                  "yourself. A node without an actor is left uncoloured.",
              ),
            highlight: z
              .boolean()
              .optional()
              .describe(
                "Draws the box with a thick red outline: the one box the slide is about (the " +
                  "contradiction, the step that fails). One a slide.",
              ),
            shape: z
              .enum(["rectangle", "ellipse", "diamond"])
              .optional()
              .describe("Overrides the shape that kind gives."),
            backgroundColor: color.optional().describe("Overrides the actor's colour."),
          }),
        )
        .min(1)
        .max(80),
      edges: z
        .array(
          z.object({
            from: z.string(),
            to: z.string(),
            label: z.string().max(40).optional().describe('A word or two: "yes", "on error".'),
            style: z.enum(["solid", "dashed", "dotted"]).optional(),
            twoWay: z
              .boolean()
              .optional()
              .describe(
                "One arrow with a head at each end. For a there-and-back with a label each " +
                  "way, give two edges instead.",
              ),
          }),
        )
        .max(160)
        .optional(),
      groups: z
        .array(
          z.object({
            id: z.string(),
            label: z.string().optional().describe("Title shown on the frame."),
            nodes: z.array(z.string()).min(1).describe("Ids of the nodes in this group."),
          }),
        )
        .max(20)
        .optional()
        .describe(
          'Boxes around related nodes, e.g. "Control plane" or "Worker node 1", laid out ' +
            "together: a dashed box on a slide, a titled frame without a title. A node belongs " +
            "to at most one group.",
        ),
      direction: z
        .enum(["LR", "TB", "RL", "BT"])
        .optional()
        .describe(
          "The one way the diagram reads: LR = left to right (default; pipelines, timelines), " +
            "TB = top to bottom (steps with decisions, trees).",
        ),
      title: z
        .string()
        .max(60)
        .optional()
        .describe(
          "Makes the diagram one slide with this title: the point it makes, in a few words.",
        ),
      replace: z
        .string()
        .optional()
        .describe(
          "Id of a slide (frame) to redraw with this diagram. Everything in it is replaced; the " +
            "slide keeps its place, its order and its title unless you give a new one.",
        ),
      image: slideImage,
    }),
  },
  {
    name: "draw_table",
    description:
      "Draw a table as one slide, for what is rows and columns rather than a flow: steps with " +
      "what each found, two options compared side by side, events in order, a list of tools " +
      "with what each returns. You give the cells; the app sizes and places them. A cell is a " +
      "phrase of a few words, and a slide holds about 6 rows. Redraw with `replace`, as with " +
      "draw_diagram.",
    inputSchema: z.object({
      tabId,
      title: z
        .string()
        .max(60)
        .optional()
        .describe("The slide's title. Required unless replacing."),
      columns: z
        .array(z.string().max(40))
        .max(6)
        .optional()
        .describe('Column headings, drawn as a coloured row; "" leaves one out.'),
      rows: z
        .array(z.array(z.string().max(120)).max(6))
        .min(1)
        .max(14)
        .describe('Rows of cells, left to right; "" leaves a cell empty.'),
      replace: z.string().optional().describe("Id of a slide (frame) to redraw with this table."),
      image: slideImage,
    }),
  },
  {
    name: "arrange_slides",
    description:
      "Lay the drawing's slides out in rows, in the order you give, and present them in that " +
      "order: for reordering a deck or tidying slides that overlap or sit far apart. Each " +
      "slide moves with everything in it; nothing in a slide changes, and the user's view " +
      "stays on the slide they were looking at. It re-lays out the whole deck, so don't call " +
      "it for a change to one slide. The first slide goes at " +
      "the deck's current top-left corner. Slides you leave out of `order` or `rows` follow, " +
      "in the order they had, in rows of their own. With `sections`, the deck is grouped " +
      "into named parts (a row each), which can be skipped as a whole or led by a title slide. Don't move frames one by one with update_elements.",
    inputSchema: z.object({
      tabId,
      order: z
        .array(z.string())
        .optional()
        .describe("Slide (frame) ids, first to last. Leave out to keep the current order."),
      rows: z
        .array(z.array(z.string()).max(20))
        .max(30)
        .optional()
        .describe(
          "Instead of order and perRow, the slides of each row, for rows of different lengths " +
            '(a row per topic): [["a", "b", "c"], ["d", "e"]].',
        ),
      perRow: z
        .number()
        .int()
        .min(1)
        .max(20)
        .optional()
        .describe("Slides in a row; by default about as many rows as columns."),
      sections: z
        .array(
          z.object({
            title: z.string().min(1).max(60).describe("The section's name."),
            slides: z.array(z.string()).min(1).max(40).describe("Its slide ids, in order."),
            skip: z
              .boolean()
              .optional()
              .describe(
                "true leaves the whole section out when presenting (reference material); " +
                  "false puts it back. Left out, each slide stays as it was.",
              ),
            divider: z
              .boolean()
              .optional()
              .describe(
                "true gives the section a title slide at its start (just its name, shown " +
                  "between parts when presenting); false removes the one it has. The title " +
                  "slide is a slide of the section; don't list it in slides.",
              ),
          }),
        )
        .max(20)
        .optional()
        .describe(
          "Instead of order or rows: the deck in named parts, each a row of its own, named " +
            "by its title slide or else by a label above the row. The Slides panel shows the names as headings. Slides left out are in " +
            "no section.",
        ),
      gap: z.number().min(40).max(600).optional().describe("Space between slides, default 120."),
    }),
  },
  {
    name: "update_slides",
    description:
      "Change which section slides are in, or whether they are skipped when presenting, " +
      "without moving anything: to mark slides as reference only, to rename or remove a " +
      "section, or to put a slide in one. Neighbouring slides with the same section name " +
      'form a section; read_drawing_json with scope "outline" shows each slide\'s section and ' +
      "which are skipped. To group and lay out a whole deck, use arrange_slides with sections.",
    inputSchema: z.object({
      tabId,
      slides: z
        .array(
          z.object({
            id: z.string().describe("A slide (frame) id."),
            section: z
              .string()
              .max(60)
              .nullable()
              .optional()
              .describe("The section to put it in; null takes it out of its section."),
            skip: z.boolean().optional().describe("true leaves it out when presenting."),
          }),
        )
        .max(100)
        .optional(),
      rename: z
        .object({
          from: z.string().describe("The section's current name."),
          to: z
            .string()
            .max(60)
            .optional()
            .describe("Its new name. Leave out to remove the section; its slides stay."),
        })
        .optional()
        .describe("Rename a whole section, with its label and title slide."),
    }),
  },
  {
    name: "add_elements",
    description:
      "Add shapes, text, arrows, lines and frames to a drawing at the coordinates you give: for " +
      "notes and callouts on top of a drawing, or a layout the other tools can't make. For " +
      "boxes and arrows use draw_diagram, and for rows and columns draw_table: they place " +
      "things for you. Arrows " +
      "attach to shapes named by `from`/`to`, whether made in this call or already in the " +
      "drawing (ids from read_drawing_json), so they follow the shapes when moved. By default the " +
      "new elements are moved as a group beside the existing drawing, unless an arrow or a frame " +
      'connects them to it; pass placement "exact" to keep your coordinates (for example to ' +
      "annotate existing elements). Every frame is a slide: to turn part of a drawing into one, " +
      "add a frame with the ids of what is there as its `children`.",
    inputSchema: z.object({
      tabId,
      elements: z.array(elementSpec).min(1).max(200),
      placement: z.enum(["auto", "exact"]).optional(),
    }),
  },
  {
    name: "update_elements",
    description:
      "Move, resize, restyle or retext existing elements by id (ids come from read_drawing_json), or " +
      "put them in a frame or take them out.",
    inputSchema: z.object({ tabId, updates: z.array(elementUpdate).min(1).max(200) }),
  },
  {
    name: "delete_elements",
    description:
      "Delete elements by id. Deleting a shape also deletes its label; deleting a frame keeps " +
      "what was in it.",
    inputSchema: z.object({ tabId, ids: z.array(z.string()).min(1).max(500) }),
  },
  {
    name: "insert_math",
    description:
      "Put a LaTeX formula into a drawing (an equation, a matrix, a sum), drawn by MathJax as " +
      "a picture that keeps its LaTeX: read_drawing_json lists it as an image with `latex`, and the " +
      "user can double-click it to edit. Base and AMS LaTeX work; LaTeX that can't be read " +
      "comes back as an error and nothing is added. Without x/y it goes in the middle of the " +
      "user's view. To change a formula, pass its id as `replace`: it is redrawn in place, at " +
      "the size the user gave it. Each call is one undo step.",
    inputSchema: z.object({
      tabId,
      latex: z
        .string()
        .min(1)
        .describe('LaTeX without $ signs, e.g. "\\frac{a}{b} = \\sqrt{x^2 + 1}".'),
      x: z.number().optional().describe("Left edge."),
      y: z.number().optional().describe("Top edge."),
      color: color.optional().describe('Default "#1e1e1e" (or the replaced formula\'s colour).'),
      fontSize: z
        .number()
        .min(8)
        .max(200)
        .optional()
        .describe("Text size in px, default 20 (Excalidraw's normal text). New formulas only."),
      replace: z.string().optional().describe("Id of a formula to redraw with this LaTeX."),
    }),
  },
  {
    name: "plot_graph",
    description:
      "Plot functions of x (y = f(x)) as a graph with a grid, axes and tick labels, e.g. to " +
      "show a curve next to the formula it comes from. Write functions as people do: " +
      '"2x^2 - 3", "sin(2x)", "|x - 1|", "e^(-x^2)", "ln(x)"; log is base 10. Several ' +
      "functions share one graph, with a key. The graph is a picture that keeps its functions: " +
      "read_drawing_json lists it with `graph`, and the user can double-click it to edit. Without " +
      "x/y it goes in the middle of the user's view. To change a graph, pass its id as " +
      "`replace` with the full new functions and ranges; it is redrawn in place at its current " +
      "size. Each call is one undo step.",
    inputSchema: z.object({
      tabId,
      functions: z
        .array(
          z.object({
            expression: z.string().min(1).describe('A function of x, e.g. "x^2 - 1".'),
            color: color.optional().describe("Curve colour; by default each gets its own."),
          }),
        )
        .min(1)
        .max(5),
      xRange: z
        .tuple([z.number(), z.number()])
        .optional()
        .describe("[from, to] for x, default [-10, 10]."),
      yRange: z
        .tuple([z.number(), z.number()])
        .optional()
        .describe("[from, to] for y; by default it fits the curves."),
      x: z.number().optional().describe("Left edge."),
      y: z.number().optional().describe("Top edge."),
      width: z.number().min(160).max(1600).optional().describe("Default 480 (new graphs)."),
      height: z.number().min(120).max(1200).optional().describe("Default 320 (new graphs)."),
      replace: z.string().optional().describe("Id of a graph to redraw with these functions."),
    }),
  },
  {
    name: "insert_code",
    description:
      "Put a block of source code into a drawing, syntax-highlighted on a light panel in a " +
      "monospace font, e.g. the function a diagram explains or a Markdown snippet. The block " +
      "is a picture that keeps its code: read_drawing_json lists it as an image with `code`, and " +
      "the user can double-click it to edit. Languages: cpp, python, markdown, c, javascript, " +
      "typescript, bash, json, yaml, sql, plaintext (aliases such as c++ or md work). Without " +
      "x/y it goes in the middle of the user's view. To change a block, pass its id as " +
      "`replace` with the full new code; it is redrawn in place, at the size the user gave it. " +
      "Each call is one undo step.",
    inputSchema: z.object({
      tabId,
      code: z.string().min(1).max(20000).describe("The code, without Markdown fences."),
      language: z
        .string()
        .optional()
        .describe('e.g. "cpp" or "markdown"; default "plaintext" (or the replaced block\'s).'),
      x: z.number().optional().describe("Left edge."),
      y: z.number().optional().describe("Top edge."),
      fontSize: z
        .number()
        .min(8)
        .max(48)
        .optional()
        .describe("Text size in px, default 16. New blocks only."),
      replace: z.string().optional().describe("Id of a code block to redraw with this code."),
    }),
  },
  {
    name: "new_tab",
    description:
      "Get an empty Untitled tab and make it active: one that is already open and blank if there " +
      "is one, otherwise a new one. Call it only when you are about to draw something that " +
      "belongs in its own drawing; add related work to the drawing you already have. If you end " +
      "up not using the tab, close it with close_tab. It is not saved to disk until it is " +
      "saved: call save_as to keep it. A window holds at most 8 tabs; when it is full this fails " +
      "and nothing is replaced.",
    inputSchema: z.object({}),
  },
  {
    name: "close_tab",
    description:
      "Close an empty Untitled tab, such as one you got from new_tab and then didn't draw in. " +
      "Fails for a tab with a file or any content, and for the window's only tab. Another " +
      "session may be about to draw in a blank tab you didn't open: close that only if the user asks.",
    inputSchema: z.object({
      tabId: z.string().describe("Tab id from new_tab or list_tabs."),
    }),
  },
  {
    name: "save_as",
    description:
      "Save an Untitled drawing as a .excalidraw file in the user's drawings folder, after which " +
      "it autosaves there like any saved drawing. You name the file; the app picks the folder " +
      "and never overwrites: a taken name gets -1, -2, ... Tell the user the returned path. Fails " +
      "for a drawing that is already saved (it autosaves already) and when the user has no " +
      "drawings folder set. Save a new drawing once it has content worth keeping.",
    inputSchema: z.object({
      tabId,
      fileName: z
        .string()
        .describe('Plain file name without folders, e.g. "Login flow"; .excalidraw is added.'),
    }),
  },
  {
    name: "open_file",
    description:
      "Open an existing .excalidraw file in a new tab (or switch to it if already open). Fails, " +
      "replacing nothing, when the window already has its maximum of 8 tabs.",
    inputSchema: z.object({
      filePath: z.string().describe("Absolute path to a .excalidraw file."),
    }),
  },
];

// The app's reply -> MCP tool result. Errors come back as tool errors Claude can read and fix.
const toToolResult = (tool, result) => {
  if (tool.name === "export_image") {
    const { image, ...saved } = result;
    return {
      content: [
        { type: "text", text: JSON.stringify(saved) },
        ...(image ? [{ type: "image", data: image, mimeType: "image/png" }] : []),
      ],
    };
  }
  if (result.image) {
    const { image, mimeType, ...rest } = result;
    return {
      content: [
        { type: "image", data: image, mimeType },
        { type: "text", text: JSON.stringify(rest) },
      ],
    };
  }
  // compact: indenting a drawing's element list costs a third more to read
  return { content: [{ type: "text", text: JSON.stringify(result) }] };
};

const toToolError = (err) => ({
  isError: true,
  content: [{ type: "text", text: err?.message ?? String(err) }],
});

module.exports = { TOOLS, toToolResult, toToolError };
