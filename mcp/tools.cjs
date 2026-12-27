const z = require("zod/v4");
const { readImageFile } = require("./imageFile.cjs");
const { prepareTable } = require("./tableFile.cjs");
const { resolveVideoFile } = require("./videoFile.cjs");

// The tools an assistant sees. Each one forwards to the running app; the app checks everything
// again, so these schemas are for an assistant's benefit (clear inputs) as much as for safety.

const tabId = z
  .string()
  .optional()
  .describe("Tab id from list_tabs. Leave out to use the active tab of the focused window.");

const color = z.string().describe('A CSS hex color such as "#1971c2", or "transparent".');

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
const fontFamily = z
  .enum(["hand-drawn", "normal", "code"])
  .describe('Font of text and labels: "hand-drawn" (default), "normal" or "code".');
const textAlign = z.enum(["left", "center", "right"]);

const slideImage = z
  .boolean()
  .optional()
  .describe("The reply includes a picture of the slide; false leaves it out.");

// Where a drawn slide goes in the deck. Given any, the deck is arranged around it in the
// same step, so no update_slides or arrange_slides call is needed after.
const slidePlace = {
  after: z
    .string()
    .nullable()
    .optional()
    .describe(
      "Put the slide right after this slide in the deck (null: first) and arrange the deck. " +
        "It joins that slide's section unless you give one. Left out, a new slide is last.",
    ),
  section: z
    .string()
    .optional()
    .describe(
      "The section to put the slide in: after its last slide unless `after` says where. The " +
        "deck is then arranged.",
    ),
  skip: z.boolean().optional().describe("true leaves the slide out when presenting."),
};

// For a formula, graph or code block: the slide it belongs on.
const onSlideId = z
  .string()
  .optional()
  .describe(
    "Id of the slide (frame) to put it on. Without x/y it goes under what the slide already " +
      "holds, and the slide grows to hold it. New ones only.",
  );

