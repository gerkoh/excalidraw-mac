# How the MCP is used

A running list: what the user asks for, and the fewest tool calls that do it well. Each entry is general, so it
holds for any drawing.

It is kept for whoever changes the tools, and is not shown to agents yet. Use it two ways:

- **Before changing a tool:** every chain here must still work, in as few calls.
- **After a real session:** add what the user asked for if it isn't here. If the agent needed more calls than
  the entry says, or a workaround, fix the tool or its description, then the entry.

Every tool reads, writes or shows. A chain is usually read → write → show.

## Finding out

| The user asks                                                    | Calls, in order                                                  | Notes                                                            |
| ---------------------------------------------------------------- | ---------------------------------------------------------------- | ---------------------------------------------------------------- |
| "what's in this deck?", "which are the title slides?"            | `read_drawing_json` scope `outline`                              | Sections, skipped and title slides are all in the outline        |
| "explain this", "what do you think of this slide?"               | `read_drawing_json` scope `selection` → `view_drawing_image` ids | "this" is the selection, else the slide picked in the panel      |
| "where did we mention X?"                                        | `read_drawing_json` find `X`                                     | Each hit's `frameId` is its slide                                |
| "can you see what I selected?", "which slide am I on?"           | `read_drawing_json` scope `selection`                            | Answers both: the selection, and the slide picked in the panel   |
| "is anything overlapping or spilling out?", "is anything loose?" | `read_drawing_json` scope `outline`                              | `overlaps`, `overflow` and `unframed.ids` answer it: no pictures |
| "how does slide Y look?"                                         | `view_drawing_image` ids `[slide]`                               | One slide at a time: a whole deck is too small to read           |

## Drawing

| The user asks                                                                                    | Calls, in order                                                                                                                    | Notes                                                                                                                                                                                                                         |
| ------------------------------------------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| "draw how X works" (a flow, steps, a tree)                                                       | `list_tabs` → `draw_diagram` with a title → `fit_view` ids `[slide]`                                                               | The reply already shows the slide; no second look needed                                                                                                                                                                      |
| "compare A and B", "list the steps and results"                                                  | `draw_table` with a title → `fit_view` ids `[slide]`                                                                               | Rows and columns, not boxes                                                                                                                                                                                                   |
| "build this up step by step", "walk me through this system part by part"                         | `draw_diagram` once per stage, each with a title, the same node ids, and `continues` set to the stage before                       | Presented, shared nodes move to their new place and new ones fade in. Without `continues` slides are never linked                                                                                                             |
| "this slide is too wordy", "simplify this"                                                       | `read_drawing_json` ids `[slide]` → `draw_diagram` or `draw_table` `replace` → `fit_view`                                          | Redrawn in place; what was added by hand stays                                                                                                                                                                                |
| "change this label", "make that box red"                                                         | `read_drawing_json` selection → `update_elements`                                                                                  | One element: don't redraw the slide                                                                                                                                                                                           |
| "reword these boxes"                                                                             | `update_elements` with `label` only                                                                                                | The box and slide grow to fit: no height, no picture to check                                                                                                                                                                 |
| "show the fields / config / code on this slide"                                                  | `insert_code` with `frameId`, once per block                                                                                       | Each goes under what the slide holds; the slide grows                                                                                                                                                                         |
| "compare these accounts / options", "show what the tool returned", "list the cases and outcomes" | `insert_table` with typed columns, `highlight` for the row that matters, `footer` for the rule or result, `frameId`                | One picture, not a box per cell. `draw_table` only when arrows must point at single cells. A fresh agent picked `draw_table` for this until the server instructions named `insert_table` as the tool for a table (2026-12-23) |
| "put this CSV / JSON in a table", "show the Pro accounts from accounts.csv"                      | `insert_table` with `file.path`, `file.where`, `columns` by name → reply `file.pages` → `file.page` 2… with `frameId` or `replace` | One page a table (25 rows unless `rowsPerPage`); the picture says "rows 26–50 of 312". Don't read the file and type its rows out                                                                                              |
| "add a row", "mark that row", "change the status"                                                | `read_drawing_json` ids `[table]` → `insert_table` `replace` with the full table                                                   | The table comes back as `table`; it is redrawn in place at the user's size                                                                                                                                                    |
| "add a screenshot of X", "put this image on the slide"                                           | take the screenshot to a file → `insert_image` with `path`, `description` and `frameId`                                            | The bridge reads the file, so it can be deleted after. Kept up to `imageMaxSide` (3840 px)                                                                                                                                    |
| "what are these pictures I pasted?", "label my screenshots"                                      | `read_drawing_json` → `view_drawing_image` ids `[image]` → `update_elements` with `description`                                    | A pasted picture has no description until an agent looks at it and writes one                                                                                                                                                 |
| "combine these two slides"                                                                       | `read_drawing_json` ids `[both]` → `draw_*` `replace` one → `delete_elements` the other → `arrange_slides`                         | Merging beats adding: ask before deleting what the user drew by hand                                                                                                                                                          |
| "update the slides to match what changed"                                                        | `read_drawing_json` find `X` → `draw_*` `replace` or `update_elements` per hit                                                     | `find` gives each hit's slide, so no outline is needed first                                                                                                                                                                  |
| "add a note here"                                                                                | `read_drawing_json` ids `[slide]` → `add_elements` with `frameId`                                                                  | Coordinates are kept as given                                                                                                                                                                                                 |
| "keep it separate from what I have open"                                                         | `new_tab` → draw → `save_as`                                                                                                       |                                                                                                                                                                                                                               |

## The deck

