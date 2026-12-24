# Agent instructions

## Before starting

Pull the trunk branch, then branch from it.

## Git conventions

### Branches

Format: `<type>/<description>`. Trunk branches (`main`, `master`, `develop`) take no prefix.

**Types** (use the short form, matching the commit type):

| Type                                                    | For                                                  |
| ------------------------------------------------------- | ---------------------------------------------------- |
| `feat/`                                                 | a new feature                                        |
| `fix/`                                                  | a bug fix                                            |
| `hotfix/`                                               | an urgent fix to production                          |
| `release/`                                              | preparing a release, e.g. `release/v1.2.0`           |
| `chore/`                                                | non-code work: dependencies, tooling, config         |
| `docs/`, `refactor/`, `test/`, `perf/`, `build/`, `ci/` | my extension: same meaning as the commit types below |

Don't use the agent-source prefixes (`ai/`, `claude/`, `codex/`, `copilot/`, `cursor/`): name the
branch for what it does, not who wrote it.

**Description rules:**

- Only lowercase `a-z`, digits `0-9`, hyphens between words, and dots (for versions).
- No uppercase, spaces, underscores or other characters.
- No consecutive, leading or trailing hyphens or dots, and no hyphen next to a dot.
- Short but descriptive. Include a ticket number when there is one, lowercased:
  `feat/proj-123-new-login`.

Valid: `feat/add-login-page`, `fix/header-overflow`, `chore/upgrade-node-v20.11`, `release/v1.2.0`.
Invalid: `Feat/Add-Login`, `feat/new--login`, `feat/-new-login`, `fix/header_bug`, `fix/header bug`,
`release/v1.2.0.`, `wip/stuff`.

### Commits

```
<type>[(scope)][!]: <description>

[body]

[footer(s)]
```

**Header:**

- `type` is required, `scope` optional: a noun naming the part of the codebase, in parentheses,
  e.g. `feat(parser): …`.
- A colon and one space, then the description: a short, imperative, lowercase summary with no
  trailing period (`add retry to upload`, not `Added retry to upload.`). Aim for ≤ 72 characters.

**Types:**

| Type       | For                                                      | SemVer |
| ---------- | -------------------------------------------------------- | ------ |
| `feat`     | a new feature (required for features)                    | minor  |
| `fix`      | a bug fix (required for fixes)                           | patch  |
| `docs`     | documentation only                                       | —      |
| `style`    | formatting, whitespace; no behaviour change              | —      |
| `refactor` | restructuring with no behaviour change                   | —      |
| `perf`     | a performance improvement                                | —      |
| `test`     | adding or fixing tests                                   | —      |
| `build`    | build system or dependencies                             | —      |
| `ci`       | CI configuration and scripts                             | —      |
| `chore`    | other maintenance that doesn't touch src or tests        | —      |
| `revert`   | reverting earlier commits; list them in a `Refs:` footer | —      |

**Body:** separated from the header by one blank line. Explain _what_ changed and _why_, not how;
free-form, any number of paragraphs. Always include one unless the header says it all
(e.g. `docs: fix typo in README`).

**Footers:** one blank line after the body, git-trailer style: `Token: value` or `Token #value`.
Tokens use `-` for spaces (`Reviewed-by`, `Refs`, `Closes`, `Co-Authored-By`), e.g. `Refs: #123`.

**Breaking changes** (any type; means a major version bump), marked either way or both:

- `!` before the colon: `feat(api)!: drop the v1 endpoints`.
- A footer, uppercase exactly: `BREAKING CHANGE: <what breaks and how to migrate>`
  (`BREAKING-CHANGE` is equivalent).

**One commit per logical change.** If a commit fits more than one type, split it.

Example:

```
fix(upload): retry on 503 before failing

The storage API returns 503 during its nightly rollover. Uploads now retry
three times with exponential backoff instead of failing on the first error.

Refs: #241
```

## Node version