const elementSpec = z.object({
  id: z.string().optional().describe("Your own id for this element, so arrows can point at it."),
  type: z
    .enum(["rectangle", "ellipse", "diamond", "text", "arrow", "line", "draw", "frame"])
    .describe('"draw" is a freehand stroke through `points`, as the pen tool makes.'),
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
    .max(2000)
    .optional()
    .describe(
      "For arrows and lines: waypoints relative to x/y, from first to last, so the line bends " +
        "(e.g. [[0,0],[0,80],[200,80]]). With from/to, only the middle points are used as bends. " +
        'For "draw": the stroke itself, many points close together (a circled word, an underline, a tick).',
    ),
  elbowed: z
    .boolean()
    .optional()
    .describe(
      "Arrows: true makes a right-angle (elbow) arrow, which runs along and down in straight " +
        "steps and keeps doing so when its shapes move. Give from/to; points are not needed.",
    ),
  angle: z.number().optional().describe("Rotation in radians."),
  corners: corners
    .optional()
    .describe("Rectangles (round unless said) and diamonds (sharp unless said)."),
  locked: z
    .boolean()
    .optional()
    .describe("true: the user can't select or move it until it is unlocked (a backdrop, a grid)."),
  link: webLink.optional().describe("A web address the element opens when its link is clicked."),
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
  description: z
    .string()
    .max(500)
    .optional()
    .describe(
      "Images only: what the picture shows, kept with it and listed by read_drawing_json. Set " +
        "it on a picture the user pasted once you have looked at it (view_drawing_image with " +
        'its id). "" removes it.',
    ),
  source: z
    .string()
    .max(2000)
    .optional()
    .describe(
      "Images only: where the picture came from, e.g. the URL of the page in a screenshot. " +
        '"" removes it.',
    ),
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
      "Images only: the part of the picture to show, in shares of the whole picture: x and y " +
        "of its top-left corner, and its width and height, each 0 to 1 ({ x: 0, y: 0, width: " +
        "0.5, height: 1 } is the left half). Always of the whole picture, also when it is " +
        'already cropped. What is kept stays where it is, at the same scale. "none" shows the ' +
        "whole picture again. Look at the picture first (view_drawing_image with its id).",
    ),
  linkTo: z
    .string()
    .optional()
    .describe(
      "Make a click on this element go to the slide another element is on (its id, or a " +
        'slide\'s id): while presenting, and from its link in the drawing; "none" removes the link. ' +
        "Use it to tie a step to the detail it refers to on another slide.",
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
      'Any name: elements given the same group are selected and moved together; "none" ' +
        "takes the element out of its group.",
    ),
  corners: corners.optional().describe("Rectangles and diamonds: round or sharp corners."),
  locked: z
    .boolean()
    .optional()
    .describe("true: the user can't select or move it until it is unlocked; false unlocks it."),
  layer: z
    .enum(["front", "back", "forward", "backward"])
    .optional()
    .describe(
      "What it is drawn over: to the front or back of everything on its slide (or of everything " +
        "on no slide), or one step forward or backward. Its label, and a slide's contents, go with it.",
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
      "List the drawings open in excalidraw-mac: tab id, name, file path, whether it has unsaved " +
      "changes, which tab is active, and `empty: true` for an Untitled tab with nothing in it. " +
      "Start here to find the drawing to work on. `preferences` is what the user wrote down " +
      "about how they want drawings made (how much goes on a slide, wording, layout): follow it " +
      "in everything you draw. It comes from excalidraw.preferences.md in the folder you are " +
      "working in (`preferences.path`); when the user tells you a lasting preference, offer to " +
      "write it there.",
    inputSchema: z.object({}),
  },
  {
    name: "read_drawing_json",
    annotations: { readOnlyHint: true },
    description:
      "Read a drawing as data: its elements (id, type, position, size, text or label, colors, " +
      "arrow connections), what the user has selected, the slide they have picked and what part " +
      "of the canvas they can see. Use it before editing an existing drawing: it is where ids " +
      'come from. When the user says "this", "these" or "here", they mean `selection`; if ' +
      'nothing is selected, what is in `view` (its inView is "all", the ids in view, or a ' +
      "count). `slide` is the slide they have picked: the one on screen while presenting, or " +
      'else the one chosen in the Slides panel (null when none is). It is what "this slide" ' +
      'means, and scope "selection" lists its contents when nothing on the canvas is selected. ' +
      "A large drawing comes back as an outline: its slides (frames) with their ids, titles, " +
      "sections and how much each holds. It also says what looks wrong, so no picture is " +
      "needed to check a deck: `overlaps` (pairs of slides lying over each other; " +
      "`overflow` (shapes whose label sticks out) and `unframed.ids` (what is on no slide); " +
      "one arrange_slides call puts all three right. Read one slide by passing its id in `ids`, or find " +
      "elements by their words with `find`. For how something looks, use view_drawing_image.",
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
    annotations: { readOnlyHint: true },
    description:
      "Render a drawing to a PNG image that you look at: how it looks, which a list of elements " +
      "does not show (an arrow through a box, a crowded corner, text that wraps badly). The " +
      "user sees nothing change. Pass the id of one slide: it fills the image and its text can " +
      "be read, while the whole of a large drawing comes out too small to check.",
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
      "Show the user part of the drawing: the only tool that moves their view. It zooms and " +
      "scrolls so the given element or frame ids (or the whole drawing) fit in the window, " +
      "never past 100%, and switches to that tab. No other tool moves the view, so call this " +
      "when the user should look at something: what you changed, or what you are explaining. " +
      "Give the ids that belong together, so related things are on screen at once. With " +
      'highlight, those elements are also outlined for a moment, to point at them ("these three ' +
      "boxes\"). Nothing in the drawing or the user's selection changes.",
    inputSchema: z.object({
      tabId,
      ids: z.array(z.string()).optional().describe("Only fit these elements (or frames)."),
      highlight: z
        .boolean()
        .optional()
        .describe("Also outline the given ids for a moment, so the user sees which you mean."),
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
      "Draw anything with boxes and arrows (a flow, a process, a decision tree, an " +
      "architecture) from nodes and edges. You give the structure; the app does the layout, in " +
      "one direction with no crossing back and forth, and places it beside what is already in " +
      "the drawing. Give a `title` and it is one slide: a titled frame whose id comes back as " +
      "`slide`, last in the deck unless you say where with `after` or `section` (the reply says where it is). To change a slide, send the whole diagram again with " +
      "`replace`: what this tool drew is redrawn in the same place, and anything added to the " +
      "slide by hand is kept. Slides are separate unless you say otherwise: only when the user " +
      "wants one diagram built up or walked through over several slides, draw each stage as " +
      "its own slide with `continues` set to the slide before it and the same node ids. The reply shows the slide as a picture, and `inView` says whether " +
      "the user can see it.",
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
                "Smaller text beside the box (to its right when the flow runs down, under it " +
                  "when it runs across), for what its label doesn't say " +
                  '("12-hour preview, not logged").',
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
              .max(80)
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
            label: z.string().max(200).optional().describe('Words on the arrow: "yes".'),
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
        .max(200)
        .optional()
        .describe("Makes the diagram one slide with this title."),
      replace: z
        .string()
        .optional()
        .describe(
          "Id of a slide (frame) to redraw with this diagram. Everything in it is replaced; the " +
            "slide keeps its place, its order and its title unless you give a new one.",
        ),
      continues: z
        .string()
        .optional()
        .describe(
          "Id of the slide this one is the next stage of. A node with the same id on both is " +
            "then the same thing: presented one after the other, it moves to its new place " +
            "while new nodes fade in, and read_drawing_json shows the pair with the same " +
            "`sameAs`. The two slides must be next to each other in the deck. Leave it out for " +
            "a diagram of its own; redrawing with `replace` and no `continues` removes the link.",
        ),
      ...slidePlace,
      image: slideImage,
    }),
  },
  {
    name: "draw_table",
    description:
      "Draw a small table as one slide with every cell a box of its own. Use it only when the " +
      "cells have to be separate shapes: arrows point at single cells, or the user will " +
      "restyle them one by one. For any other table (things compared, steps with what each " +
      "found, cases and outcomes, rows of data) use insert_table, which draws one picture " +
      "with coloured statuses, ticks, marked rows and totals. You give the cells; the " +
      "app sizes and places them. Redraw with `replace`, as with draw_diagram.",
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
      "Tidy a drawing in one step, and lay its slides out in rows: use it to change how the " +
      "deck is set out, or to put right what the outline reports. Labels that stick out of " +
      "their shape are placed again (`refit` in the reply), what lies on a slide without being " +
      "in its frame is put in it (`framed`), and the slides are laid out so none overlap; a " +
      "drawing without slides is tidied too. You rarely need it after an edit: a draw or edit " +
      "that leaves a slide over another arranges the deck itself and says `arranged`. Each slide moves " +
      "with everything in it, no slide changes section, and the " +
      "user's view stays on the slide they were looking at. With no arguments each section is a " +
      "row of its own (named by its title slide, or else by a label above the row) and slides " +
      "in no section fill rows evenly; arranged the same way twice, nothing moves. `order` also " +
      "changes the order slides are presented in. Sections, skipping and title slides are set " +
      "with update_slides.",
    inputSchema: z.object({
      tabId,
      order: z
        .array(z.string())
        .optional()
        .describe(
          "Slide (frame) ids to put first in the deck, in this order; the rest follow as they " +
            "were. Leave out to keep the current order.",
        ),
      rows: z
        .array(z.array(z.string()).max(20))
        .max(30)
        .optional()
        .describe(
          "Instead of order: the slides of each row, when rows should not follow the " +
            'sections: [["a", "b", "c"], ["d", "e"]].',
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
      "Change what the deck says about its slides without moving any of them: which section a " +
      "slide is in, whether it is skipped when presenting (reference material stays in the " +
      "drawing but is not shown), and where it comes in the order. Neighbouring slides with the " +
      "same section name form a section, which the Slides panel shows under a heading. " +
      "`sections` works on whole sections: who is in one, skipping it, its title slide, its " +
      'name. read_drawing_json with scope "outline" shows each slide\'s section, which are ' +
      "skipped and which are title slides. Nothing moves on the canvas: call arrange_slides " +
      "afterwards if the rows should follow.",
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
                "Present it right after this slide (null: first). It joins that slide's " +
                  "section unless you give one.",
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
                "Its slides, in order: they are put in the section and next to each other in " +
                  "the deck, and slides of the section left out leave it. Needed to make a " +
                  "new section. Don't list its title slide.",
              ),
            skip: z.boolean().optional().describe("Skip, or stop skipping, all of its slides."),
            titleSlide: z
              .boolean()
              .optional()
              .describe(
                "true adds a slide showing just the section's name, first in the section " +
                  "(placed beside it; nothing else moves); false deletes the one it has.",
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
      "Add shapes, text, arrows, lines, freehand strokes and frames to a drawing at the coordinates you give: for " +
      "notes and callouts on a drawing, or a layout the other tools can't make. For boxes and " +
      "arrows draw_diagram places things for you, and for rows and columns draw_table. Arrows " +
      "attach to shapes named by `from`/`to`, whether made in this call or already in the " +
      "drawing (ids from read_drawing_json), so they follow the shapes when moved. Every frame " +
      "is a slide: to turn part of a drawing into one, add a frame with the ids of what is " +
      "there as its `children`. `inView` in the reply says whether the user can see what was " +
      "added.",
    inputSchema: z.object({
      tabId,
      elements: z.array(elementSpec).min(1).max(200),
      placement: z
        .enum(["exact", "auto"])
        .optional()
        .describe(
          '"exact" (default) keeps your coordinates. "auto" moves the new elements as a group ' +
            "beside the existing drawing, unless an arrow or a frame connects them to it.",
        ),
    }),
  },
  {
    name: "update_elements",
    description:
      "Move, resize, rotate, restyle or retext existing elements by id (ids come from read_drawing_json), " +
      "put them in a frame or take them out, group or lock them, link them, crop a picture, " +
      "or change what they are drawn over (`layer`).",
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
      frameId: onSlideId,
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
      frameId: onSlideId,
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
      "x/y it goes in the middle of the user's view, or with `frameId` under what that slide holds. To change a block, pass its id as " +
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
      frameId: onSlideId,
    }),
  },
  {
    name: "insert_table",
    description:
      "The tool for a table. Puts a general-purpose table into a drawing as one picture: " +
      "things compared by their attributes, a log of steps and what each found, cases and " +
      "their outcomes, or rows of data. Columns have a type that decides how cells are drawn: text (wraps), code (ids, " +
      "tool names, dates: monospace), number (right-aligned, digits grouped), badge (a " +
      "coloured pill for a value from a small set, such as a status: the same value always " +
      "gets the same colour, and yes/ok/no/denied/medium/low get the colours they suggest) " +
      "and check (a ticked or empty box, from true/false). Left out, a column's type is " +
      "worked out from its cells. `highlight` marks the rows that matter, `footer` is a last " +
      "row in your own words (a rule, a result), and a column's `calculate` puts a count, " +
      "sum or the like under it. For part of a larger set of rows, give the rows that matter " +
      "and `totalRows`. For rows that are in a file (CSV, TSV, JSON, JSON Lines), don't read " +
      "the file and type its rows out: give `file` with its path, and `where` for the rows " +
      "wanted. A table shows one page of them (25 rows unless `rowsPerPage` says otherwise), " +
      "and the reply says how many matched and how many pages there are; ask for another with " +
      "`page`, on a slide of its own or over this one with `replace`. With a file, `columns` " +
      "is optional: it picks the file's columns by name, in the order given, and sets their " +
      "types; a `calculate` then adds up the page shown, not the whole file. The picture keeps its table: read_drawing_json lists it with `table`, and " +
      "the user can double-click it to edit the cells themselves. " +
      "Without x/y it goes in the middle of the user's view, or with `frameId` under what " +
      "that slide holds; for a slide of its own, add a titled frame with add_elements first " +
      "and pass its id. To change a table (a row added or taken out, a status changed, a " +
      "total wanted), pass its id as `replace` with the full new table; " +
      "it is redrawn in place, at the size the user gave it. Use draw_table instead only when " +
      "each cell must be a box of its own that arrows can point at. Each call is one undo step.",
    // the file is read and cut down to a page here, by the bridge: the app is sent a table
    prepare: prepareTable,
    inputSchema: z.object({
      tabId,
      kind: z
        .enum(["general"])
        .optional()
        .describe(
          'The kind of table. "general" (the default, and the only one so far) is a ' +
            "general-purpose table of any records.",
        ),
      title: z
        .string()
        .max(200)
        .optional()
        .describe("A caption over the table, e.g. the name of the data or the call it came from."),
      columns: z
        .array(
          z.object({
            name: z.string().max(100).describe("The heading."),
            type: z.enum(["text", "code", "number", "badge", "check"]).optional(),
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
              .describe("Shown under the column, worked out from its cells."),
          }),
        )
        .min(1)
        .max(12)
        .optional()
        .describe(
          "Needed with `rows`. With `file`: the file's columns to show, by name, in this " +
            "order (left out: its first twelve).",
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
              "How many rows a page (one table) shows. Default 25. Don't raise it to fit " +
                "everything: past about 30 rows a table is too tall to read. Draw the first " +
                "page, say how many pages there are, and add more pages beside it if asked.",
            ),
          page: z
            .number()
            .int()
            .min(1)
            .optional()
            .describe("Which page of the matching rows, from 1 (the default)."),
          headed: z
            .boolean()
            .optional()
            .describe("false when the file's first row is data, not column names."),
        })
        .optional()
        .describe(
          "Rows from a file, instead of `rows`: the rows that match, one page at a time. The " +
            'picture says which rows of how many it shows ("rows 26–50 of 312").',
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
        .describe(
          'How many rows there are in all, when only some are given: shown as "6 of 41 rows".',
        ),
      firstRow: z
        .number()
        .int()
        .min(1)
        .optional()
        .describe(
          'With totalRows: where in the whole list the first row given is, shown as "rows 26–50 of 312".',
        ),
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
      "Put an image file into a drawing: a screenshot you took, a photo, a chart you rendered. " +
      "Pass the path of a PNG, JPEG, GIF or WebP file of at most 16 MB. The picture is copied " +
      "into the drawing, so the file can be deleted afterwards; one larger than the user " +
      "allows (3840 px on its longer side unless they changed it) is shrunk, and `pixels` in " +
      "the reply is the size kept. Always give `description`: it is " +
      "kept with the picture and read_drawing_json lists it, which is how you or another agent " +
      "later know what the picture shows without rendering it. Without x/y it goes in the " +
      "middle of the user's view, or with `frameId` under what that slide holds. Move, resize " +
      "or delete it afterwards like any element. Each call is one undo step.",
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
          "Where the picture came from when it can be found again there, e.g. the URL of the " +
            "page in a screenshot. Not the file's path.",
        ),
      x: z.number().optional().describe("Left edge."),
      y: z.number().optional().describe("Top edge."),
      width: z
        .number()
        .min(16)
        .max(4000)
        .optional()
        .describe(
          "Width on the canvas; the height follows the picture's shape. By default its own " +
            "size, shrunk to fit 720 by 720.",
        ),
      frameId: onSlideId,
    }),
  },
  {
    name: "insert_video",
    description:
      "Put a video file on the canvas for the user to watch: a screen recording of what you " +
      "built, a test run, a demo. Pass the path of an MP4, MOV, M4V or WebM file of any size. " +
      "The drawing only links to the video. By default the file is first copied into the " +
      "user's drawings folder, under excalidraw-videos/<drawing name>/, and the link is to that " +
      "copy, so your own file can be deleted afterwards; `path` in the reply is where it is. " +
      "Nothing is overwritten: a different video with a taken name gets -1, -2, ... With " +
      "`copy: false` the link is to the file where it is, which then must stay there. The " +
      "user plays it in the app (it starts by itself if they turned that on). Always give " +
      "`description`: read_drawing_json lists it with the path, which is how you or another " +
      "agent later know what the video shows; view_video_frames shows you stills of it, and " +
      "view_drawing_image shows only its box. To compare versions, insert each recording and label it with " +
      "add_elements. Without x/y it goes in the middle of the user's view, or with `frameId` " +
      "under what that slide holds. Move, resize or delete it afterwards like any element " +
      "(deleting it leaves the file). Each call is one undo step.",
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
      copy: z
        .boolean()
        .optional()
        .describe(
          "false links to the file where it is instead of copying it into the user's " +
            "drawings folder. Default true.",
        ),
      x: z.number().optional().describe("Left edge."),
      y: z.number().optional().describe("Top edge."),
      width: z
        .number()
        .min(64)
        .max(4000)
        .optional()
        .describe(
          "Width on the canvas; the height follows the video's shape. By default its own " +
            "size, shrunk to fit 720 by 720.",
        ),
      frameId: onSlideId,
    }),
  },
  {
    name: "view_video_frames",
    annotations: { readOnlyHint: true },
    description:
      "Look at a video on the canvas: still pictures of it at the moments you name. You cannot " +
      "watch a video, so this is how you see one. The user pauses on what they mean and says " +
      '"this", "here", "this part is wrong": call it with only the video\'s id and you ' +
      "get the frame they are on (read_drawing_json gives each video's `video.at`, the second " +
      "they are at, and `video.length`). To see what leads up to it or follows, ask for " +
      "`count` frames `step` seconds apart; they are centred on `at`. To look through a whole " +
      "video, take a few spread over its length, then closer ones where something happens. " +
      "Each picture is labelled with its second. It never moves the user's player. Only for " +
      "videos: view_drawing_image is for the drawing, and shows a video as an empty box.",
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
