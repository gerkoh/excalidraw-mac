const z = require("zod/v4");
const { readImageFile } = require("./imageFile.cjs");
const { prepareTable } = require("./tableFile.cjs");
const { resolveVideoFile } = require("./videoFile.cjs");

// The tools an assistant sees. Each one forwards to the running app; the app checks everything
// again, so these schemas are for an assistant's benefit (clear inputs) as much as for safety.

const tabId = z.string().optional().describe("From list_tabs. Default: the active tab.");

const color = z.string().describe('Hex such as "#1971c2", or "transparent".');

const arrowhead = z.enum([
  "arrow",
  "triangle",
  "triangle_outline",
  "dot",
  "circle",
  "circle_outline",
  "bar",
  "diamond",
  "diamond_outline",
  "crowfoot_one",
  "crowfoot_many",
  "crowfoot_one_or_many",
  "none",
]);
const webLink = z
  .string()
  .max(2000)
  .regex(/^(https?:\/\/|mailto:)\S+$/i, "A link starts with http://, https:// or mailto:.");
const corners = z.enum(["round", "sharp"]);
const fontFamily = z.enum(["hand-drawn", "normal", "code"]).describe('Default "hand-drawn".');
const textAlign = z.enum(["left", "center", "right"]);

const slideImage = z
  .boolean()
  .optional()
  .describe("false leaves the slide's picture out of the reply.");

// Where a drawn slide goes in the deck. Given any, the deck is arranged around it in the
// same step, so no update_slides or arrange_slides call is needed after.
const slidePlace = {
  after: z
    .string()
    .nullable()
    .optional()
    .describe(
      "The slide to come right after (null: first), in that slide's section unless " +
        "`section` is given. Default: last.",
    ),
  section: z
    .string()
    .optional()
    .describe("The section to join, after its last slide unless `after` is given."),
  skip: z.boolean().optional().describe("true leaves the slide out when presenting."),
};

// For a formula, graph or code block: the slide it belongs on.
const onSlideId = z
  .string()
  .optional()
  .describe(
    "Slide (frame) to put it on: under what it holds unless x/y are given, and the slide " +
      "grows. Not with `replace`.",
  );

