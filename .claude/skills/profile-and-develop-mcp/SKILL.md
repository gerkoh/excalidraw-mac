---
name: profile-and-develop-mcp
description: Profile how the user's own Claude sessions used the excalidraw-mac tools, and turn each detour into a fix. Use when asked to profile the MCP, profile another agent's tool calls, or make the tools more efficient from real use.
---

# Profile real sessions, then improve the tools

One round: collect what the user's sessions cost, find the detours, fix what caused them, measure again, and
mark the sessions as dealt with. The next round starts where this one ended, so each round works on what the
last one's fixes did not already solve.

The collecting is a command, not your judgement: the same sessions always give the same report. Don't write a
script to read transcripts yourself. If the report lacks something you need, add it to
`scripts/profile/sessions.mjs` with a test, so the next round has it too.

## 1. Collect

Asked only to "profile", with nothing else said, don't ask what to look at: take everything since the last
mark, in every project, and carry on through step 2 on your own. When the user does say a time or a repo,
that is the scope, and the two can be combined:

| The user says                                    | Run                                                   |
| ------------------------------------------------ | ----------------------------------------------------- |
| "profile", "profile the MCP"                     | `npm run profile -- sessions`                         |
| "the last two days", "this week"                 | `npm run profile -- sessions --days 2`                |
| "since Monday", "from 1 January"                 | `npm run profile -- sessions --since 2027-01-01`      |
| "my kube work", "the interview repo"             | `npm run profile -- sessions --project kube`          |
| "kube, this week"                                | `npm run profile -- sessions --project kube --days 7` |
| "what the other agent just did", "that last one" | the newest rows of `--days 1`, then `--show <id>`     |

With no mark yet, the first run covers the last 7 days. `--project` takes any part of the path of the folder
the session was started in. `--show 815336b2:14` prints one request in full: each call, what it sent and what
came back.

It reads every Claude Code session on this Mac (`~/.claude/projects`), in any project, and keeps the requests
that called an excalidraw-mac tool. Agents this repo starts to test itself are left out (`--tests` includes
them). The report is also kept in `scripts/profile/results/.sessions/` (not in git: it holds what the user
typed).

Choose what to look at; don't take in everything and try to fit it:

- **Start from the printed report only.** It is one row per request. Two weeks of heavy use is about 200
  rows; if it is longer than that, narrow it with `--days` or `--since` and work through it a stretch at a
  time.
- **`--show` only the requests you are going to act on:** the flagged ones, and the few with the most calls.
  A request with one or two calls and no flag needs no second look.
- **Never open the transcripts or the kept `.json`** (megabytes of replies and pictures). If the report and
  `--show` don't tell you enough, that is a gap in `sessions.mjs` to fill.
- **The user may name the scope** ("the last session", "what the other agent just did", "my kube work"):
  then report on that and nothing else, with `--project` for a repo. The newest rows are at the bottom.

Per request: the calls in order, turns, tokens read, seconds, and flags. A flag is a rule on the calls (the
rules are `flagsOf` in `sessions.mjs`):

| Flag            | The calls show                                                  | Usually means                                          |
| --------------- | --------------------------------------------------------------- | ------------------------------------------------------ |
| `error`         | a call refused or failed                                        | an input the schema allows but the app refuses         |
| `reread`        | a read after a change                                           | the change's reply lacked something the agent needed   |
| `picture`       | a picture after a change                                        | the agent didn't trust the reply, or placed by x and y |
| `redraw`        | drawn, then drawn again with `replace`                          | the first layout was wrong: look at both pictures      |
| `repeat`        | the same call twice, or two arranges                            | the first did not finish the job                       |
| `by-hand`       | a width or height set by the agent                              | something should have sized itself                     |
| `order-by-hand` | every slide id listed to `arrange_slides` after `update_slides` | the order asked for was not the order kept             |
| `lookup`        | `list_tabs` right before a read                                 | the instructions didn't send it straight to the read   |

## 2. Read the flagged requests

For each flagged request, `--show` it and answer one question: what did the agent lack when it made the extra
call? Put each in one of four groups:

- **The tool did the wrong thing** (an overlap left behind, a slide that kept its old size): fix the app.
- **The tool was right but the reply or description didn't say so**: fix the words in `mcp/tools.cjs` or
  `mcp/server.cjs`.
- **A chain that is longer than it needs to be, with nothing wrong** (draw, section, arrange, show every
  time): give one tool the input that does it in one call.
- **The agent's own habit, once**: leave it. Act on what happens in two requests or more, or what cost the
  user a wrong result.

Also read the requests with no flags but many calls (the `Calls` column), and the `Asked` column as a whole:
what kinds of things did the user ask this time that `scripts/profile/prompts.mjs` has no entry for?

Tell the user what you found before changing anything: a table of detour, cause, and proposed fix. They may
know the request was unusual.

## 3. Reproduce, fix, measure

1. **Replay the calls** against the installed app before touching the code, so the cause is seen and not
   guessed: `npm run try -- start /Applications/excalidraw-mac.app`, then the request's calls with
   `npm run try -- call <tool> '<json>'` on a small drawing of your own. Keep the script: it is the before
   and after.
2. **Fix** with a unit test for the behaviour, and add the request to the deck scenario in
   `scripts/smoke.mjs` (`checkDeck`) in the fewest calls that should now do it.
3. **Build, install and test** as `AGENTS.md` says, and replay the same calls on the new build.
4. **Ask a fresh agent** the user's own words (`.claude/skills/test-mcp/SKILL.md`) and count its calls. If it
   still makes the extra call, the description is what is missing, not the code.
5. **Keep it measured and written down:** add the request to `scripts/profile/prompts.mjs`, in the user's
   words, with the most calls a good run needs (`max`), and give it a row in `mcp/mcp-how-to-use.md` (or
   correct the row it has). What was measured and what went wrong goes in `docs/mcp-measured.md`, which is
   local and not in git.

## 4. Report and mark

Give the user the TL;DR `AGENTS.md` asks for, with a before and after table: calls, and the chain. When they
are fine with it and it is merged:

```bash
npm run profile -- sessions --mark
```

The mark is the time of the last request reported, so the next round starts after it. It covers every
project, so it is refused with `--project`: after a round on one repo, leave the mark where it is. Don't mark sessions
whose detours were left for later: say which were left, and why.

## What this can't see

- Only Claude Code sessions on this Mac. Another client leaves no transcript here.
- Only what the agent did. That the user undid an edit, or fixed it by hand afterwards, is not recorded: ask
  them when a request looks as if it went wrong without a flag.
