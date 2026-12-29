---
name: test-mcp
description: Test a change to the MCP tools by asking a fresh agent like the user would. Use after changing a tool, its description or the server instructions.
---

# Test an MCP change through another agent

Calling a tool yourself doesn't show that an agent will pick it when the user asks in their own words. So play the
user, and let another agent work out which tools to use.

The agent is one you start yourself, connected to an unseen copy of the app (`npm run try`, see "Don't take over
the computer" in `AGENTS.md`). Nothing touches the user's app, drawings or screen, and nobody has to open an agent
for you. A session that was already open is no use anyway: it keeps the tools it started with.

0. **Add the change to the deck scenario in `scripts/smoke.mjs` (`checkDeck`)**, in the fewest calls its entry
   in `mcp/mcp-how-to-use.md` gives, and run `npm run smoke`. It is kept, so the next change is tested against
   it too. Write a one-off script only for what a kept check can't cover.
1. **Start the copy:** `npm run try -- start` (the build in `dist/`), or
   `npm run try -- start /Applications/excalidraw-mac.app`. If the test needs content, copy a drawing to a
   temporary folder and open the copy with `npm run try -- call open_file '{"filePath":"…"}'`, never the
   original.
2. **Ask like the user:** short, casual, only the result they want. Don't name the tool or explain the
   feature. Then a follow-up that should use the feature without asking for it.

   ```bash
   npm run try -- ask "compare these three accounts for me: …"
   npm run try -- ask "the last one was deleted, take it out" --continue
   ```

   Each `ask` without `--continue` is a new agent that has seen nothing. It runs the MCP server from this
   checkout (`mcp/server.cjs`), so a description changed in `mcp/tools.cjs` or `mcp/server.cjs` is tested at
   once, without building. Changes to the app itself need a build and a new `start`.

   The agent runs in an empty folder: no project instructions and no `excalidraw.preferences.md`. To see that
   preferences are followed, put one in `$TMPDIR/xtry/agent/` before asking.

   Also ask what it lacked: "what did you have to guess or work around?". Its answer names missing inputs and
   unclear replies that the tool calls alone don't show.

3. **Check the result yourself**, not just the agent's report. `ask` prints each tool it called, in order, and
   any error it got. Look at the drawing with `npm run try -- call read_drawing_json '{}'` and
   `npm run try -- shot /tmp/x.png`.

   `mcp/mcp-how-to-use.md` lists what the user asks for and the fewest calls that do it. Pick prompts from it,
   compare the calls the agent made with its entry, and add what the user asked for when it isn't there.

4. **If it picked the wrong tool, took a detour or needed a hint**, fix the tool descriptions in `mcp/tools.cjs` or
   the instructions in `mcp/server.cjs`, and ask again with a new agent (no `--continue`): one that has seen the
   hint proves nothing.
5. **Stop the copy:** `npm run try -- stop`.

To measure a rewording instead of trying one request, use `npm run profile -- <label>`
(`scripts/profile/README.md`). It needs no built app: fresh agents are put the 29 requests in
`scripts/profile/prompts.mjs` against a stand-in app, and their calls, turns and tokens are recorded. Run it on a
worktree of `main` too (`--repo`) and compare with `npm run profile -- score`. Every request is a paid agent run,
so use `--only` while iterating. Its pictures are crude: what depends on how a drawing looks is still asked of the
real app with `npm run try -- ask`.

To test with an agent the user already has open (they will say so), `herdr agent list` shows it, and
`herdr agent prompt <pane> "/mcp reconnect excalidraw-mac"` then `herdr agent prompt <pane> "<prompt>" --wait`
asks it. That agent draws in the user's real app, so start with "im doing a smoke test, dont touch my real
drawings".