const elementSpec = z.object({
  id: z.string().optional().describe("Your own id for this element, so arrows can point at it."),
  type: z
    .enum(["rectangle", "ellipse", "diamond", "text", "arrow", "line", "draw", "frame"])
    .describe('"draw" is a freehand stroke through `points`, as the pen tool makes.'),
  x: z
    .number()
    .optional()
    .describe("Needed, except for a frame with children and an arrow with both from and to."),
  y: z.number().optional().describe("Needed as x is."),
  width: z.number().positive().optional(),
  height: z.number().optional(),
  text: z.string().optional().describe('Text content, for type "text".'),
  label: z
    .string()
    .optional()
    .describe("A few words inside a shape or along an arrow, or a frame's title."),
  children: z
    .array(z.string())
    .optional()
    .describe(
      "Frames: ids to put inside, from this call or already drawn. They stay where they are " +
        "and the frame is sized around them; x, y, width and height make it larger. A slide " +
        "they were on shrinks to what it still holds.",
    ),
  frameId: z
    .string()
    .optional()
    .describe("Frame to put it in, which grows if needed. Not for frames."),
  group: z
    .string()
    .optional()
    .describe("Any name: elements with the same group are selected and moved together."),
  points: z
    .array(z.tuple([z.number(), z.number()]))
    .min(2)
    .max(2000)
    .optional()
    .describe(
      "Arrows and lines: waypoints relative to x/y, e.g. [[0,0],[0,80],[200,80]]; with " +
        'from/to only the middle ones count, as bends. "draw": the stroke itself, many close ' +
        "points (a circled word, an underline, a tick).",
    ),
  elbowed: z
    .boolean()
    .optional()
    .describe(
      "Arrows: right-angle (elbow) steps that stay so when the shapes move. Give from/to, " +
        "no points.",
    ),
  angle: z.number().optional().describe("Radians."),
  corners: corners.optional().describe("Default: rectangles round, diamonds sharp."),
  locked: z
    .boolean()
    .optional()
    .describe("true: the user can't select or move it (a backdrop, a grid)."),
  link: webLink.optional().describe("A web address the element opens when its link is clicked."),
  curved: z
    .boolean()
    .optional()
    .describe("Arrows and lines: smooth (default) or sharp (default with points)."),
  startArrowhead: arrowhead.optional().describe('Arrowhead at the start (default "none").'),
  endArrowhead: arrowhead.optional().describe('Arrowhead at the end (default "arrow").'),
  fontFamily: fontFamily.optional(),
  textAlign: textAlign.optional(),
  from: z
    .string()
    .optional()
    .describe(
      "Arrows: id of the shape to start at, from this call or already drawn. The arrow " +
        "stays attached to it.",
    ),
  to: z.string().optional().describe("Arrows: id of the shape to end at."),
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
  angle: z.number().optional().describe("Radians."),
  text: z.string().optional().describe('New text, for type "text" only.'),
  label: z
    .string()
    .optional()
    .describe(
      "New label of a shape, title of a frame, or text of a text element. The shape and its " +
        "slide grow to fit it.",
    ),
  frameId: z
    .string()
    .optional()
    .describe(
      'Frame to put it in (it grows if needed), or "none" to take it out. The element stays ' +
        "where it is, and a frame it leaves shrinks to what it still holds.",
    ),
  description: z
    .string()
    .max(500)
    .optional()
    .describe(
      "Images: what the picture shows, listed by read_drawing_json. Set it on a picture the " +
        'user pasted once you have looked at it (view_drawing_image with its id). "" removes ' +
        "it.",
    ),
  source: z
    .string()
    .max(2000)
    .optional()
    .describe('Images: where the picture came from, e.g. a page\'s URL. "" removes it.'),
  crop: z
    .union([
      z.object({
        x: z.number().min(0).max(1),
        y: z.number().min(0).max(1),
        width: z.number().gt(0).max(1),
        height: z.number().gt(0).max(1),
      }),
      z.literal("none"),
    ])
    .optional()
    .describe(
      "Images: the part to show, as shares (0 to 1) of the whole uncropped picture: { x: 0, " +
        'y: 0, width: 0.5, height: 1 } is the left half. What is kept stays in place. "none" ' +
        "shows it all. Look at the picture first (view_drawing_image with its id).",
    ),
  linkTo: z
    .string()
    .optional()
    .describe(
      "A click on the element goes to the slide this id is on (an element's id or a " +
        'slide\'s), in the drawing and while presenting; "none" removes it.',
    ),
  link: z
    .union([webLink, z.literal("none")])
    .optional()
    .describe('A web address the element opens when its link is clicked; "none" removes it.'),
  group: z
    .string()
    .max(100)
    .optional()
    .describe(
      'Elements with the same group are selected and moved together; "none" takes it out of ' +
        "its group.",
    ),
  corners: corners.optional().describe("Rectangles and diamonds: round or sharp corners."),
  locked: z
    .boolean()
    .optional()
    .describe("true: the user can't select or move it; false unlocks it."),
  layer: z
    .enum(["front", "back", "forward", "backward"])
    .optional()
    .describe(
      "To the front or back of everything on its slide (or on no slide), or one step. Its " +
        "label, and a slide's contents, go with it.",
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
    annotations: { readOnlyHint: true },
    description:
      "List the open drawings: tab id, name, file path, unsaved changes, which is active, " +
      "and `empty: true` for a blank Untitled tab. Start here. `preferences` is the user's " +
      "own notes on how drawings should be made, from excalidraw.preferences.md in your " +
      "folder (`preferences.path`): follow them in everything you draw, and when the user " +
      "tells you a lasting preference, offer to write it there.",
    inputSchema: z.object({}),
  },
  {
    name: "read_drawing_json",
    annotations: { readOnlyHint: true },
    description:
      "Read a drawing as data: its elements (id, type, position, size, text or label, " +
      "colors, arrow connections), the user's selection, the slide they have picked and " +
      "what they can see. It is where ids come from: use it before editing what is there. " +
      '"this", "these" or "here" mean `selection`: ids, each described in `elements` or, ' +
      "when not listed there, in `references`. With nothing selected they mean what is in " +
      '`view`. "this slide" is `slide`: the one on screen while presenting, else the one ' +
      'picked in the Slides panel; scope "selection" lists its contents when nothing is ' +
      "selected. A large drawing comes back as an outline: its slides (frames) with ids, " +
      "titles, sections and how much each holds. A deck's read, whole or as an outline, " +
      "also reports `overlaps` (slides lying over each other), `overflow` (labels sticking " +
      "out of their shape) and `unframed.ids` (what is on no slide). They are measured, so " +
      "an empty list means none: to check a deck, one read is enough and a picture adds " +
      "nothing. One arrange_slides call puts all three right. For how something looks, use " +
      "view_drawing_image.",
    inputSchema: z.object({
      tabId,
      scope: z
        .enum(["all", "outline", "selection", "view"])
        .optional()
        .describe(
          '"all" (default; an outline when there is too much), "outline" (the slides), ' +
            '"selection" (what is selected, with the contents of selected frames) or "view" (what ' +
            "the window shows).",
        ),
      ids: z
        .array(z.string())
        .optional()
        .describe("Only these elements; a frame id lists that slide with everything in it."),
      find: z
        .string()
        .optional()
        .describe(
          "Only elements whose text or label contains this (case ignored), in a drawing of any " +
            "size. Each hit's frameId is its slide, named in `slides`.",
        ),
    }),
  },
  {
    name: "view_drawing_image",
    annotations: { readOnlyHint: true },
    description:
      "Render a drawing to a PNG image that you look at: how it looks, which a list of elements " +
      "does not show (an arrow through a box, a crowded corner, text that wraps badly). The " +
      "user sees nothing change. Pass the id of one slide: it fills the image and its text can " +
      "be read, while the whole of a large drawing comes out too small to check. Not for " +
      "finding slides that overlap or labels that spill out, before or after a fix: " +
      "read_drawing_json and arrange_slides report those.",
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
    annotations: { readOnlyHint: true },
    description:
      "Show the user part of the drawing: zooms and scrolls so the given ids (or the whole " +
      "drawing) fit in the window, never past 100%, and switches to that tab. No other tool " +
      "moves the view, so call it when the user should look at something: what you changed " +
      "or are explaining, with the ids that belong together. Nothing in the drawing or the " +
      "selection changes.",
    inputSchema: z.object({
      tabId,
      ids: z.array(z.string()).optional().describe("Elements or frames to fit."),
      highlight: z
        .boolean()
        .optional()
        .describe('Also outline those ids for a moment, to point at them ("these three boxes").'),
    }),
  },
  {
    name: "export_image",
    description:
      "Save the drawing as a PNG or SVG file named after it (plan.excalidraw -> plan.png), " +
      "e.g. for a README: use it instead of a screenshot. It goes in the user's export " +
      "folder, else beside the drawing, never over another drawing's image: tell the user " +
      "the returned path. The drawing must have been saved once. The file carries the " +
      "drawing, so it can be opened and edited again.",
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
      "Draw anything with boxes and arrows (a flow, a process, a decision tree, an " +
      "architecture) from nodes and edges. You give the structure; the app lays it out in " +
      "one direction and places it beside what is already drawn. With a `title` it is one " +
      "slide, a titled frame whose id comes back as `slide`; the reply shows it as a " +
      "picture and says where it is in the deck. To change a slide, send the whole diagram " +
      "again with `replace`: what was added to it by hand is kept. Slides are separate: " +
      "only when the user wants one diagram built up or walked through over several slides, " +
      "draw each stage as its own slide with `continues` and the same node ids.",
    inputSchema: z.object({
      tabId,
      nodes: z
        .array(
          z.object({
            id: z.string(),
            label: z
              .string()
              .max(400)
              .optional()
              .describe("The words in the box. Defaults to the id; long ones are wrapped."),
            note: z
              .string()
              .max(400)
              .optional()
              .describe(
                "Smaller text beside the box, for what its label doesn't say (\"12-hour preview, not " +
                  'logged").',
              ),
            kind: z
              .enum(["step", "start", "end", "decision", "data"])
              .optional()
              .describe(
                "Sets the shape: step (box, default), start and end (oval), decision (diamond), data " +
                  "(dashed box: a file, a table, saved state).",
              ),
            actor: z
              .string()
              .max(80)
              .optional()
              .describe(
                'Who does the step ("Customer", "Agent", "Database"). Each actor gets its own colour ' +
                  "and a key is drawn, so don't pick colours yourself.",
              ),
            highlight: z
              .boolean()
              .optional()
              .describe(
                "A thick red outline, for the one box the slide is about (the step that fails).",
              ),
            shape: z
              .enum(["rectangle", "ellipse", "diamond"])
              .optional()
              .describe("Overrides kind's shape."),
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
            label: z.string().max(200).optional().describe('Words on the arrow: "yes".'),
            style: z.enum(["solid", "dashed", "dotted"]).optional(),
            twoWay: z
              .boolean()
              .optional()
              .describe("A head at each end. For a label each way, give two edges instead."),
          }),
        )
        .max(160)
        .optional(),
      groups: z
        .array(
          z.object({
            id: z.string(),
            label: z.string().optional().describe("Its title."),
            nodes: z.array(z.string()).min(1).describe("Its node ids."),
          }),
        )
        .max(20)
        .optional()
        .describe(
          'Boxes drawn around related nodes, laid out together, e.g. "Control plane". A node is ' +
            "in at most one.",
        ),
      direction: z
        .enum(["LR", "TB", "RL", "BT"])
        .optional()
        .describe(
          "Which way it reads: LR (default; pipelines, timelines) or TB (steps with decisions, " +
            "trees).",
        ),
      title: z
        .string()
        .max(200)
        .optional()
        .describe("Makes the diagram one slide with this title."),
      replace: z
        .string()
        .optional()
        .describe(
          "Slide (frame) to redraw with this diagram. It keeps its place, and its title unless " +
            "you give a new one.",
        ),
      continues: z
        .string()
        .optional()
        .describe(
          "The slide this one is the next stage of, which must be next to it in the deck. Nodes " +
            "with the same id on both are the same thing: presented, they move to their new place " +
            "while new ones fade in. Redrawing with `replace` and no `continues` removes the " +
            "link.",
        ),
      ...slidePlace,
      image: slideImage,
    }),
  },
  {
    name: "draw_table",
    description:
      "Draw a small table as one slide with every cell a box of its own. Only for when the " +
      "cells must be separate shapes: arrows point at single cells, or the user will " +
      "restyle them one by one. For any other table use insert_table. You give the cells; " +
      "the app sizes and places them. Redraw with `replace`.",
    inputSchema: z.object({
      tabId,
      title: z
        .string()
        .max(200)
        .optional()
        .describe("The slide's title. Required unless replacing."),
      columns: z
        .array(z.string().max(200))
        .max(12)
        .optional()
        .describe('Column headings, drawn as a coloured row; "" leaves one out.'),
      rows: z
        .array(z.array(z.string().max(1000)).max(12))
        .min(1)
        .max(60)
        .describe('Rows of cells, left to right; "" leaves a cell empty.'),
      replace: z.string().optional().describe("Id of a slide (frame) to redraw with this table."),
      ...slidePlace,
      image: slideImage,
    }),
  },
  {
    name: "arrange_slides",
    description:
      "Tidy a drawing in one step and lay its slides out in rows: to change how the deck is " +
      "set out, or to put right what the outline reports. Labels sticking out of their " +
      "shape are placed again (`refit`), what lies on a slide without being in its frame is " +
      "put in it (`framed`), and slides are laid out so none overlap; a drawing without " +
      "slides is tidied too. The reply's `overlaps` and `overflow` are what is still wrong " +
      "afterwards (empty: nothing), so don't read the outline again. Rarely needed after an " +
      "edit: one that leaves a slide over another arranges the deck itself and says " +
      "`arranged`. With no arguments each section is a row of its own and slides in no " +
      "section fill rows evenly. Slides keep their contents and sections, and the user's " +
      "view stays on their slide. Sections, skipping and title slides are set with " +
      "update_slides.",
    inputSchema: z.object({
      tabId,
      order: z
        .array(z.string())
        .optional()
        .describe(
          "Slide ids to put first, in this order, which is also the order they are presented " +
            "in; the rest follow as they were.",
        ),
      rows: z
        .array(z.array(z.string()).max(20))
        .max(30)
        .optional()
        .describe(
          "Instead of order: the slides of each row, when rows should not follow sections: " +
            '[["a", "b"], ["c"]].',
        ),
      perRow: z
        .number()
        .int()
        .min(1)
        .max(20)
        .optional()
        .describe("The most slides in a row; a longer section wraps."),
      gap: z.number().min(40).max(600).optional().describe("Space between slides, default 120."),
    }),
  },
  {
    name: "update_slides",
    description:
      "Change what the deck says about its slides: a slide's section, whether it is skipped " +
      "when presenting (it stays in the drawing), and its place in the order. Neighbouring " +
      "slides with the same section name form a section, shown under a heading in the " +
      "Slides panel; `sections` works on whole sections, and sections given together follow " +
      "each other in the order given. Nothing moves on the canvas: after a change of section " +
      "or order, call arrange_slides (no arguments) so the rows follow.",
    inputSchema: z.object({
      tabId,
      slides: z
        .array(
          z.object({
            id: z.string().describe("A slide (frame) id."),
            section: z
              .string()
              .max(120)
              .nullable()
              .optional()
              .describe("The section to put it in; null takes it out of its section."),
            skip: z.boolean().optional().describe("true leaves it out when presenting."),
            after: z
              .string()
              .nullable()
              .optional()
              .describe(
                "Present it right after this slide (null: first), in that slide's section unless one " +
                  "is given.",
              ),
          }),
        )
        .max(100)
        .optional(),
      sections: z
        .array(
          z.object({
            title: z.string().min(1).max(120).describe("The section's name."),
            slides: z
              .array(z.string())
              .max(60)
              .optional()
              .describe(
                "Its slides, in order, without its title slide: they are put next to each other, and " +
                  "slides left out leave the section. Needed for a new section.",
              ),
            skip: z.boolean().optional().describe("Skip, or stop skipping, all of its slides."),
            titleSlide: z
              .boolean()
              .optional()
              .describe(
                "true adds a slide showing just the section's name, first in it; false deletes the " +
                  "one it has.",
              ),
            rename: z
              .string()
              .max(120)
              .nullable()
              .optional()
              .describe("Its new name; null removes the section and keeps its slides."),
          }),
        )
        .max(30)
        .optional(),
    }),
  },
  {
    name: "add_elements",
    description:
      "Add shapes, text, arrows, lines, freehand strokes and frames at the coordinates you " +
      "give: for notes and callouts, or a layout the other tools can't make (draw_diagram " +
      "places boxes and arrows for you). Arrows given `from`/`to` stay attached to those " +
      "shapes, new or already in the drawing. Every frame is a slide: to turn what is " +
      "already drawn into one, add a frame with those ids as its `children`.",
    inputSchema: z.object({
      tabId,
      elements: z.array(elementSpec).min(1).max(200),
      placement: z
        .enum(["exact", "auto"])
        .optional()
        .describe(
          '"exact" (default) keeps your coordinates; "auto" moves the new elements as a group ' +
            "beside the drawing, unless an arrow or frame ties them to it.",
        ),
    }),
  },
  {
    name: "update_elements",
    description:
      "Move, resize, rotate, restyle or retext existing elements by id (ids come from " +
      "read_drawing_json), put them in a frame or take them out, group or lock them, link " +
      "them, crop a picture, or change what they are drawn over (`layer`). `updatedIds` in " +
      "the reply are the ones changed: no read or picture is needed to confirm a new label " +
      "or colour.",
    inputSchema: z.object({ tabId, updates: z.array(elementUpdate).min(1).max(200) }),
  },
  {
    name: "delete_elements",
    annotations: { destructiveHint: true },
    description:
      "Delete elements by id. Deleting a shape also deletes its label. A frame's id means the " +
      "slide: deleting it deletes everything in it.",
    inputSchema: z.object({ tabId, ids: z.array(z.string()).min(1).max(500) }),
  },
  {
    name: "insert_math",
    description:
      "Put a LaTeX formula into a drawing (an equation, a matrix, a sum) as a picture that " +
      "keeps its LaTeX: read_drawing_json lists it with `latex`, and the user can " +
      "double-click it to edit. Base and AMS LaTeX work; LaTeX that can't be read is an " +
      "error and nothing is added. Change one by passing its id as `replace`.",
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
      frameId: onSlideId,
    }),
  },
  {
    name: "plot_graph",
    description:
      "Plot functions of x as a graph with a grid, axes and tick labels, e.g. a curve next " +
      'to its formula. Write functions as people do: "2x^2 - 3", "sin(2x)", "|x - 1|", ' +
      '"e^(-x^2)", "ln(x)"; log is base 10. Several share one graph, with a key. The ' +
      "picture keeps its functions (`graph` in read_drawing_json; the user can double-click " +
      "it to edit). Change one by passing its id as `replace` with the full new functions " +
      "and ranges.",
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
      frameId: onSlideId,
    }),
  },
  {
    name: "insert_code",
    description:
      "Put a block of source code into a drawing, syntax-highlighted in a monospace font, " +
      "e.g. the function a diagram explains. The picture keeps its code (`code` in " +
      "read_drawing_json; the user can double-click it to edit). Change one by passing its " +
      "id as `replace` with the full new code.",
    inputSchema: z.object({
      tabId,
      code: z.string().min(1).max(20000).describe("The code, without Markdown fences."),
      language: z
        .string()
        .optional()
        .describe(
          "cpp, python, markdown, c, javascript, typescript, bash, json, yaml, sql or plaintext " +
            "(default, or the replaced block's); aliases such as c++ or md work.",
        ),
      x: z.number().optional().describe("Left edge."),
      y: z.number().optional().describe("Top edge."),
      fontSize: z
        .number()
        .min(8)
        .max(48)
        .optional()
        .describe("Text size in px, default 16. New blocks only."),
      replace: z.string().optional().describe("Id of a code block to redraw with this code."),
      frameId: onSlideId,
    }),
  },
  {
    name: "insert_table",
    description:
      "The tool for a table: one picture of things compared by their attributes, a log of " +
      "steps and what each found, cases and their outcomes, or rows of data. A column's " +
      "`type` decides how its cells are drawn, and is worked out from them when left out. " +
      "`highlight` marks the rows that matter, `footer` is a last row in your own words (a " +
      "rule, a result), and a column's `calculate` puts a count or sum under it. For rows " +
      "in a file (CSV, TSV, JSON, JSON Lines), don't read the file and type its rows out: " +
      "give `file`. It shows one page of the matching rows, and the reply says how many " +
      "matched and how many pages there are; draw another `page` on a slide of its own, or " +
      "over this one with `replace`. The picture keeps its table (`table` in " +
      "read_drawing_json; the user can double-click it to edit cells). For a slide of its " +
      "own, add a titled frame with add_elements first and pass its id as `frameId`. To " +
      "change a table (a row added or taken out, a status changed, a total wanted), pass " +
      "its id as `replace` with the full new table. Use draw_table only when each cell must " +
      "be a box of its own for arrows to point at.",
    // the file is read and cut down to a page here, by the bridge: the app is sent a table
    prepare: prepareTable,
    inputSchema: z.object({
      tabId,
      kind: z.enum(["general"]).optional().describe('Only "general" so far (the default).'),
      title: z.string().max(200).optional().describe("A caption over the table."),
      columns: z
        .array(
          z.object({
            name: z.string().max(100).describe("The heading."),
            type: z
              .enum(["text", "code", "number", "badge", "check"])
              .optional()
              .describe(
                "text (wraps), code (monospace: ids, tool names, dates), number (right-aligned), " +
                  "badge (a coloured pill for a status or other value from a small set: the " +
                  "same value always gets the same colour, and yes/ok/no/denied/medium/low the " +
                  "colours they suggest) or check (a ticked or empty box, from true/false).",
              ),
            align: textAlign
              .optional()
              .describe("Default: numbers right, checks centred, else left."),
            colors: z
              .record(
                z.string(),
                z.enum([
                  "green",
                  "red",
                  "yellow",
                  "gray",
                  "blue",
                  "violet",
                  "orange",
                  "teal",
                  "pink",
                ]),
              )
              .optional()
              .describe('Badge columns: a colour for a value, e.g. { "high": "red" }.'),
            calculate: z
              .enum(["count", "unique", "sum", "average", "min", "max", "checked"])
              .optional()
              .describe(
                "Shown under the column, worked out from its cells (with `file`: those of the page " +
                  "shown).",
              ),
          }),
        )
        .min(1)
        .max(12)
        .optional()
        .describe(
          "Needed with `rows`. With `file`, optional: the file's columns to show, by name, in " +
            "this order, with their types (default: its first twelve).",
        ),
      rows: z
        .array(
          z
            .array(z.union([z.string().max(500), z.number(), z.boolean(), z.null()]))
            .min(1)
            .max(12),
        )
        .min(1)
        .max(100)
        .optional()
        .describe(
          'Rows of cells, one per column, left to right; "" or null leaves a cell empty. ' +
            "Leave out when the rows come from `file`.",
        ),
      file: z
        .object({
          path: z
            .string()
            .min(1)
            .describe(
              "Path of a CSV, TSV, JSON or JSON Lines file: absolute, or starting with ~/.",
            ),
          where: z
            .array(
              z.object({
                column: z.string().describe("A column of the file, by name."),
                how: z.enum([
                  "contains",
                  "lacks",
                  "is",
                  "isNot",
                  "starts",
                  "ends",
                  "more",
                  "less",
                  "atLeast",
                  "atMost",
                  "empty",
                  "filled",
                ]),
                value: z
                  .union([z.string().max(500), z.number(), z.boolean()])
                  .optional()
                  .describe("What to compare with; not needed for empty and filled."),
              }),
            )
            .max(20)
            .optional()
            .describe("Only rows where every one of these holds. Case is ignored."),
          rowsPerPage: z
            .number()
            .int()
            .min(1)
            .max(100)
            .optional()
            .describe(
              "Rows a page, default 25. Don't raise it to fit everything: past about 30 rows a " +
                "table is too tall to read. Say how many pages there are and add more beside it if " +
                "asked.",
            ),
          page: z.number().int().min(1).optional().describe("Page of the matching rows, from 1."),
          headed: z
            .boolean()
            .optional()
            .describe("false when the file's first row is data, not column names."),
        })
        .optional()
        .describe(
          "Rows from a file instead of `rows`, one page at a time. The picture says which it " +
            'shows ("rows 26–50 of 312").',
        ),
      highlight: z
        .array(z.number().int().min(1))
        .max(100)
        .optional()
        .describe("Rows to mark, counted from 1."),
      footer: z
        .array(z.string().max(300))
        .max(12)
        .optional()
        .describe('A last row in your own words, one cell per column ("" for none).'),
      index: z.boolean().optional().describe("true numbers the rows, from 1."),
      totalRows: z
        .number()
        .int()
        .min(1)
        .optional()
        .describe('How many rows there are in all when only some are given ("6 of 41 rows").'),
      firstRow: z
        .number()
        .int()
        .min(1)
        .optional()
        .describe('With totalRows: the place of the first row given ("rows 26–50 of 312").'),
      note: z
        .string()
        .max(300)
        .optional()
        .describe('A small line under the table, e.g. "oldest first; highlighted: denied".'),
      fontSize: z.number().min(10).max(60).optional().describe("Text size in px, default 20."),
      x: z.number().optional().describe("Left edge."),
      y: z.number().optional().describe("Top edge."),
      replace: z.string().optional().describe("Id of a table picture to redraw with this table."),
      frameId: onSlideId,
    }),
  },
  {
    name: "insert_image",
    description:
      "Put an image file into a drawing: a screenshot you took, a photo, a chart you " +
      "rendered (PNG, JPEG, GIF or WebP, at most 16 MB). It is copied into the drawing, so " +
      "the file can be deleted afterwards; one larger than the user allows is shrunk, and " +
      "`pixels` in the reply is the size kept. Always give `description`: read_drawing_json " +
      "lists it, which is how you or another agent later know what the picture shows " +
      "without rendering it.",
    // the file is read here, by the bridge, and its bytes are what the app is sent
    prepare: ({ path, ...rest }, read = readImageFile) => ({ ...rest, ...read(path) }),
    inputSchema: z.object({
      tabId,
      path: z.string().min(1).describe("Path of the image file: absolute, or starting with ~/."),
      description: z
        .string()
        .max(500)
        .optional()
        .describe('What the picture shows, e.g. "Login page with the error banner".'),
      source: z
        .string()
        .max(2000)
        .optional()
        .describe(
          "Where it can be found again, e.g. the URL of the page in a screenshot. Not the " +
            "file's path.",
        ),
      x: z.number().optional().describe("Left edge."),
      y: z.number().optional().describe("Top edge."),
      width: z
        .number()
        .min(16)
        .max(4000)
        .optional()
        .describe(
          "Width on the canvas; the height follows. Default: its own size, shrunk to fit 720 by " +
            "720.",
        ),
      frameId: onSlideId,
    }),
  },
  {
    name: "insert_video",
    description:
      "Put a video file on the canvas for the user to watch: a screen recording of what you " +
      "built, a test run, a demo (MP4, MOV, M4V or WebM, any size). The app copies it into " +
      "the user's drawings folder and the drawing links to that copy (`path` in the reply), " +
      "so your file can be deleted afterwards; nothing is overwritten. Always give " +
      "`description`: read_drawing_json lists it, which is how you or another agent later " +
      "know what the video shows. You can't watch it: view_video_frames shows you stills. " +
      "To compare versions, insert each recording and label it with add_elements. Deleting " +
      "it from the drawing leaves the file.",
    // the bridge works out which file is meant; the app is sent its full path
    prepare: ({ path, ...rest }, resolve = resolveVideoFile) => ({ ...rest, ...resolve(path) }),
    inputSchema: z.object({
      tabId,
      path: z
        .string()
        .min(1)
        .describe(
          "Path of the video file: absolute, starting with ~/, or relative to your folder.",
        ),
      description: z
        .string()
        .max(500)
        .optional()
        .describe('What the video shows, e.g. "Checkout flow after the fix, 40 s".'),
      x: z.number().optional().describe("Left edge."),
      y: z.number().optional().describe("Top edge."),
      width: z
        .number()
        .min(64)
        .max(4000)
        .optional()
        .describe(
          "Width on the canvas; the height follows. Default: its own size, shrunk to fit 720 by " +
            "720.",
        ),
      frameId: onSlideId,
    }),
  },
  {
    name: "view_video_frames",
    annotations: { readOnlyHint: true },
    description:
      "Look at a video on the canvas: still pictures, each labelled with its second. You " +
      "cannot watch a video, so this is how you see one. When the user pauses on what they " +
      'mean and says "this", "here" or "this part is wrong", call it with only the video\'s ' +
      "id: you get the frame they are on. For what leads up to it or follows, ask for " +
      "`count` frames `step` seconds apart. To look through a whole video " +
      "(read_drawing_json gives its `video.length`), take a few spread over it, then closer " +
      "ones where something happens. It never moves the user's player. view_drawing_image " +
      "shows a video only as an empty box.",
    inputSchema: z.object({
      tabId,
      id: z.string().describe("The video's element id, from read_drawing_json or insert_video."),
      at: z
        .number()
        .min(0)
        .optional()
        .describe(
          "The second to look at. Default: where the user is in the video (0 if unplayed).",
        ),
      count: z
        .number()
        .int()
        .min(1)
        .max(6)
        .optional()
        .describe("How many frames, centred on `at`. Default 1."),
      step: z
        .number()
        .min(0.1)
        .max(600)
        .optional()
        .describe("Seconds between frames when count is more than 1. Default 1."),
    }),
  },
  {
    name: "new_tab",
    description:
      "Get an empty Untitled tab and make it active: a blank one that is already open, else " +
      "a new one. Only when you are about to draw something that belongs in its own " +
      "drawing; close_tab it if you end up not using it, and save_as to keep it. Fails, " +
      "replacing nothing, when the window already has 8 tabs.",
    inputSchema: z.object({}),
  },
  {
    name: "close_tab",
    annotations: { destructiveHint: true },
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
      "Save an Untitled drawing as a .excalidraw file in the user's drawings folder, where " +
      "it then autosaves. You name it; the app never overwrites (a taken name gets -1, -2, " +
      "...): tell the user the returned path. Fails for a drawing that already has a file, " +
      "and when the user has no drawings folder set. Save a new drawing once it has content " +
      "worth keeping.",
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

// The app's reply -> MCP tool result. Errors come back as tool errors an assistant can read and fix.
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
  // a video's frames: each picture after a line saying which second it is
  if (Array.isArray(result.frames)) {
    const { frames, ...rest } = result;
    return {
      content: [
        { type: "text", text: JSON.stringify({ ...rest, frames: frames.map((f) => f.seconds) }) },
        ...frames.flatMap((frame) => [
          { type: "text", text: `${frame.seconds} s` },
          { type: "image", data: frame.data, mimeType: "image/jpeg" },
        ]),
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
