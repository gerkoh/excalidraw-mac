# Profiling agents without the app (work in progress)

As used on 2026-12-28 to reword the MCP tools; not yet tidied or wired to an npm script. Paths inside the
files still point at the container it was written in (`/tmp/xm`, `/home/user/excalidraw-mac`, a scratch folder).

- `mockapp.vitest.js`: the real `handleMcpRequest` behind Unix sockets, one fresh "app" per socket, with six
  starting drawings (`blank`, `deck`, `messy`, `arch`, `table`, `video`). It has to be copied to
  `excalidraw-app/src/assistant/zzmockapp.test.js` to run under the renderer test project; it is not named
  `*.test.js` here so that `npm test` doesn't start it.
- `render.cjs`: turns the stand-in's SVG into PNG or JPEG with Playwright's Chromium.
- `restart.sh`: starts both.
- `prompts.mjs`: 29 requests, the drawing each is asked in, and what a good run looks like.
- `profile.mjs <label> <repo> <model> <search|upfront> [ids] [parallel]`: puts each request to a fresh
  `claude -p` agent connected to `<repo>/mcp/server.cjs`, and records its calls, turns and tokens.
- `rejudge.mjs <label>…`: scores recorded runs with the current rules.
- `size.cjs <repo>`: characters and rough tokens of the tool definitions and the instructions.
