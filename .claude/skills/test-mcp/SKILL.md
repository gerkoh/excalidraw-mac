---
name: test-mcp
description: Test a change to the MCP tools by prompting another agent in Herdr like the user would. Use after changing a tool, its description or the server instructions, once the new build is in /Applications.
---

# Test an MCP change through another agent

Calling a tool yourself doesn't show that an agent will pick it when the user asks in their own words. So play the
user, and let another agent work out which tools to use.

`herdr agent list` works from any terminal on this Mac, also outside Herdr. If it lists no agents, ask the user to
open one in Herdr.

Before installing the build, check that no other session is using the app: `herdr agent list` and `rex block ls`
show who else is working, and `pgrep -fl excalidraw-mac.app/Contents/MacOS/excalidraw-mac$` shows a test copy
running. Another session's test app has the same bundle id as the user's, so a quit sent by bundle id can close the
wrong one. If someone is testing, ask them first, and leave `/Applications` alone until they are done.

0. **Add the change to the deck scenario in `scripts/smoke.mjs` (`checkDeck`)**, in the fewest calls its entry
   in `mcp/mcp-how-to-use.md` gives, and run `npm run smoke`. It is kept, so the next change is tested against
   it too. Write a one-off script only for what a kept check can't cover.
1. **Try the tools on a throwaway copy of the app first**, before the build goes to `/Applications`: start the
   built binary with `--user-data-dir=<temp folder>` and call the tools over `<temp folder>/mcp.sock` with
   `callApp` from `mcp/socketClient.cjs`. Stop it by the process id you started, never by bundle id.
2. **Protect the user's drawings.** If the test needs content, copy a drawing to a temporary folder and open the
   copy with `open_file`. Keep a second copy to compare with afterwards.
3. **Connect an idle agent to the new build.** An open session keeps the old tools until it reconnects.
   A reconnect brings new replies but not always new arguments: an open session can keep the old tool
   descriptions. To test that an agent finds a new argument on its own, use a session started after the install.

   ```bash
   herdr agent list   # pane_id, agent_status and session id; yours is $HERDR_PANE_ID
   herdr agent prompt <pane> "/mcp reconnect excalidraw-mac"
   ```

4. **Prompt it like the user:** short, casual, only the result they want. Don't name the tool or explain the
   feature. Then send a follow-up that should use the feature without asking for it.

   ```bash
   herdr agent prompt <pane> "im doing a smoke test, dont touch my real drawings. <what the user wants>" --wait --timeout 300000
   herdr agent prompt <pane> "<a follow-up that builds on it>" --wait --timeout 300000
   ```

   For example, to test `new_tab`: "draw how DNS works, keep it separate from what i have open".

   The agent's folder decides its taste: `excalidraw.preferences.md` there is handed to it by `list_tabs`.
   Test in a folder without one to see the tools alone, and with one to see that it is followed.

   Also ask the agent what it lacked: "what did you have to guess or work around?". Its answer names missing
   inputs and unclear replies that the tool calls alone don't show.

5. **Check the result yourself**, not just the agent's report: the app with `list_tabs`, `read_drawing_json` and
   `view_drawing_image`, the copy against the one you kept, and which tools the agent called.

   ```bash
   herdr agent read <pane> --source recent-unwrapped --lines 100
   jq -r 'select(.type == "assistant") | .message.content[]? | select(.type == "tool_use") | .name' \
     ~/.claude/projects/*/<session id>.jsonl | tail -20
   ```

   `mcp/mcp-how-to-use.md` lists what the user asks for and the fewest calls that do it. Pick prompts from it,
   compare the calls the agent made with its entry, and add what the user asked for when it isn't there.

6. **If it picked the wrong tool, took a detour or needed a hint**, fix the tool descriptions in `mcp/tools.cjs` or
   the instructions in `mcp/server.cjs`, rebuild, and test again. Use an agent that hasn't seen the hint.
