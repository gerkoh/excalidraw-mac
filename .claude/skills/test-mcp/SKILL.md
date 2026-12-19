---
name: test-mcp
description: Test a change to the MCP tools by prompting another agent in Herdr like the user would. Use after changing a tool, its description or the server instructions, once the new build is in /Applications.
---

# Test an MCP change through another agent

Calling a tool yourself doesn't show that an agent will pick it when the user asks in their own words. So play the
user, and let another agent work out which tools to use.

If `$HERDR_ENV` isn't 1, ask the user to open this session in Herdr so that the agents can talk to each other.

1. **Protect the user's drawings.** If the test needs content, copy a drawing to a temporary folder and open the
   copy with `open_file`. Keep a second copy to compare with afterwards.
2. **Connect an idle agent to the new build.** An open session keeps the old tools until it reconnects.

   ```bash
   herdr agent list   # pane_id, agent_status and session id; yours is $HERDR_PANE_ID
   herdr agent prompt <pane> "/mcp reconnect excalidraw-mac"
   ```

3. **Prompt it like the user:** short, casual, only the result they want. Don't name the tool or explain the
   feature. Then send a follow-up that should use the feature without asking for it.

   ```bash
   herdr agent prompt <pane> "im doing a smoke test, dont touch my real drawings. <what the user wants>" --wait --timeout 300000
   herdr agent prompt <pane> "<a follow-up that builds on it>" --wait --timeout 300000
   ```

   For example, to test `new_tab`: "draw how DNS works, keep it separate from what i have open".

4. **Check the result yourself**, not just the agent's report: the app with `list_tabs`, `read_drawing` and
   `view_drawing`, the copy against the one you kept, and which tools the agent called.

   ```bash
   herdr agent read <pane> --source recent-unwrapped --lines 100
   jq -r 'select(.type == "assistant") | .message.content[]? | select(.type == "tool_use") | .name' \
     ~/.claude/projects/*/<session id>.jsonl | tail -20
   ```

5. **If it picked the wrong tool, took a detour or needed a hint**, fix the tool descriptions in `mcp/tools.cjs` or
   the instructions in `mcp/server.cjs`, rebuild, and test again. Use an agent that hasn't seen the hint.
