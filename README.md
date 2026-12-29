# Excalidraw Mac

[![Demo: in Claude Desktop, Claude draws a web platform's architecture in excalidraw-mac, then explains the selected upload path with a note beside it](docs/demo.webp)](docs/demo.mp4)

[![Demo: Claude builds a four-slide deck about a feature from a results file and a screen recording, the deck is presented and the recording played and paused on its slide, then Claude writes a speaker note for the paused moment](docs/demo-deck.webp)](docs/demo-deck.mp4)

A desktop application for [Excalidraw](https://excalidraw.com/), which auto-saves your drawings to local files, and does a lot more:

- **Draw with an AI assistant.** Claude, or any assistant that speaks MCP, reads and draws in your open drawing as you watch: see [Drawing with an AI assistant](#drawing-with-an-ai-assistant).
- **Present from the canvas.** Frames are slides, with sections, links between slides and a laser pointer: see [Presenting](#presenting).
- **More than shapes.** Tables you edit in a grid or fill from a CSV, formulas, code, graphs, and [videos](#videos) that play in the drawing.
- **Your files stay yours.** Tabs, and plain `.excalidraw` files on your own disk, saved as you draw.

## Getting Started

Requires Node.js 24.15 or newer (see `.nvmrc`). Node 24 matches the Node bundled in Electron 45, so CI tests the main-process code on the same major version the app runs on. When upgrading Electron to a release with a newer bundled Node, bump `.nvmrc` and `engines` in `package.json` together.

1. Install dependencies.
2. Set your preferences in `config.json` (window size, auto-save timing, default open directory).
3. Build and package the app.

```bash
npm install
npm run compile   # lint -> test -> format -> build -> package DMG
```

4. Open the DMG in `dist/` and drag **excalidraw-mac** into Applications. Spotlight lists apps from there; search for `excalidraw-mac`.

### Future maintenance - Upgrading Excalidraw

If you upgrade `@excalidraw/excalidraw`, refresh the bundled font assets so the app uses matching fonts.

```bash
npm install @excalidraw/excalidraw@latest
rm -rf excalidraw-app/public/fonts
cp -r node_modules/@excalidraw/excalidraw/dist/prod/fonts excalidraw-app/public/
npm ls @excalidraw/excalidraw
npm run build
```

Then launch with:

```bash
npm start
```

## Drawing with an AI assistant

Any AI assistant that can use [MCP](https://modelcontextprotocol.io/) servers (Claude Code, Claude
Desktop, Codex, Cursor and others) can read and draw in your open drawings over a local MCP
server, on your own subscription to it. Ask it to "draw the architecture of this repo", "explain
this" with part of a drawing selected, or "add a cache between these two services". The edits
appear on the canvas as the assistant makes them, are autosaved like your own, and each tool call
is one ⌘Z undo step. A small icon before a tab's name shows which tabs an assistant has edited,
and says which one (by the name it gave when it connected) when you point at it.

The demo at the top is a real Claude Desktop session ([full 68 s video](docs/demo.mp4)):

1. The prompt asks for a web platform's architecture "one layer at a time", and the diagram builds
   up on the canvas as Claude calls the tools.
2. Part of the drawing is selected, and Claude is asked to explain it. Claude reads the selection,
   outlines it, and adds a numbered note beside it.
3. ⌘Z removes Claude's note and ⇧⌘Z brings it back.

The second demo is also a real Claude Desktop session, cut down to 40 s with the waiting taken
out and captions added ([video](docs/demo-deck.mp4)). The aim is to present a feature at a review:

1. One prompt asks for a short deck, naming a CSV of test results and a screen recording. Claude
   watches the recording, then builds four slides: what the feature is for, how it works, the
   results as a table, and the recording as the demo slide.
2. The deck is presented in the window. A click on the recording plays it on its slide, and
   another pauses it.
3. Claude is asked for a speaker note about the paused moment. It reads where the video is paused,
   looks at that frame, and writes the note under the slide.

How it fits together, drawn by Claude in the app:

![Architecture diagram that Claude drew of this integration, in excalidraw-mac](docs/mcp-architecture.png)

### Setup

1. Install the app (see [Getting Started](#getting-started)).
2. Choose **Help → Connect an AI Assistant…**. It offers what your assistant needs, for this
   copy of the app, ready to paste:
   - **Copy JSON Config**: the `mcpServers` entry most assistants read from a settings file. For
     Claude Desktop that is `~/Library/Application Support/Claude/claude_desktop_config.json`,
     for Cursor `~/.cursor/mcp.json`. Add the entry and restart the assistant.
   - **Copy Claude Code Command** or **Copy Codex Command**: run it in a terminal. It looks like:

   ```bash
   claude mcp add excalidraw-mac -e ELECTRON_RUN_AS_NODE=1 \
     -e 'EXCALIDRAW_MAC_SOCKET=/Users/you/Library/Application Support/excalidraw-mac/mcp.sock' \
     -- /Applications/excalidraw-mac.app/Contents/MacOS/excalidraw-mac \
        /Applications/excalidraw-mac.app/Contents/Resources/mcp/excalidraw-mac-mcp.cjs
   ```

   (`codex mcp add excalidraw-mac --env … -- …` is the same with Codex's flag.) An assistant with
   another way of adding a server needs the same three things, all in the JSON: the command, its
   arguments and its environment.

Some assistants ask before each tool that changes a drawing. Codex does: in a chat it shows the
call for you to approve, and its one-off `codex exec` mode, which can't ask, runs only the tools
that read (tried with Codex CLI 0.180).

The server runs on the app's own binary in Node mode, so no separate Node install is needed. If
the app isn't running when an assistant calls a tool, it is started.

### Tools

| Tool                 | What it does                                                                                                                                                         |
| -------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `list_tabs`          | The open drawings: tab id, name, file path, unsaved changes, and your preferences for each                                                                           |
| `read_drawing_json`  | A drawing's elements, selection and view; a big drawing as an outline of slides, read one by one                                                                     |
| `view_drawing_image` | Renders the drawing, or one slide of it at a readable size, so the assistant can check its own work                                                                  |
| `fit_view`           | The only tool that moves your view: fits given elements in the window; `highlight` outlines them                                                                     |
| `draw_diagram`       | Lays out boxes and arrows from nodes and edges (dagre), as a titled slide it can redraw in place                                                                     |
| `draw_table`         | Draws rows and columns as a slide: a comparison, steps with results, a timeline                                                                                      |
| `arrange_slides`     | Lays the slides out in rows, a row per section, so none overlap; moves slides and nothing else                                                                       |
| `update_slides`      | Sections, title slides, skipping and order, for one slide or a whole section; moves nothing                                                                          |
| `add_elements`       | Adds shapes, text, arrows (curved, bent or right-angle), lines, freehand strokes and frames at given coordinates                                                     |
| `update_elements`    | Moves, resizes, rotates, restyles or retexts elements by id; frames, groups, locks, links or restacks them; crops a picture                                          |
| `delete_elements`    | Deletes elements by id; a frame's id deletes the slide with everything in it                                                                                         |
| `insert_math`        | Adds a LaTeX formula, drawn by MathJax, that the user can double-click to edit                                                                                       |
| `plot_graph`         | Plots functions of x (y = f(x)) with axes and a key; the user can double-click to edit                                                                               |
| `insert_code`        | Adds a syntax-highlighted code block (C++, Markdown, …) that the user can double-click to edit                                                                       |
| `insert_table`       | Draws a general-purpose table as one picture (typed columns, marked rows, a footer), from rows given or a page of a CSV/JSON file; double-click to edit it in a grid |
| `insert_image`       | Copies an image file (a screenshot, a photo) into the drawing, with a note of what it shows                                                                          |
| `insert_video`       | Puts a video file (a screen recording, a demo) on the canvas. The drawing links to it; the file is copied into `excalidraw-videos/` in your drawings folder first    |
| `view_video_frames`  | Still pictures of a video at given seconds, by default where you paused it. It is how an assistant sees a video                                                      |
| `export_image`       | Saves the drawing as PNG or SVG into the export folder (see `exportDir`), e.g. for a README                                                                          |
| `new_tab`            | Shows a blank Untitled tab: one that is already open, or a new one                                                                                                   |
| `close_tab`          | Closes an empty Untitled tab; refuses one with a file or any content                                                                                                 |
| `save_as`            | Saves an Untitled drawing into `defaultOpenDir` under a name the assistant picks; it then autosaves                                                                  |
| `open_file`          | Opens a `.excalidraw` file in a new tab, or switches to it if it is already open                                                                                     |

Each tool reads, writes or shows, and does only that. Nothing but `fit_view` moves your view, and the tools
hold no opinion on how much a slide should say.

### Your preferences

How you like a drawing made (how many boxes on a slide, how few words, which way a flow runs) goes in
`excalidraw.preferences.md`, in your own words, in the project folder the assistant works in. `list_tabs`
hands it to the assistant, which follows it. Each project can have its own.

### Turning it off

Uncheck **File → Allow AI Assistants to Edit Drawings**. The app closes the socket the MCP server
connects to, so every assistant's tool calls fail until you turn it back on. To remove the server
entirely, take it out of the assistant: `claude mcp remove excalidraw-mac`, `codex mcp remove
excalidraw-mac`, or delete the entry from its settings file.

### How it works

```text
An MCP client (Claude Code, Claude Desktop, Codex, Cursor, …)
  │ MCP over stdio
  ▼
mcp/server.cjs  (MCP server; holds no drawing state)
  │ newline-delimited JSON over a Unix socket (chmod 600, in the app's data folder)
  ▼
electron/mcpBridge.js  (main process: routes each request to the window that owns the tab)
  │ IPC "mcp-request" / "mcp-response"
  ▼
excalidraw-app/src/assistant/  (renderer: reads and edits the live Excalidraw scene)
```

Edits go through the same scene as the user's own, so autosave, unsaved-changes prompts and
undo all work unchanged. Only the current user can connect to the socket.

`insert_image` is the one tool that reads a file for the agent. The MCP server reads it, not the
app, so the file is read with the agent's own access, and the app is sent only its bytes (at most
16 MB). The app stores it inside the drawing, shrunk if its longer side is over `imageMaxSide`
(see [Configuration](#configuration-configjson)), and shrunk further if it would still take over
4 MB of the file.

## Presenting

Every frame in a drawing is a slide. The feature stays out of the way until you turn it on with
**View → Show Slides** (⌃⌘S, also in the ☰ menu), which opens a panel of thumbnails beside the canvas:

- **Make slides**: press **+** in the panel (with part of the drawing selected, it makes a slide
  around it), or draw a frame around something with the frame tool (`F`). An assistant can too: ask it to
  turn a drawing into slides.
- **Arrange them**: drag to reorder, double-click to rename, right-click to add after, duplicate,
  skip or delete. With
  the list focused, ↑ ↓ move between slides, ⌥↑ ⌥↓ reorder, Return renames, ⌘D duplicates and ⌫ deletes a slide
  with its contents. ⌘Z undoes each of these. ⌘-click or ⇧-click (or ⇧↑ ⇧↓, ⌘A) picks several slides:
  right-click them to skip or include them all, make a section of them, or delete them, and ⌫ deletes them.
  A slide moved in the list moves on the canvas too, when the deck is set out in its rows. **Tidy**, under
  the list, sets the slides out in their rows, fits labels that spill and puts loose items on their slide.
- **Link**: give an element a link to another one (⌘K, **Link to object**, or ask an assistant). While presenting,
  a click on it goes to the slide the other one is on, also when that slide is skipped. `R`, or the back button
  that appears in the controls, returns to where you clicked; any other key carries on with the show.
  In the drawing, a click on the element's link goes there too.
- **Carry over**: select part of a slide and choose **Edit → Duplicate into Next Slide** (⌃⌘D). It lands in the
  same place on the next slide, linked to the original, for a diagram that builds up from slide to slide.
  **Duplicate Slide** links everything on the copy the same way. While presenting, what two neighbouring slides
  share moves to its new place and changes into its new self, and the rest fades; slides that share nothing are
  glided between as before. With the panel open, a blue line runs from each
  element to its copy on the next slide (only a selected element's, when one is selected); **View → Show Slide
  Links** (also in the ☰ menu) turns the lines off and on.
- **Present**: click **Present** or press ⌥⌘P. It starts at the current slide, in the window as it
  is, so the slides can sit beside your notes; ⌥⇧⌘P, or ⌥-clicking Present, starts from the first. **View →
  Present in Full Screen** (⌃⌥⌘P) fills the screen instead; F swaps between the two at any time.

| While presenting           | Action                                      |
| -------------------------- | ------------------------------------------- |
| → ↓ Space Return, click    | Next slide                                  |
| ← ↑ ⇧Space ⌫               | Previous slide                              |
| Home, End                  | First, last slide                           |
| L                          | Laser pointer on or off (press and drag)    |
| F                          | Full screen, or back to the window          |
| Pinch, ⌘-scroll, + −       | Zoom into the slide, towards the pointer    |
| ⌥-click, or Z over it      | Zoom to that box or group                   |
| Scroll or drag (zoomed)    | Move around the slide                       |
| 0, Esc or a click (zoomed) | The whole slide again                       |
| A number, then Return      | Go to that slide                            |
| B or .                     | Black screen; any key brings the slide back |
| Esc                        | End (with the laser on, turns it off first) |

The order and skipped slides are saved in the drawing (`customData.slide` on each frame), so they
travel with the file. Until you reorder, slides go in reading order: row by row, left to right.
Presenting never changes the drawing or its saved scroll position, and an assistant can keep editing
meanwhile without moving the slide on screen.

## Architecture

```mermaid
sequenceDiagram
    participant App as Renderer (excalidraw-app)
    participant Preload as preload.js (Bridge)
    participant Main as main.js (Main Process)
    participant FS as Filesystem
    participant Store as electron-store

    Note over Main: app.whenReady()

    Note over App: Startup (index.html)
    App->>Preload: getConfig()
    Preload->>Main: invoke "get-config"
    Main->>FS: read config.json
    Main-->>App: config

    App->>Preload: getPendingFile() / getOpenTabs()
    Preload->>Main: IPC
    Main->>Store: get openTabs (or lastOpenedPath, from a build before tabs)
    Main-->>App: file paths to open as tabs

    App->>Preload: readFile(path)
    Preload->>Main: invoke "read-file"
    Main->>FS: read .excalidraw file
    Main-->>App: file content

    Note over App: User draws…
    App->>Preload: setDocumentState({ filePath, dirty, hasFilePath, hasContent })
    Preload->>Main: send "set-document-state"
    Main->>Main: window title + proxy icon, win.setDocumentEdited(dirty)
    App->>Preload: writeFile(path, JSON) (debounced)
    Preload->>Main: invoke "write-file"
    Main->>FS: write temp file, fsync, rename over .excalidraw file

    Note over App: ⌘N / ⌘T (New Tab) / ⌘O (Open) / open-file
    Main->>App: menu-new-tab / menu-open / open-file event
    App->>App: open a new tab, or focus the tab that already has the file
    Main->>Main: at the tab cap, "Save changes?" before replacing the active drawing
    Main->>Store: set lastOpenedPath

    Note over App: ⌘S / ⇧⌘S
    Main->>App: menu event
    App->>Preload: saveFileDialog() / writeFile()
    Preload->>Main: IPC
    Main->>Store: set lastOpenedPath = selected path

    Note over App: Shape library
    App->>Preload: getLibrary() / saveLibrary(items)
    Preload->>Main: invoke "get-library" / "save-library"
    Main->>FS: read / atomically write userData/library.excalidrawlib

    Note over Main: excalidraw-mac://addlibrary#addLibrary=…
    Main->>Main: open-url: validate URL, queue request
    Main->>App: library-install-requested
    App->>Preload: takePendingLibraryInstalls()
    App->>App: fetch library, confirm, merge into library

    Note over App: ⌘W (Close) / ⌘Q (Quit)
    Main->>Main: "Save changes?" if untitled + edited + not empty
    Main->>App: save-as-request (only if the user chose Save)
    App->>Preload: sendSaveAsResult(saved)
    Main->>App: before-close event (3s timeout starts here)
    App->>App: final save (viewport + scene)
    App->>Preload: acknowledgeClose()
    Preload->>Main: close-acknowledged
    Main->>Main: close window (+ quit if ⌘Q)

```

### Module Layout

| Path                                         | Process  | Role                                                                                                      |
| -------------------------------------------- | -------- | --------------------------------------------------------------------------------------------------------- |
| `main.js`                                    | main     | Wiring only: IPC handlers, windows, menu, OS `open-file`                                                  |
| `electron/fileService.js`                    | main     | Path validation, reading and writing `.excalidraw` files                                                  |
| `electron/atomicWrite.js`                    | main     | Atomic file write (temp file, fsync, rename) used for every drawing write                                 |
| `electron/menu.js`                           | main     | Builds the application menu template (Electron calls are passed in)                                       |
| `electron/document.js`                       | main     | Window title + proxy icon, "file became current" (lastOpenedPath + Open Recent), OS `open-file` handling  |
| `electron/theme.js`                          | main     | Appearance preference, effective theme, `nativeTheme.themeSource`, Appearance menu                        |
| `electron/unsavedChanges.js`                 | main     | "Save changes?" prompt: when to ask, and what each answer means (pure, see #4)                            |
| `electron/windowSession.js`                  | main     | Per-window document state, unsaved-changes guard and close handshake                                      |
| `electron/windowBounds.js`                   | main     | Remembered window size/position: validation against connected displays, debounced saving                  |
| `electron/navigationGuard.js`                | main     | Opens links in the system browser and keeps the window on the app (see #5)                                |
| `electron/appProtocol.js`                    | main     | Serves the page from its own scheme, with the Content Security Policy (see #6)                            |
| `electron/fileAccess.js`                     | main     | Which drawings the page may read and write (see #6)                                                       |
| `electron/videoFile.js`                      | main     | Videos in a drawing: finds the file, streams it to the page, copies an assistant's into the videos folder |
| `electron/videoFrames.js`                    | main     | Still pictures of a video for an assistant, taken in a window that is never shown                         |
| `electron/permissions.js`                    | main     | Which browser permissions the page gets (see #6)                                                          |
| `electron/presentation.js`                   | main     | Full screen and an awake display while presenting; the right-click menu of a slide                        |
| `electron/libraryStore.js`                   | main     | Reads and writes the shape library at a fixed path in the app's data folder                               |
| `electron/libraryIpc.js`                     | main     | IPC for loading and saving the shape library                                                              |
| `electron/libraryInstall.js`                 | main     | `excalidraw-mac://` install links: registration, queueing, delivery to the renderer                       |
| `shared/libraryUrl.mjs`                      | both     | Library URL allowlist and install-link parsing, shared by main and the renderer                           |
| `shared/videoLink.mjs`                       | all      | Video formats, the link a drawing keeps for a video, and the URL the page plays it from                   |
| `preload.js`                                 | preload  | Exposes `window.electronAPI`; self-contained since sandboxed preload can't `require` local files          |
| `excalidraw-app/src/App.jsx`                 | renderer | Mounts Excalidraw and wires the hooks                                                                     |
| `excalidraw-app/src/hooks/`                  | renderer | `useFileOperations`, `useAutoSave`, `useTheme` and `useLibrary`                                           |
| `excalidraw-app/src/utils/saveController.js` | renderer | Current file, dirty state, debounced + coalesced saves; every renderer write goes through it              |
| `excalidraw-app/src/utils/themeUtils.js`     | renderer | Tells Excalidraw's in-app theme toggle apart from prop-driven theme changes                               |
| `excalidraw-app/src/utils/sceneUtils.js`     | renderer | Parse and serialize scenes (including the viewport, see #3 below)                                         |
| `shared/newDrawingDefaults.mjs`              | both     | `newDrawingDefaults` rules: the launch check in main, the appState a blank tab starts with                |
| `electron/config.js`                         | main     | Reads `config.json`: the schema, `~` expansion, and the launch check                                      |
| `mcp/server.cjs`, `mcp/tools.cjs`            | MCP      | MCP server an assistant starts over stdio; tool definitions and schemas                                   |
| `mcp/socketClient.cjs`                       | MCP      | Connects to the app's Unix socket, and starts the app if it isn't running                                 |
| `mcp/imageFile.cjs`                          | MCP      | Reads the file `insert_image` names, checks it is an image by its first bytes, and sends its bytes        |
| `mcp/videoFile.cjs`                          | MCP      | Works out which file `insert_video` names and checks it is a video; the app is sent its path              |
| `electron/mcpBridge.js`                      | main     | Socket server; routes each request to the window that owns the tab; the on/off switch                     |
| `electron/mcpConnect.js`                     | main     | The commands and config shown by Help → Connect an AI Assistant…                                          |
| `electron/mcpExport.js`                      | main     | Where `export_image` files go (export folder, name collisions) and writing them                           |
| `electron/mcpSave.js`                        | main     | Where `save_as` puts an Untitled drawing (`defaultOpenDir`, a free name)                                  |
| `excalidraw-app/src/slides/`                 | renderer | Slides panel and presenting: slide order, thumbnails, the camera and the full-screen stage                |
| `excalidraw-app/src/assistant/`              | renderer | Carries out requests on the live scene: reading, selection, diagram layout, element edits                 |

## Design Considerations

### #1 Why CommonJS?

Electron's sandboxed preload scripts [don't support ESM](https://www.electronjs.org/docs/latest/tutorial/esm#sandboxed-preload-scripts-cant-use-esm-imports), so `preload.js`, `main.js` and the main-process modules in `electron/` must use `require()`. This is why `package.json` sets `"type": "commonjs"`. The renderer files under `excalidraw-app/src/` still use ESM `import`/`export` — Vite handles those, not Node.js.

[`electron-store`](https://github.com/sindresorhus/electron-store) v12 is ESM-only and requires Node.js 22 or newer (and Electron 30 or newer). Electron 45 bundles Node.js 24, so `main.js` loads it with `require()` and takes the default export. That stays on the CommonJS loader, which still resolves inside a packaged asar. Dynamic `import()` is not used for this module, because that loader does not resolve packages inside asar archives.

`shared/libraryUrl.mjs` is the one exception to CommonJS: the main process and the renderer both need the same library URL allowlist, so it's plain ESM with no imports. `main.js` loads it with `require()` the same way it loads `electron-store`, and Vite bundles it into the renderer.

### #2 Why does the main process write files instead of fileHandle.createWritable()?

- `fileHandle.createWritable()` is a browser [File System Access API](https://developer.mozilla.org/en-US/docs/Web/API/FileSystemWritableFileStream) — it runs in the renderer, which is sandboxed and shouldn't own filesystem operations
- `FileSystemFileHandle` objects can't be sent across the IPC boundary (not serializable)
- File I/O runs in the **main process** (privileged, in `electron/fileService.js`), following Electron's security model: renderer requests → main process executes
- Reads and writes use `fs.promises`, so saving a large drawing (embedded images) doesn't block the main process
- Every drawing write (auto-save, ⌘S, Save As, before switching, before close) is **atomic** (`electron/atomicWrite.js`): the content goes to a hidden temp file in the same folder (`.<name>.<random>.tmp`), is fsynced, then renamed over the target. A crash or full disk mid-save leaves the previous file intact, and the temp file is removed on failure. Symlinked files are written through to their target, and the existing file's permissions are kept.
- Content is serialized via Excalidraw's `serializeAsJSON()` which outputs the standard `.excalidraw` JSON format

### #3 Why is viewport state (scroll/zoom) re-injected after serialization?

Excalidraw's `serializeAsJSON()` uses an internal config (`APP_STATE_STORAGE_CONF`) that marks `scrollX`, `scrollY`, and `zoom` as `export: false` — they're intentionally stripped for portable `.excalidraw` files. Since this is a desktop app that should resume exactly where you left off, `serializeScene()` re-injects these fields after serialization. It splices them into the `"appState"` object of `serializeAsJSON()`'s output string rather than parsing and re-stringifying the whole file, which matters when drawings embed large base64 images. The file stays standard `.excalidraw` JSON (2-space indented) that excalidraw.com can open. On load, `parseInitialData()` checks if viewport fields exist: if present, the saved position is restored; if absent (e.g., a file from excalidraw.com), it falls back to `scrollToContent`.

A final save is triggered on window close (⌘W) and app quit (⌘Q) via a `before-close` → `close-acknowledged` IPC handshake, ensuring the latest viewport is always persisted. Closing a tab saves its file first. Opening a file never replaces a drawing: it opens in a new tab, or switches to the tab that already has it. A window holds at most 8 tabs; at that limit, ⌘N, ⌘T, ⌘O, the + button and files opened from Finder or Open Recent show a popup asking you to close a tab first. Scrolling and zooming alone don't trigger an auto-save; the viewport is written with the next save.

### #4 Unsaved changes and closing

The renderer tracks whether the drawing has edits since it was last loaded or saved (`dirty`) and reports `{ dirty, hasFilePath, hasContent }` to the main process. The main process uses it to:

- show the macOS "edited" dot in the close button. For a drawing with a file, the dot clears once the auto-save completes.
- ask **"Do you want to save the changes you made to this drawing?"** (Save / Don't Save / Cancel) before closing the window, quitting, ⌘N, ⌘O, or opening a file from Finder — but only for an **untitled** drawing that is **not empty** and has **unsaved edits**. Drawings with a file are auto-saved, so they are never prompted. Save opens the Save As dialog; cancelling that dialog cancels the close or switch.

The prompt runs in the main process **before** `before-close` is sent, so the 3-second safety timeout (which force-closes if the renderer never acknowledges) only covers the renderer's final write, never the user deciding or picking a file name. Each window has its own session (`electron/windowSession.js`), so a window recreated after ⌘W doesn't inherit listeners or state from the old one.

Opening a file also clears Excalidraw's undo history, so ⌘Z can't bring back the previous drawing's elements into the newly opened file.

### #5 Links open in the system browser

The app window only ever shows its own `index.html`. Links in drawings, Excalidraw's "Browse libraries" button and any other `window.open` or navigation are handed to the default browser via `shell.openExternal` — but only for `http:`, `https:` and `mailto:` URLs. Everything else (`file:`, `javascript:`, `data:`, custom schemes) is blocked.

### #6 Security

A drawing can come from anyone, so the page that shows it gets as little power as possible. If a bug in Excalidraw or one of its dependencies ever let a drawing run code, it would still be held by these:

- **Own scheme, with a Content Security Policy** (`electron/appProtocol.js`): the page is served from `excalidraw-app://bundle`, not `file://`. It runs only the app's own scripts (no inline scripts, no `eval`) and contacts only `libraries.excalidraw.com`. Embeds are limited to the sites Excalidraw supports. Tweets, Reddit posts and GitHub gists don't render, because they work by running those sites' scripts inside the page.
- **Files** (`electron/fileAccess.js`): the page can read and write only drawings that were opened or saved through the app, Finder or an assistant's tools, not any path it names.
- **Videos** (`electron/videoFile.js`): a video is streamed from its own scheme, `excalidraw-video://`. Only a file that really is a video (by its first bytes) is served, the page can play it but not read it, and the page still can't send anything anywhere.
- **Permissions** (`electron/permissions.js`): the clipboard and full screen are allowed. Camera, microphone, location, notifications and devices are denied.
- **Sandbox**: Electron's defaults (sandboxed, context-isolated, no Node in the page) are left on.
- **Fuses** (`scripts/package.mjs`): the packaged app ignores `NODE_OPTIONS` and `--inspect`, and runs only its own, unmodified `app.asar`. `RunAsNode` stays on because the MCP bridge runs on the app's binary.

Excalidraw's font code uses `new Function` in three places, which the policy blocks. `scripts/cspSafeExcalidraw.mjs` replaces them during the build, and fails the build if an Excalidraw upgrade changes that code.

### Configuration (`config.json`)

| Option                       | Type    | Default | Description                                                                                                                                                          |
| ---------------------------- | ------- | ------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `windowWidth`                | number  | 1512    | Window width in pixels on first launch (later launches reuse the last size, see below)                                                                               |
| `windowHeight`               | number  | 982     | Window height in pixels on first launch (later launches reuse the last size, see below)                                                                              |
| `autoSaveDebounceMs`         | number  | 2000    | Debounce delay in milliseconds before auto-saving                                                                                                                    |
| `autoSaveIntervalMs`         | number  | 30000   | Least time between auto-saves, and the longest an edit waits to be saved (0 = save after every pause)                                                                |
| `defaultOpenDir`             | string  | (none)  | Default directory for file open/save dialogs (`~/` allowed); where an assistant's `save_as` saves drawings; also where `export_image` writes if `exportDir` is unset |
| `exportDir`                  | string  | (none)  | Folder for images from an assistant's `export_image` (`~/` allowed), see [Exported images](#exported-images)                                                         |
| `keepTextEditingOnAppSwitch` | boolean | true    | Keep a text box open while you ⌘Tab to another app, so you can keep typing when you come back                                                                        |
| `imageMaxSide`               | number  | 3840    | Longer side, in pixels, of an image an assistant inserts with `insert_image`; a larger one is shrunk to this. Images you paste are shrunk to 1440 by Excalidraw      |
| `videoAutoplay`              | boolean | false   | Videos in a drawing start by themselves, silent and looping, while they are on screen. Off: each waits for its play button, see [Videos](#videos)                    |
| `newDrawingDefaults`         | object  | (none)  | Starting style for new blank drawings, see [New drawing defaults](#new-drawing-defaults)                                                                             |

`config.json` lives in the project folder. Set your options there before you build: `npm run compile` copies it into the app (`Contents/Resources/config.json`), so after changing it, rebuild and reinstall the DMG. With `npm start` the app reads the project file directly. The shipped file has no folder set (`"defaultOpenDir": ""`); put your own folder there.

Window size, the auto-save options, `keepTextEditingOnAppSwitch`, `imageMaxSide`, `videoAutoplay` and `newDrawingDefaults` are read when the app starts; `defaultOpenDir` and `exportDir` are read each time they're used.

#### Launch check

Each launch `config.json` is checked, and anything wrong is reported in **one** sheet over the window, which doesn't hold up startup. The file is never changed.

- **Not valid JSON:** the sheet shows the parser's error with its line and column, and the app runs with the built-in defaults.
- **Unknown option** (such as `exportdir`): ignored, with the closest known option suggested ("Did you mean `exportDir`?").
- **Wrong type or out of range** (such as `"windowWidth": "big"` or `"autoSaveIntervalMs": -5`): that option is ignored and its default used. Ranges: `windowWidth` 900–10000, `windowHeight` 400–10000, `autoSaveDebounceMs` 0–600000, `autoSaveIntervalMs` 0–3600000, `imageMaxSide` 256–8192; folders must be a full path or start with `~/` (`""` means unset).
- **`newDrawingDefaults`** is checked key by key with the same rules a new tab uses (see below).

Keys starting with `_` or `//` are treated as comments and ignored, as are `$schema` and the retired `autoSaveCheckIntervalMs`. The schema (known options, types, ranges) is `CONFIG_SCHEMA` in `electron/config.js`, and a test checks that the repo's own `config.json` passes it.

#### Window size and position

The app remembers where its window was: size, position and whether it was maximized (zoomed) are saved in electron-store as `windowBounds`, next to `openTabs` and `lastOpenedPath` — not in `config.json`. They are saved when the window closes (and the app quits), and about half a second after you stop resizing or moving it. A maximized or full-screen window stores its normal size, so un-maximizing after a relaunch goes back to it. Full screen itself is not restored; the window reopens at its normal size.

On launch the saved bounds are used if the window's title bar would land on a connected display. If it wouldn't (for example, the external monitor it was on is unplugged), the saved position is dropped and the window is centered on the main display at the saved size. The size is always kept between the minimum (900 × 400) and the size of the display. `windowWidth` / `windowHeight` only apply when nothing has been saved yet (first launch), centered and fitted to the main display.

#### Exported images

An assistant's `export_image` writes into `exportDir` if it is set, otherwise into `defaultOpenDir`, and only if neither is set next to the drawing (the old behaviour). The folder is created if it's missing. If it can't be created or written to, the image goes next to the drawing instead and a warning is logged, so an export never fails because of this setting. The tool's result always holds the path actually written, so Claude reports the right location.

The image is named after the drawing (`plan.excalidraw` → `plan.png`) or the `fileName` the assistant passes. Since drawings from different folders share one export folder, a name is never taken over from another drawing: the app remembers (in electron-store as `exportSources`) which drawing wrote each image there. Re-exporting the same drawing replaces its image; if the name is held by another drawing's image, or by a file the app didn't write, the next free `plan-1.png`, `plan-2.png`, … is used. When the export folder is the drawing's own folder, the image is replaced as before.

#### Drawings saved by an assistant

An assistant's `save_as` saves an Untitled drawing into `defaultOpenDir` (created if missing), under a file name it chooses, such as `Login flow.excalidraw`. From then on the drawing autosaves there like any saved drawing, and it is added to Open Recent. An existing file is never overwritten: if the name is taken, the next free `Login flow-1.excalidraw`, `Login flow-2.excalidraw`, … is used. Claude only names the file, never the folder. Without `defaultOpenDir` set, `save_as` fails and Claude asks you to save with ⌘S instead. A drawing that already has a file can't be saved again this way, since it autosaves already.

#### New drawing defaults

`newDrawingDefaults` sets the style a **new blank tab** starts with (⌘T, the + button, a new window, or a blank tab an assistant opens). It never touches a drawing you open or one restored from your last session: those keep the style saved in the file. Every key is optional, and a key you leave out keeps Excalidraw's own default, so with no block at all the app behaves exactly like stock Excalidraw. The example below lists every key with Excalidraw's own default (from the bundled `@excalidraw/excalidraw` 0.18.1), so it changes nothing; edit only the keys you want different.

```json
"newDrawingDefaults": {
  "font": "Excalifont",
  "strokeColor": "#1e1e1e",
  "backgroundColor": "transparent",
  "fillStyle": "solid",
  "strokeWidth": 2,
  "roughness": 1,
  "canvasBackground": "#ffffff",
  "grid": false
}
```

| Key                | Excalidraw default | Allowed values                                                                                                                                                                                                            |
| ------------------ | ------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `font`             | `"Excalifont"`     | `"Excalifont"`, `"Nunito"`, `"Comic Shanns"` (the picker's three buttons, also as `"hand-drawn"`, `"normal"`, `"code"`), `"Lilita One"`, `"Liberation Sans"`, `"Virgil"`, `"Helvetica"`, `"Cascadia"`. Not case-sensitive |
| `strokeColor`      | `"#1e1e1e"`        | `#rgb`, `#rgba`, `#rrggbb`, `#rrggbbaa`, or a CSS color name such as `"black"`                                                                                                                                            |
| `backgroundColor`  | `"transparent"`    | Element fill color, same formats as `strokeColor`                                                                                                                                                                         |
| `fillStyle`        | `"solid"`          | `"hachure"`, `"cross-hatch"`, `"solid"`, `"zigzag"` (shows once `backgroundColor` isn't transparent)                                                                                                                      |
| `strokeWidth`      | `2`                | `"thin"` (1), `"bold"` (2), `"extraBold"` (4), or any number above 0 up to 32                                                                                                                                             |
| `roughness`        | `1`                | `"architect"` (0), `"artist"` (1), `"cartoonist"` (2), or `0`, `1`, `2`                                                                                                                                                   |
| `canvasBackground` | `"#ffffff"`        | Canvas color, same formats as `strokeColor`. Dark mode inverts it on screen like any other canvas color                                                                                                                   |
| `grid`             | `false`            | `true` or `false`                                                                                                                                                                                                         |

A value that isn't allowed (a typo, a wrong type, an unknown key) is skipped and listed in the launch check, and that setting keeps Excalidraw's default; the valid keys still apply. A new tab always opens.

For the auto-save feature: The app automatically saves your drawing to the last opened file. Each edit restarts a debounce timer (`autoSaveDebounceMs`, default 2 seconds), and the drawing is saved once you pause, to avoid excessive disk writes. If a save is still being written when the next one is due, one more save of the latest drawing runs right after it, so no edit is skipped. A missing or invalid `autoSaveDebounceMs` falls back to 2000ms. The old `autoSaveCheckIntervalMs` option is no longer used and is ignored if present.

Opening a file or starting a new drawing doesn't trigger a save by itself; only edits do.

If no file is open (an untitled drawing), nothing is auto-saved. Use ⌘S to pick a file. If you try to close, quit, or switch drawings with unsaved edits, the app asks whether to save them first (see [#4](#4-unsaved-changes-and-closing)).

### Videos

A drawing can show video files: screen recordings, demos, a take of each version of a design. Drag one in from Finder, use **Edit → Insert Video…**, or have an assistant add it (`insert_video`).

- **The drawing links to the video; it never holds it.** The `.excalidraw` file stays small and a video can be any size. The element is a normal Excalidraw embed whose link is the file's `file://` path, so it moves, resizes, copies and undoes like anything else.
- **If the file moves**, its box says "Video not found" with the path it expected and a **Locate…** button. Nothing else in the drawing is affected, and the box fills in again when the file is back (it is checked each time you return to the app). A video kept in the drawing's own folder, or a folder inside it, is also remembered by its place beside the drawing, so moving the whole folder keeps it playing.
- **Videos an assistant adds** are copied to `excalidraw-videos/<drawing name>/` in your drawings folder (`defaultOpenDir`; the drawing's own folder if that is unset) and the drawing links to the copy. Nothing is overwritten: a different video with a taken name gets `-1`, `-2`, … Videos you add yourself are linked where they are.
- **Formats:** MP4, MOV, M4V and WebM, with H.264, HEVC, VP8, VP9 or AV1 inside. A file the app can't play (ProRes, for one) says so in its box, with **Open in Player**.
- **Playing:** click the round play button on a video and it plays, in the window as it is; a mark swells and fades to show the click was taken. After that its own controls (pause, the timeline, sound, full screen) take clicks too. A double-click anywhere on a video shows it full screen, Escape comes back, and it keeps playing both ways. While presenting, a click on a slide's video plays or pauses it instead of going to the next slide.
- **Showing an assistant what you mean:** pause on the moment and say "this part". An assistant reading the drawing is told where you are in each video (`at`, in seconds), and `view_video_frames` gives it a still of that moment, or a few around it. The stills are taken by the main process; the page itself still can't read a video.
- **Autoplay** is `videoAutoplay` in `config.json`, off by default. On, a video plays silent and on a loop while it is on screen in the tab you are looking at. Either way a video stops when it leaves the screen, its tab is hidden or the window is minimised.
- **Exports and excalidraw.com:** a PNG or SVG export (and an assistant's `view_drawing_image`) shows the video's box, not a frame of it, and excalidraw.com shows an empty embed. The file stays a valid `.excalidraw`.

### Scripts

| Command                | Description                                                                            |
| ---------------------- | -------------------------------------------------------------------------------------- |
| `npm start`            | Launch the Electron app (requires a prior build)                                       |
| `npm run build`        | Build the renderer app for production                                                  |
| `npm run dmg`          | Package the app and a DMG (`scripts/package.mjs`)                                      |
| `npm run smoke`        | Test the packaged app (see [Testing](#testing))                                        |
| `npm run try`          | Run an unseen copy of the app to try a change by hand (see [Testing](#testing))        |
| `npm run profile`      | Count the calls and tokens agents need for a set of requests (see [Testing](#testing)) |
| `npm run compile`      | Lint → Test → Format → Build → Package DMG                                             |
| `npm run lint`         | Run ESLint                                                                             |
| `npm run format`       | Run Prettier                                                                           |
| `npm run format:check` | Check formatting without writing (used in CI)                                          |
| `npm test`             | Run the unit tests once                                                                |
| `npm run test:watch`   | Run the unit tests in watch mode                                                       |

### Testing

Unit tests use [Vitest](https://vitest.dev/) and sit next to the code they cover as `*.test.js`. `vitest.config.mjs` splits them into two projects:

- **main** (Node): `preload.test.js`, `electron/**/*.test.js` and `shared/**/*.test.js`. These load the CommonJS modules with `createRequire`. The preload test swaps a fake `electron` into Node's require cache, because `vi.mock` can't intercept a CommonJS `require`.
- **renderer** (jsdom): `excalidraw-app/src/**/*.test.{js,jsx}`. Hooks are tested with `@testing-library/react` and a mocked `window.electronAPI`. The real `@excalidraw/excalidraw` is used; `excalidraw-app/src/test/setup.js` stubs the canvas context it touches on import. `App.test.jsx` is the exception: it mocks the `Excalidraw` component to check the props `App` passes.

Unit tests never launch Electron or touch your real drawings or electron-store. File I/O tests write to a temp directory.

`npm run smoke` covers what they can't: it runs the packaged app from `dist/` (after `npm run build && npm run dmg`) and checks drawing, autosave, formulas, exports, tab restore, the MCP bridge and the protections in [#6](#6-security). It uses a copy of the app with throwaway data and drawings, so it is safe to run while your own app is open. The copy runs unseen (`--test-in-background`, see `electron/backgroundRun.js`): its window is transparent, never comes to the front and takes neither the keyboard nor the mouse, so you can keep working while it runs. `SMOKE_SHOW=1 npm run smoke` shows the window.

`npm run try` runs the same kind of unseen copy to try a change by hand: `start [app]`, then `call <tool> '<json>'` for one of the MCP tools, `eval '<js>'` for code in the page, `click x y [2]`, `key Escape`, `shot file.png [selector]` for a picture of the page (not of the screen), `ask "…"` to put a request to a fresh Claude Code agent that has only this copy's tools (it prints the tools the agent used), and `stop`.

`npm run profile -- <label>` measures the wording of the MCP tools without a built app: it puts the 29 requests in `scripts/profile/prompts.mjs` to fresh Claude Code agents connected to a stand-in app (the real request handler under jsdom) and records the calls, turns and tokens each took. `--repo <checkout>` picks whose `mcp/server.cjs` the agents use, so a worktree of `main` is the baseline; `score` and `size` compare recorded runs and the size of the tool definitions. It needs the `claude` CLI and Playwright's Chromium (`npx playwright install chromium`), and every request is a paid agent run. See `scripts/profile/README.md`.

CI (`.github/workflows/ci.yml`) runs lint, format check, tests and the renderer build on every pull request and on pushes to `main`. Renovate only automerges once that check is green.

New dependency versions wait 7 days before they are installed (`.npmrc`, `renovate.json`), so a hijacked release has time to be caught. Security fixes proposed by Renovate and all Electron updates skip its wait. If npm then refuses one for being too new, install it with `--min-release-age=0`.

### Menu Shortcuts

| Shortcut / Menu           | Action                                         |
| ------------------------- | ---------------------------------------------- |
| ⌘N                        | New drawing                                    |
| ⌘O                        | Open file                                      |
| File → Open Recent        | Reopen a recent drawing (with **Clear Menu**)  |
| ⌘S                        | Save                                           |
| ⌘⇧S                       | Save As                                        |
| ⌃⌘S                       | Show or hide the slides panel                  |
| ⌥⌘P                       | Present from the current slide                 |
| ⌥⇧⌘P                      | Present from the beginning                     |
| ⌃⌥⌘P                      | Present in full screen                         |
| View → Appearance         | System / Light / Dark                          |
| ⇧⌥D (Excalidraw shortcut) | Toggle light / dark (sets the Appearance menu) |

The app also supports **file association** — double-clicking a `.excalidraw` file or using "Open With" will launch the app and load that file.

### Window title and proxy icon

The window title is the current file's name without its extension (`diagram.excalidraw` → "diagram"; only the last extension is dropped, so `a.b.excalidraw` → "a.b"), or "Untitled" when no file is open. On macOS the title also carries a proxy icon: drag it like the file, or ⌘-click the title for the folder path menu.

The renderer's save controller is the single source of truth: whenever the current file, dirty flag or content changes (startup load, ⌘N, ⌘O, Save As, Finder / Open Recent, edits) it sends one `set-document-state` report, and the main process updates the title, the represented filename and the edited dot from it. The renderer is the only side that knows a file actually loaded (a parse failure leaves the previous drawing in place), so the main process doesn't keep a second copy of this state. `index.html`'s `<title>` is ignored (`page-title-updated` is prevented).

### Open Recent

Every time a file becomes current through Open, Save As, Finder double-click / Open With, or Open Recent, the main process records it in one place: it saves `lastOpenedPath` and calls `app.addRecentDocument()`. macOS fills **File → Open Recent** (and the Dock menu's recent items) from that list. Choosing an item works whether a window is open (the file is handed to it, after saving the current drawing) or all windows are closed (a new window opens with that file).

If a recent file was moved or deleted, the app shows an error ("… can't be opened") and leaves the current drawing untouched. Electron has no API to remove a single entry from the list; **Clear Menu** empties it.

### Appearance (theme)

**View → Appearance** offers **System** (default), **Light** and **Dark**. The choice is stored in electron-store as `themePreference` and also sets `nativeTheme.themeSource`, so native menus and dialogs match. With **System**, the app follows macOS appearance changes live.

- Excalidraw's own theme toggle (main menu, or ⇧⌥D) stays visible. Using it sets the preference to that explicit theme (**Light** or **Dark**), and the Appearance menu updates to match. Choose **System** again to go back to following macOS.
- Files saved by this app don't contain a theme (Excalidraw leaves `appState.theme` out of `.excalidraw` files), but files from other tools or older Excalidraw versions can. That `appState.theme` is **ignored when loading**: opening a file never changes the app's theme.
- The window background matches the effective theme before the drawing loads, so there's no white flash on launch in dark mode.

### Shape Library

Your shape library (the "Library" sidebar) is saved automatically, separately from your drawings, so it's available in every drawing and survives restarts:

```
~/Library/Application Support/excalidraw-mac/library.excalidrawlib
```

It uses the standard `.excalidrawlib` format (`{ "type": "excalidrawlib", "version": 2, "libraryItems": [...] }`), so you can back it up or import it into excalidraw.com. Writes are atomic (temp file + rename). The renderer never chooses this path; it only sends library items over the `get-library` / `save-library` IPC channels.

If the file is unreadable as a library (invalid JSON or not an `.excalidrawlib`), the app starts with an empty library and copies the bad file to `library.excalidrawlib.bak`. The original is only replaced once you change the library.

#### Installing libraries from libraries.excalidraw.com

1. Open the Library sidebar and click **Browse libraries**. The site opens in your default browser.
2. Click **Add to Excalidraw** on a library. Your browser asks to open **excalidraw-mac**; allow it.
3. The app comes to the front and asks you to confirm adding the shapes. Confirmed libraries are merged into your existing library.

This works through the `excalidraw-mac://` URL scheme, which the packaged app registers with macOS (`protocols` in `scripts/package.mjs`). The site redirects to `excalidraw-mac://addlibrary#addLibrary=<library url>&token=<token>`. For safety, the app only downloads library URLs that are `https://libraries.excalidraw.com/...` (exact host, default port, no credentials). Anything else is rejected and logged. The app always asks before adding shapes, even when the request came from this app's own browse link.

`npm start` registers the scheme for the development Electron binary. macOS may keep routing `excalidraw-mac://` links to whichever copy of the app registered last, so after testing in dev, open the packaged app once to make it the handler again.

## References

- [Excalidraw GitHub Repository](https://github.com/excalidraw/excalidraw)
- [Excalidraw Documentation](https://docs.excalidraw.com/)
- [Electron Documentation](https://www.electronjs.org/)
- [Electron Packager](https://github.com/electron/packager)
- [electron-store](https://github.com/sindresorhus/electron-store)
