# How the MCP is used

A running list: what the user asks for, and the fewest tool calls that do it well. Each entry is general, so it
holds for any drawing.

It is kept for whoever changes the tools, and is not shown to agents yet. Use it two ways:

- **Before changing a tool:** every chain here must still work, in as few calls.
- **After a real session:** add what the user asked for if it isn't here. If the agent needed more calls than
  the entry says, or a workaround, fix the tool or its description, then the entry.

Every tool reads, writes or shows. A chain is usually read → write → show.

## Finding out

| The user asks                                         | Calls, in order                                                  | Notes                                                       |
| ----------------------------------------------------- | ---------------------------------------------------------------- | ----------------------------------------------------------- |
| "what's in this deck?", "which are the title slides?" | `read_drawing_json` scope `outline`                              | Sections, skipped and title slides are all in the outline   |
| "explain this", "what do you think of this slide?"    | `read_drawing_json` scope `selection` → `view_drawing_image` ids | "this" is the selection, else the slide picked in the panel |
| "where did we mention X?"                             | `read_drawing_json` find `X`                                     | Each hit's `frameId` is its slide                           |
| "how does slide Y look?"                              | `view_drawing_image` ids `[slide]`                               | One slide at a time: a whole deck is too small to read      |

## Drawing

| The user asks                                                            | Calls, in order                                                                                              | Notes                                                                                                             |
| ------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------- |
| "draw how X works" (a flow, steps, a tree)                               | `list_tabs` → `draw_diagram` with a title → `fit_view` ids `[slide]`                                         | The reply already shows the slide; no second look needed                                                          |
| "compare A and B", "list the steps and results"                          | `draw_table` with a title → `fit_view` ids `[slide]`                                                         | Rows and columns, not boxes                                                                                       |
| "build this up step by step", "walk me through this system part by part" | `draw_diagram` once per stage, each with a title, the same node ids, and `continues` set to the stage before | Presented, shared nodes move to their new place and new ones fade in. Without `continues` slides are never linked |
| "this slide is too wordy", "simplify this"                               | `read_drawing_json` ids `[slide]` → `draw_diagram` or `draw_table` `replace` → `fit_view`                    | Redrawn in place; what was added by hand stays                                                                    |
| "change this label", "make that box red"                                 | `read_drawing_json` selection → `update_elements`                                                            | One element: don't redraw the slide                                                                               |
| "add a note here"                                                        | `read_drawing_json` ids `[slide]` → `add_elements` with `frameId`                                            | Coordinates are kept as given                                                                                     |
| "keep it separate from what I have open"                                 | `new_tab` → draw → `save_as`                                                                                 |                                                                                                                   |

## The deck

| The user asks                             | Calls, in order                                                                      | Notes                                              |
| ----------------------------------------- | ------------------------------------------------------------------------------------ | -------------------------------------------------- |
| "add a slide after Y"                     | `draw_*` → `update_slides` slides `[{id, after: Y}]` → `arrange_slides` → `fit_view` | It joins Y's section; arrange puts it in that row  |
| "move this slide to the end of section S" | `update_slides` slides `[{id, after: last of S}]` → `arrange_slides` → `fit_view`    | One slide named, never the whole deck              |
| "group these into sections"               | `read_drawing_json` outline → `update_slides` sections → `arrange_slides`            | One row per section                                |
| "give each section a title slide"         | `update_slides` sections `[{title, titleSlide: true}]` → `arrange_slides`            |                                                    |
| "don't present the reference slides"      | `update_slides` sections `[{title, skip: true}]`                                     | They stay in the drawing; nothing moves            |
| "rename this section"                     | `update_slides` sections `[{title, rename}]`                                         | Its label and title slide follow                   |
| "these slides overlap", "tidy the deck"   | `arrange_slides` with no arguments                                                   | Keeps order and sections; run twice, nothing moves |
| "delete this slide"                       | `delete_elements` ids `[slide]` → `arrange_slides`                                   | A frame's id is the slide and everything in it     |

## Showing and keeping

| The user asks                                         | Calls, in order                                           | Notes                                                          |
| ----------------------------------------------------- | --------------------------------------------------------- | -------------------------------------------------------------- |
| "show me", "which part do you mean?", any explanation | `fit_view` with the ids that belong together, `highlight` | The only call that moves the view; the selection is left alone |
| "always do it like this from now on"                  | write it to `excalidraw.preferences.md` in the project    | Not a tool call: every later reply hands it back               |
| "I need this in the README"                           | `export_image`                                            | Tell the user the returned path                                |

## Seen going wrong

Kept so the same detour isn't designed back in.

| What happened                                      | What fixed it                                                    |
| -------------------------------------------------- | ---------------------------------------------------------------- |
| Every change ended with the whole deck zoomed out  | Writes never move the view; `fit_view` is its own call           |
| Moving one slide meant restating every section     | `update_slides` takes one slide; `arrange_slides` keeps sections |
| Deleting a slide took hundreds of element ids      | A frame's id deletes the slide                                   |
| An agent mid-session never saw the preferences     | They come with the next reply, not only with `list_tabs`         |
| A call in an older shape succeeded and did nothing | Unknown arguments are refused                                    |
| Slides came out wordy and snaking                  | The user's preferences file, not rules inside the tools          |
| Two tables drawn one after the other were linked   | Links only with `continues`; they show as `sameAs` in the read   |
| A redrawn slide grew over the row below, unnoticed | The reply names them in `overlaps`; then `arrange_slides`        |
| Longer words ran out of their box and their slide  | `update_elements` grows the box and the slide to fit             |
| A skipped slide read by id looked not skipped      | A frame read by id says `skipped` and `section`                  |
| Old labels spilling out of boxes went unnoticed    | The outline lists them under `overflow`                          |
