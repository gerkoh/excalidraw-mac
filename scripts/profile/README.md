# Profiling agents without the app

`npm run profile` counts what a request costs an agent. Each of the 29 requests in `prompts.mjs` is put to a
fresh headless Claude Code agent that has only the excalidraw-mac tools, and its calls, turns and tokens are
recorded. The agents talk to a stand-in app, so no built app is needed and nothing touches your app or screen.
Use it to compare two wordings of `mcp/tools.cjs` or `mcp/server.cjs`.

```bash
npm run profile -- after                          # all 29, this checkout's wording
npm run profile -- before --repo ../main-worktree # the same against another checkout's mcp/server.cjs
npm run profile -- trial --only whats,find --model haiku --tools upfront --parallel 2
npm run profile -- score before after             # recorded runs, scored with the rules as they are now
npm run profile -- size [checkout] [--each]       # characters and rough tokens of the tools and instructions
npm run profile -- list                           # the requests and their ids
npm run profile -- sessions [--days 7] [--show <id>] [--mark]   # what your own sessions cost
```

`sessions` is the other half: it asks no agent. It reads your Claude Code sessions on this Mac, keeps the
requests that used the excalidraw-mac tools, and reports their calls, turns, tokens and detours, since the
last `--mark`. `.claude/skills/profile-and-develop-mcp/SKILL.md` says what to do with the report.

- `--repo` is the checkout whose `mcp/server.cjs` the agents start (default: this one). For a before and after,
  make a worktree of `main` (`git worktree add ../main-worktree main`) and pass it. The stand-in app is always
  this checkout's, so a change to the app's replies shows in both.
- `--model` is passed to `claude` (default `sonnet`). `--tools search` (default) loads tools when needed,
  `upfront` loads all of them at the start.
- Runs are kept in `scripts/profile/results/<label>/`, one file per request (not in git). A label run again
  replaces the requests it runs.

It needs the `claude` CLI, signed in, and Playwright's Chromium (`npx playwright install chromium`; the
`playwright` package itself is not used). `PROFILE_CHROMIUM` names another Chromium or Chrome binary.

Each request is a real agent run and is paid for as one, so use `--only` while trying things out. One run of the
same wording differs from the next by about 5 calls over the 29, so only larger differences mean something.
The stand-in's pictures are crude, so check a wording that depends on how a drawing looks in the real app
(`npm run try -- ask`, see `.claude/skills/test-mcp/SKILL.md`).

## Files

- `profile.mjs`: the command. Starts the renderer and the stand-in app in a temporary folder, runs the agents,
  and stops what it started.
- `prompts.mjs`: the requests, the drawing each is asked in, and what a good run looks like.
- `judge.mjs`: scores a recorded run against its entry in `prompts.mjs`.
- `sessions.mjs`: reads real sessions and flags their detours (`flagsOf`), for `sessions`.
- `mockapp.vitest.js`: the stand-in app. The real `handleMcpRequest` behind Unix sockets, one fresh "app" per
  socket, with six starting drawings (`blank`, `deck`, `messy`, `arch`, `table`, `video`). It runs under Vitest
  (for jsdom and the real `@excalidraw/excalidraw`) with `vitest.config.mjs` here. It isn't named `*.test.js`
  and the config at the top of the repo doesn't include it, so `npm test` never starts it.
- `render.mjs`: turns the stand-in's SVG into PNG or JPEG with Chromium, headless.