| The user asks                                                                | Calls, in order                                                                   | Notes                                                                                                                                   |
| ---------------------------------------------------------------------------- | --------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------- |
| "add a slide after Y", "put it in section S", "add a hidden reference slide" | `draw_*` with `after`, `section` or `skip` → `fit_view` if not in view            | Placed and arranged in the one call; the reply says where it is                                                                         |
| "move this slide to the end of section S"                                    | `update_slides` slides `[{id, after: last of S}]` → `arrange_slides` → `fit_view` | One slide named, never the whole deck                                                                                                   |
| "this belongs in section S", "keep it but hide it"                           | `update_slides` slides `[{id, section, skip}]` → `arrange_slides`                 | Order, section and skip in one call                                                                                                     |
| "group these into sections"                                                  | `read_drawing_json` outline → `update_slides` sections → `arrange_slides`         | One row per section                                                                                                                     |
| "give each section a title slide"                                            | `update_slides` sections `[{title, titleSlide: true}]` → `arrange_slides`         |                                                                                                                                         |
| "don't present the reference slides"                                         | `update_slides` sections `[{title, skip: true}]`                                  | They stay in the drawing; nothing moves                                                                                                 |
| "rename this section"                                                        | `update_slides` sections `[{title, rename}]`                                      | Its label and title slide follow                                                                                                        |
| "these slides overlap", "tidy the deck", "fix what's spilling or loose"      | `arrange_slides` with no arguments                                                | One call: re-fits labels, frames loose captions, lays slides out; works without slides too                                              |
| "clicking this box should take me to that row / slide"                       | `update_elements` with `linkTo` (the target's id)                                 | Jumps to the target's slide, presenting or from the link in the drawing; `linkTo: "none"` removes it; `read_drawing_json` shows it back |
| "delete this slide"                                                          | `delete_elements` ids `[slide]` → `arrange_slides`                                | A frame's id is the slide and everything in it                                                                                          |

## Showing and keeping

| The user asks                                         | Calls, in order                                           | Notes                                                          |
| ----------------------------------------------------- | --------------------------------------------------------- | -------------------------------------------------------------- |
| "show me", "which part do you mean?", any explanation | `fit_view` with the ids that belong together, `highlight` | The only call that moves the view; the selection is left alone |
| "always do it like this from now on"                  | write it to `excalidraw.preferences.md` in the project    | Not a tool call: every later reply hands it back               |
| "I need this in the README"                           | `export_image`                                            | Tell the user the returned path                                |

## Measured

From one long real session (428 calls over three days, the last 181 with the tools as they are now).

| What the numbers say                                                                                   | What follows                                                                    |
| ------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------- |
| A request took 3.8 calls on average                                                                    | The chains above are the cost: shortening one saves more than shrinking a reply |
| A new slide was 4 calls every time: draw → `update_slides` → `arrange_slides` → `fit_view`             | Fixed: `draw_*` takes `after` and `section` and arranges                        |
| 8 of 31 rewordings also sent a height or width, and half were followed by a picture                    | Fixed: a reworded box grows; `overflow` replaces the check                      |
| 12 of 21 `arrange_slides` calls had no arguments, sent in case a slide had grown                       | Fixed: an edit that needs it arranges in the same step                          |
| 29 pictures of the whole drawing early on, too small to read                                           | Fixed: one slide at a time; a draw's reply is already a picture                 |
| Reads returned the most text, about 5 KB each, mostly to learn ids and current words                   | Candidate: a read that returns only ids and words                               |
| `insert_code` ran three times in a row, each placed by x/y, then `update_elements` to frame the blocks | Fixed: `insert_code` takes `frameId` and places itself                          |
| Half the requests that changed something ended without `fit_view`                                      | When `inView` is true there is nothing to show                                  |

## Seen going wrong

Kept so the same detour isn't designed back in.

| What happened                                                                                   | What fixed it                                                                                              |
| ----------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------- |
| Every change ended with the whole deck zoomed out                                               | Writes never move the view; `fit_view` is its own call                                                     |
| Moving one slide meant restating every section                                                  | `update_slides` takes one slide; `arrange_slides` keeps sections                                           |
| Deleting a slide took hundreds of element ids                                                   | A frame's id deletes the slide                                                                             |
| An agent mid-session never saw the preferences                                                  | They come with the next reply, not only with `list_tabs`                                                   |
| A call in an older shape succeeded and did nothing                                              | Unknown arguments are refused                                                                              |
| Slides came out wordy and snaking                                                               | The user's preferences file, not rules inside the tools                                                    |
| Two tables drawn one after the other were linked                                                | Links only with `continues`; they show as `sameAs` in the read                                             |
| A redrawn slide grew over the row below, unnoticed                                              | The edit arranges the deck itself and says `arranged`                                                      |
| A change to a text box the user had open was reported as made, then replaced by what they typed | The call is refused ("The user is typing in …"): leave it to them, or ask them to click away and try again |
| Longer words ran out of their box and their slide                                               | `update_elements` grows the box and the slide to fit                                                       |
| A skipped slide read by id looked not skipped                                                   | A frame read by id says `skipped` and `section`                                                            |
| Old labels spilling out of boxes went unnoticed                                                 | The outline lists them under `overflow`                                                                    |
| "Anything overlapping?" took 17 pictures                                                        | The outline lists `overlaps` and `overflow` even when empty                                                |
| A label that fit but sat off-centre hung out, unlisted                                          | `overflow` goes by where the label is, not only its size                                                   |
| A caption lying on a slide stayed behind when slides were arranged                              | `arrange_slides` takes it along; the outline names what is in no frame                                     |
| A named section alone put a new slide at the end of the deck                                    | It goes after that section's last slide                                                                    |
| Fixing what the outline reported took four calls                                                | `arrange_slides` re-fits, frames and arranges in one                                                       |