Don't upgrade Node on its own. It stays on the major version inside Electron (Node 24 for Electron 45), so
tests run on what the app runs on. When an Electron upgrade brings a newer Node, change `.nvmrc`, `engines` in
`package.json` and the Node limit in `renovate.json` together.

On this Mac the default `node` is newer: run npm with Node 24 first on the PATH
(`PATH="$(brew --prefix node@24)/bin:$PATH"`).

## Testing a build

None of this needs asking. Do it for every app change, including experiments that may never be merged:

Finish the code and everything that doesn't need the UI first (`npm test`, lint). Then build once, install to
`/Applications`, and do all UI and integration testing there, since that is the app the Excalidraw MCP is linked
to. Don't build or test a temporary copy first.

1. Rebase on the pulled `main`, then `npm run build && npm run dmg`.
2. Install: quit the running app, move `/Applications/excalidraw-mac.app` to the Trash as the backup, and copy in
   `dist/mac-arm64/excalidraw-mac.app`. If the app won't quit (it may be asking about unsaved work), stop.
   Quitting breaks any other agent that is drawing through the MCP: if one is working (check Herdr and Rex),
   ask to be told when it is idle and install then, and tell it afterwards that the app restarted.
3. Test the installed app while it is closed: `npm run smoke -- /Applications/excalidraw-mac.app`, then
   whatever the change touches with `npm run try` (below), using copies of drawings, never the originals. Do
   the testing yourself instead of handing over a list of things to check.
4. Reopen the app in the background: `open -g -a /Applications/excalidraw-mac.app`.

### Don't take over the computer

The user is working in other apps while you test. A test must never bring a window to the front, take the
keyboard or the mouse, or photograph the screen.

- `npm run smoke` runs its copy of the app unseen (`--test-in-background`: a transparent window that never
  comes forward, no Dock icon). `SMOKE_SHOW=1` shows it, only when the user asks to watch.
- To try something by hand, use `npm run try`: `start /Applications/excalidraw-mac.app` runs an unseen copy
  with a throwaway data folder,
  `call <tool> '<json>'` uses one of the tools Claude (or another assistant) has, `eval '<js>'` runs code in the page, `click x y [2]` and
  `key Escape` act in the page, `shot file.png [selector]` takes a picture of the page, `ask "…"` puts a
  request to a fresh agent connected to the copy, and `stop` ends it.
  Look at the picture yourself to judge how something looks.
- Don't use `osascript … activate`, `open` without `-g`, System Events clicks or keystrokes, or
  `screencapture`. A menu item is covered by `electron/menu.test.js`; what it opens is tried with `npm run try`.
- The one step that touches the user's own app is the install. Before quitting it, check that it isn't the
  app in front (`osascript -e 'tell application "System Events" to get bundle identifier of first process
whose frontmost is true'`): if it is, the user is in it, so ask first. An editor open in it loses what was
  typed.

If the MCP tools changed, also follow `.claude/skills/test-mcp/SKILL.md` after step 4.

If the security policy blocks a feature, fix the feature or allow the one thing it needs. Don't add
`unsafe-eval` or inline scripts, or turn a fuse back on (see Security in `README.md`).

New tests: before adding one that differs from a neighbour only in its input, check the code
branches on that difference; if not, add a row to the existing test. A test must fail when the
behaviour breaks and pass when only the internals change. `npm run test:gate` judges the tests a
change adds; `npm run test:strength` (or the Strength workflow) shows what a file's tests catch
and miss.

## Merging

When the work is done and tested, give the user a TL;DR: what changed, what was tested and the results, and
any downsides. Once they have read it and it looks fine to them, merge and push without asking again. Don't
merge before they have seen it, or while they still have questions or changes.

**Before**, if the app changed: test the build as above. If `main` moves before you merge, repeat.

**After**: push `main`, then delete the merged branch, `dist/`, `excalidraw-app/dist/`, `mcp/dist/` and any
test files you made.
