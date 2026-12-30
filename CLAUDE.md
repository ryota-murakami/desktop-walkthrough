# CLAUDE.md

Project guide and agent instructions for `desktop-walkthrough` (`AGENTS.md` is a symlink to this file).

## One User, One Mac

This plugin is ryotamurakami's own, for this Mac (the one [references/this-mac.md](references/this-mac.md) describes). It has no other user and runs on no other machine.

- Never weigh "other users", "end users" or "another machine" in a design, a question, a review or a doc.
- How ryotamurakami works goes into `SKILL.md` and `references/`; a checked fact about this Mac, with nothing private in it, goes into `references/this-mac.md`. A walkthrough appends what it learns to `~/.config/desktop-walkthrough/notes.md`, which no update replaces.
- A value is masked only when the Explainer is exported as a Handout (issue 113). Never add a mask to the HUD, the Mirror, a Note, a record or a log; `scripts/check` fails on one.
- This repository is public: no file, commit, issue or pull request names another of ryotamurakami's projects; examples use `acme/shop`. `scripts/check` fails on a name listed in `~/.config/desktop-walkthrough/private-names.txt` (one a line, outside the repository; issue 204).

## Taking an issue through ship

Work in units that can be verified and merged together. Read the issue **and its latest comments** before choosing the unit. Keep a separate branch and worktree for it. No session runs this checkout ([The Installed Plugin](#the-installed-plugin)), so it can change at any time.

1. **Specify and review.** Use `gstack-spec` to record the current behavior, proposed change and acceptance checks on the issue. Run `gstack-plan-ceo-review` for scope decisions, `gstack-plan-devex-review` for developer-facing changes and `gstack-plan-design-review` for UI changes when needed. Then run `gstack-plan-eng-review` and record the decisions alongside the spec. Reuse a current spec and review when resuming.
2. **Implement and review the diff.** Reproduce the failure, add a check that catches it and verify the fix. Follow the invariants below, including rebuilding committed artifacts. Run `gstack-design-review` and `gstack-devex-review` where applicable. Before `gstack-ship`, run `open-code-review-delegate` on the full diff against the base branch. Verify each finding against the code. Fix confirmed bugs, retest and repeat the full review until a pass finds no bugs. Other suggestions do not block ship. Use Fable for external reviews (`GSTACK_CLAUDE_MODEL=fable` with `gstack-claude-code`) and verify the model in the result.
3. **Run `gstack-qa` in the VM** (`scripts/qa-vm run <commit> -- <command>`: it makes the VM when there is none, and copies the commit in). Verify the revision under review. Map each acceptance check to its test or observation, record any changed checks and identify gaps. Keep GUI suites on the VM or CI.
4. **Run `gstack-ship` from the feature branch.** Integrate the current base, run the required tests and reviews, audit release files and docs, then verify the final content before push and PR creation. If the internal review reaches its round limit, the owner authorizes shipping after fixing and verifying the last findings. Record that approval and continue without restarting the review. Keep the private ship record outside the checkout. Link the issues and include the tested revision, evidence and remaining gaps in the PR or its evidence comment. Use `Closes` only for issues fully covered by the change.
5. **Resolve review and merge.** Run `coderabbit-resolver` on the PR. CodeRabbit's incremental review is off. Confirm the initial review or use the resolver's single fallback review if the bot cannot provide one. A pull request that starts only the workflow `docs` (Markdown at the root, in `references/` and in `docs/`, and `fixtures/skill-evals/`; not `CLAUDE.md` or `references/hud.md`, which tests of the HUD read) does not wait for it. The gate below waits for a review, so here it is the run of `docs` on the head (`gh run watch <run> --exit-status`), and the merge takes that head's SHA. Check a review that comes later against the code, and fix what is right in the next change (issue 269). Check inline threads and findings in the review body. Validate fixes before pushing, answer false positives with evidence and resolve the threads. Go straight to CI after fixes without requesting another review. Run the resolver's `scripts/check-ci-status.sh` on the final head. With no unresolved threads, merge using `gh pr merge "$PR_NUMBER" --merge --match-head-commit "$VERIFIED_SHA"` with the SHA returned by that check. If the head moves, repeat the gate.
6. **Verify delivery.** Check the merge on `main` and the linked issues. Run `scripts/plugin-update`: it waits for the version the merge gets and ends with 0 once Claude Code has it. Update the checkout, and stop the VM when it ran (`scripts/qa-vm down`). Keep any unverified requirement open and record where to resume.

See [PR #142](https://github.com/ryota-murakami/desktop-walkthrough/pull/142) for the [spec](https://github.com/ryota-murakami/desktop-walkthrough/issues/105#issuecomment-7804170970), [engineering review](https://github.com/ryota-murakami/desktop-walkthrough/issues/105#issuecomment-7804326399) and [evidence by acceptance check](https://github.com/ryota-murakami/desktop-walkthrough/pull/142#issuecomment-7806453111).

## Requirements

- **Runtime (macOS)**: [agent-desktop](https://github.com/vercel-labs/agent-desktop) native binary with Accessibility permission (`System Settings -> Privacy & Security -> Accessibility`), Xcode Command Line Tools (`swiftc`), and `Terminal.app` (for `dw term`). `python3` renders the WAV sound effects. `scripts/tools` lists the paths for `scripts/dw` and `scripts/dw-bench`. `scripts/dw` stops when Node is missing, `dw go` and `scripts/dw doctor` at the first other missing executable, and each names it. Checks set `DW_TOOLS` to `scripts/test-tools` for their stand-ins.
- **`dw` runtime**: Node `>=22` at `NODE_BIN` in `scripts/tools` for the committed `packages/dw/dist/dw.mjs` (zero `node_modules`), which has every command. `scripts/dw` starts it in `/`, so the Node and npm that a project's `package.json` asks for do not count, and the bundle goes back to the caller's folder and environment.
- **`dw debug` runtime (optional)**: Node `>=22` at `NODE_BIN` in `scripts/tools` for the committed `packages/debug/dist/debug.mjs` (zero `node_modules`), and PhpStorm with its built-in MCP server on (`Settings | Tools | MCP Server`; it has the Debugger MCP Toolset). `scripts/dw doctor` says whether it answers.
- **Code previews on code links (optional)**: `git` (reads matching local clones without fetching, lists a clone's checkouts, so that a link opens the file of the one whose branch has its commit, and searches a clone for the names a text leaves as plain inline code) and `gh` (fallback when no local clone matches). `DW_CODE_WAIT` (default `10` s, max `300` s) bounds each `gh` call; `DW_CODE_BUDGET` (default `20` s) is the time after which a command starts no further code read (`dw note`, `dw explain`, `dw explain --rebuild`, `dw resume`; `dw diff show` takes `10` s unless it is set); a read already under way still ends at its own limit. `DW_CODE_NAMES_WAIT` (default `1` s, max `300` s) bounds the search for the names a text leaves as plain inline code, inside what `DW_CODE_BUDGET` has left; a search that did not end says so in one line. Cached files live in `~/.local/state/desktop-walkthrough/explain/code/` (`0700`/`0600`), skip reading when `explain.codePreview` is off, and are cleared by `dw explain --clear` (unless a Note still has code links), `dw explain --clear-code`, `dw start`, and `dw end`.
- **Spoken questions (optional)**: the setting `Spoken question` (`voice.mode`, off as installed), Microphone permission for the terminal that starts the HUD (`System Settings -> Privacy & Security -> Microphone`; `dw doctor` names the app), and Apple's Japanese speech model (142.6 MB, which the HUD installs at the first listening). The sound stays on this Mac.
- **Screen-capture & real-pointer checks**: `scripts/hud-acting-check` (for `R` window captures; `--no-screen` skips `R`), `scripts/hud-preview-check --captures`, `scripts/hud-preview-pointer-check --captures`, and `scripts/check --screen` require Screen Recording permission for the terminal (`System Settings -> Privacy & Security -> Screen & System Audio Recording`). `scripts/hud-preview-pointer-check` (opt-in `CGEvent` check, excluded from `scripts/check --screen`) also requires Accessibility permission and hands-off or VM execution. `scripts/hud-mirror-pointer-check` posts clicks and keys to the whole screen session, and `scripts/hud-typing-bench` posts keys the same way and loads every core: run them in CI (part 2 of the job `hud`, and the job `xcode-27`) or a VM only.
- **Development (packages & hooks)**: Node `>=22.18` (it reads the TypeScript of `packages/checks` as it is) and `pnpm` (`pnpm@12.21.0`; run `pnpm install`, then `pnpm verify` or `pnpm check`). A walkthrough needs neither: Claude Code runs the hooks as they are, and `dw` needs only Node `>=22` (no `pnpm` or `node_modules`) because built artifacts (`packages/dw/dist/dw.mjs`, `packages/debug/dist/debug.mjs`, `packages/mirror/dist/index.html`, `packages/handout/dist/*`) are committed.
- **Runtime state & records**: built HUD binaries (`StatusHUD` with the `StatusHUD.app` it runs in, `HandoutRenderer`), `settings.json`, logs, the Draft of the Mirror's Input box (`mirror-draft.txt`), and `dw debug`'s state (`debug/`: sessions and layout) live in `~/.local/state/desktop-walkthrough/` (never in this repo). The Debug browser's Chrome profile is the IDE's, in `~/Library/Caches/JetBrains/<IDE>/JavaScriptDebugger/chrome-profiles/`: `dw` removes only the run files a Chrome that is gone left there (`SingletonLock`, `SingletonCookie`, `SingletonSocket`, `DevToolsActivePort`). Recorded walkthroughs live in `~/.config/desktop-walkthrough/walkthroughs/`.

## The Installed Plugin

Claude Code runs a copy of this repository, `~/.claude/plugins/cache/desktop-walkthrough/desktop-walkthrough/<version>/`, and replaces it only when the version changes. This checkout is for development: another branch, an uncommitted edit or a `git pull` here changes nothing in a session.

- **Install.** Follow [README.md, Install](README.md#install). Check that `claude plugin list --json` prints one enabled `desktop-walkthrough@desktop-walkthrough`, with its `installPath` in that folder and no `readFromFolder`. When it prints `readFromFolder` (a marketplace added from a folder), run `claude plugin marketplace remove desktop-walkthrough` first: Claude Code does not add GitHub over it.
- **Version.** After a merge the workflow `plugin-version` raises it on `main` (`scripts/plugin-version`), once for all the merges that landed before its run. Leave `version` in `.claude-plugin/plugin.json` alone in a pull request, unless it sets a higher one on purpose (0.22.0).
- **Update.** Run `scripts/plugin-update` after a merge. It ends with 0 once the copy holds what `main` holds, and builds that version's HUD unless a HUD runs (issue 260). An open session keeps its version, the manual and `dw` included, until `/reload-plugins`.
- **Try a branch.** `claude --plugin-dir <worktree>` starts a session with the worktree's plugin alone. Edits load at `/reload-plugins`, but a session that was handed the rules keeps them: after an edit of a Rule file, start a new one. Its state folder is everyone's (`~/.local/state/desktop-walkthrough/`): its `dw go` takes over a walkthrough that runs.
- **Go back.** `claude --plugin-dir ~/.claude/plugins/cache/desktop-walkthrough/desktop-walkthrough/<version>` starts a session with an earlier version. Claude Code keeps its folder for 14 days. With `--plugin-dir` on a folder that is not there, the session runs the installed version and does not say so: `dw doctor` prints the version and the folder in use. For good, revert the merge on `main`: that is a newer version with the older content. The revert of pull request #229 takes the workflow away with it, so that revert sets a higher `version` itself.
- **Run the checkout again.** `claude plugin marketplace add "$HOME/repository/desktop-walkthrough"`.

`scripts/plugin-check` runs these steps in a scratch home. To check that the hooks run, run `dw start` in a session, look for `bridge:   connected`, and end it with `dw end`. `dw go`, which the skill runs, returns before that line. Keep the two agent-desktop skills installed separately.

## Repo Map

| Path | Role |
| --- | --- |
| `SKILL.md`, `skills/dw/SKILL.md` | Claude Code operating manual and its symlink |
| `.claude-plugin/plugin.json`, `.claude-plugin/marketplace.json`, `hooks/` | Claude Code plugin + marketplace manifest and in-process bridge (`hooks/register.ts`, `hooks/mirror.ts`, `hooks/commands.ts`), the Rules message the Bridge hands to the agent (`hooks/rules.ts`, `hooks/rulesRecord.ts`), and the Handout's masker (`hooks/secrets.ts`, which no hooks module imports) |
| `scripts/rules` | The Rule files of a walkthrough, in the order the Bridge hands them to the agent (`dw rules` lists them) |
| `scripts/tools`, `scripts/test-tools` | The fixed paths of the programs `scripts/dw` and `scripts/dw-bench` run on this Mac, and the paths the checks take from `PATH` instead, with their stand-ins first (`DW_TOOLS`) |
| `packages/protocol`, `packages/mirror`, `packages/handout`, `packages/codepreview` | Zod bridge/UI schemas, single-file Mirror page (`dist/index.html`), Handout builder/controller (`dist/`), inline HTML script specs |
| `packages/dw` | `dw` in TypeScript (issue 301), built into one file (`dist/dw.mjs`): `src/commands.ts` the commands, `src/call.ts` what runs before and after each of them, `src/dw.ts` the object every function takes, a folder for each thing `dw` handles. `scripts/dw` starts it ([ADR 0003](docs/adr/0003-dw-is-one-node-bundle.md)) |
| `packages/debug`, `fixtures/debug/` | `dw debug`'s IDE side as one committed Node ESM bundle (`dist/debug.mjs`): the `DebuggerBackend` seam with its `jetbrains` backend (PhpStorm's Debugger MCP Toolset over MCP), state files, values, Pause page and Note Markdown; and the stand-in IDE and Chrome its tests and those of `packages/dw` run against |
| `hud/` | macOS AppKit `StatusHUD` sources (`HUD`, `AppShell`, `Bar`, `Border*`, `Dimming*`, `EnterNext*`, `Acting*`, `LayoutRules`, `HIGRules`, `Mirror*`, `MirrorFocusRules`, `Answers`, `InputBox`, `InputBoxRules`, `InputAttachments`, `Explainer`, `NoteGrant`, `CodePreview*`, `Caption`, `Navigation*`, `Dialog`, `DialogNotification`, `MenuBarItem`, `UITerm*`, `Note`, `NoteRules`, `ModifierRelease`, `EditorState`, `ScreenCheck`, `KeyCast`, `Reading`, `Sound`, `Effects`, `Settings*`, `Controls`, `Appearance`, `PopupFrame`, `Pending`) |
| `handout/main.swift`, `explainer/*.html`, `sounds/synth.py` | Offscreen WebKit `HandoutRenderer`, Explainer/Code preview/Note/Effects HTML templates, procedural WAV sound generator |
| `packages/checks` | The checks in TypeScript that Node reads as it is, with no build and no npm package (issue 309): `src/check.ts` is `scripts/check`, `src/check/steps.ts` its steps, `src/static/` the checks that read the tree (each a function that takes the root and gives its problems), `src/hud-cases.ts` and `src/typecheck-hooks.ts` the two scripts of those names, `src/lib/` what the programs share. The scripts that need this Mac: `src/gui/` the GUI checks, their lock and the build of their programs, `src/bench/` `scripts/dw-bench`, `src/vm/` `scripts/qa-vm`, `src/aqua/` `scripts/in-aqua`, `src/plugin/` the three `scripts/plugin-*`, `src/live/` the two live checks. Each `scripts/<name>` starts `src/<name>.ts` |
| `scripts/dw`, `scripts/check`, `scripts/hud-*`, `scripts/handout-check`, `scripts/skill-eval.mjs`, `scripts/dw-bench`, `scripts/hud-library` | The launcher of `packages/dw`, verification runners (files of two lines that start their module of `packages/checks`), the build of a GUI check's program against one library of the HUD (`HUD_LIBRARY=<folder>` keeps it), and the questions that check the manual (`fixtures/skill-evals/tasks.json`) |
| `scripts/in-aqua` | Runs a command in the screen session of whoever is logged in, from a shell outside it (an agent's, one over ssh). It gives no leave to show a HUD on this Mac's screen |
| `scripts/plugin-version`, `scripts/plugin-update`, `scripts/plugin-check`, `.github/workflows/plugin-version.yml` | A merge's way to the installed plugin: the version raised on `main`, the copy brought up to it, and the check of both |
| `scripts/qa-vm` | The macOS VM for the checks that need a screen: made, used and cleaned up (issue 263) |
| `hud-tests/`, `fixtures/` | Swift unit (`unit/`), acting (`acting/`), preview (`preview/`), real-pointer (`preview-pointer/`, `mirror-pointer/`), golden (`fixtures/hud-golden/`), and link (`fixtures/code-links/links.tsv`) test suites, and the program of `scripts/hud-typing-bench` (`typing-bench/`) |

## Commands

```sh
scripts/check                                      # Every check, side by side (add --strict: a case that could not be set up is no pass)
scripts/check --only "<part of a step's name>"     # Some of its steps; with words that no name holds it lists the names
scripts/check --docs                               # The checks of the documents alone, about a second: what CI runs for a change of Markdown
scripts/hud-unit                                   # Swift rule + offscreen render unit tests (no screen required)
scripts/hud-unit --write-navigation                # Regenerate the Navigation tables of references/hud.md (U456 fails while they differ)
scripts/hud-cases W41                              # What a test of the HUD protects; without an id all of them, --grep <words>, --free W acting for a new id
scripts/hud-acting-check --no-screen --part 1/2    # The first half of its phases (VM or CI), as a job of CI runs it
pnpm --filter @dw/dw test                          # dw's commands, each started as the agent starts it, against stand-ins; `exec vitest run src/note` in place of `test` runs those of a folder
pnpm --filter @dw/checks test                      # The checks themselves, each against broken samples
pnpm --filter @dw/debug test                       # dw debug's backends, values and Markdown against the stand-in IDE, bridge and Chrome
scripts/handout-check                              # Headless WebKit Handout + HUD golden checks
pnpm verify                                        # turbo: oxlint, prettier check, types, tests and build, the HUD's Swift among them
claude plugin validate . && claude plugin test .   # Claude Code plugin validation and hook suite
scripts/plugin-check                               # A merge's way to the installed plugin, with real Claude Code sessions in a scratch home (no sign-in)
scripts/qa-vm run HEAD -- scripts/hud-preview-check  # A check that needs a screen, in the VM (up, status, down, rm: scripts/qa-vm -h)
scripts/plugin-update                              # After a merge: bring main's new version into Claude Code's folder
.claude/skills/verify-dw-explain-protocol/check    # TLA+ protocol verification for dw explain acks
scripts/skill-eval.mjs run after . --out <dir>     # Ask a headless Claude the manual's questions (run on the old manual too, then `compare`)
scripts/dw-bench --runs 10                         # The commands' share of a walkthrough's waits on the real HUD (VM or CI only), against issue 80's limits
scripts/hud-typing-bench --check                   # How long a key takes to show in the Mirror's Input box on the real HUD (VM or CI only); --tree <checkout> measures another version
scripts/dw timing [<record>]                       # Where the time of a walkthrough went: each wait split into commands and the rest
scripts/rules-live-check --runs 3                  # Real headless Claudes: one is handed the rules and gives three random words written into them, five show that no command acts before the rules (asks a model: by hand)
scripts/side-live-check --pieces <file>            # 80 Side questions to a real Claude: how soon the first word comes and whether the answers hold; `scripts/hud-acting-check --phase side --pieces <file>` in the VM plays them into the real HUD (asks a model: by hand)
scripts/side-live-check --places <folder>          # The same for 20 places in four real windows: `scripts/hud-acting-check --phase places --in <folder>` in the VM writes their lists and pictures, this puts a real Claude's answers there, and the VM's second run scores where the Guide pointer rests; one more question is asked as if spoken, over the terminal (by hand)
scripts/delivery-live-check                        # A real, idle headless Claude gets three messages (a leading path, ordinary text and a question with an image path) and answers each; --before-first-tick: a message written before the Bridge's first look (asks a model: by hand)
```

Run screen-dependent GUI suites (`scripts/hud-acting-check --no-screen`, `scripts/hud-acting-check --phase navigation`, `scripts/hud-preview-check`, `scripts/check --screen`) in the VM of `scripts/qa-vm` or CI — never disturb the user's live desktop. Each GUI check waits for another one on the same desktop (`packages/checks/src/gui/lock.ts`, up to `DW_GUI_LOCK_WAIT` seconds). The lock sets `DW_HUD_MUTE=1`: the HUD of a check makes no sound.

## Non-Negotiable Invariants

- **Committed `dist/` parity**: after editing `packages/mirror`, `packages/handout`, `packages/debug`, `packages/dw`, `packages/protocol`, `hooks/secrets.ts`, or inline scripts copied from `explainer/page.html`, run `pnpm build` and commit updated `packages/*/dist/**`.
- **`scripts/dw` decides nothing**: no `if`, no loop, no function. A command of `dw` is a function of `packages/dw/src` and a line in its `COMMANDS` and `USAGE` ([ADR 0003](docs/adr/0003-dw-is-one-node-bundle.md)).
- **Rule files**: list every guide needed during a walkthrough in `scripts/rules`. The Bridge hands every listed file to the agent in the Rules message. No line of `SKILL.md` sends the agent to a file under `references/` (`rulesReachTheAgent` in `packages/checks`, a step of `scripts/check`).
- **One start command**: the rule files name `dw go` alone as the way to start or take up a walkthrough. `oneStartCommand` in `packages/checks` fails on `dw start` or `dw resume` shown as a command, in a code span or on a line of a fenced block, in a rule file of this plugin.
- **`HUD.usableFrame(of:)`**: sole reader of `screen.visibleFrame` across `hud/*.swift` (enforced by `scripts/check` and CI).
- **Every part has its name, one from the code to the screen**: a surface and a part have the headword of `GLOSSARY.md` everywhere: in the code, on the screen, in the settings, help texts, VoiceOver, the journal, `dw`'s output, the documents and the titles of the tests, in English also in a Japanese sentence (`Mirror を表示／隠す`; issue 382, `namesOnTheScreen` in `packages/checks`; a name that is gone, such as `banner` for the Note, `oneNameForEachSurface`). a button, a grip, an edge or a surface of the HUD has an entry in `GLOSSARY.md` and carries that name (`uiTerm` on a view, `dwUITerms` in a page of `explainer/`, `data-ui-term` in the Mirror), and a help text goes into `helpText`, never `toolTip` ([docs/development/loop.md](docs/development/loop.md), `hud/UITermRules.swift`; `uiTermsFromTheGlossary` in `packages/checks`, W501).
- **`*Rules.swift`**: a new `hud/*Rules.swift` goes into `RULE_SOURCES` (`packages/checks/src/gui/rules.ts`), which `scripts/hud-unit` compiles with the unit tests.
- **The HUD builds for macOS 26 and draws for this Mac**: `buildHud` (`packages/dw/src/hud/program.ts`) and the Handout renderer's build pass `-target arm64-apple-macos26.0`, and `scripts/check` and CI type-check `hud/*.swift` and `handout/*.swift` for it. Use macOS 26 APIs such as `NSGlassEffectView` directly. Draw for Dark Mode with Reduce motion and Increase contrast off; only `packages/handout` follows its readers' settings. The step "only this Mac: macOS 26 and Dark Mode only" of `scripts/check` fails on `#available(`, `#unavailable(`, `isOperatingSystemAtLeast` or a lookup of `NSGlassEffectView` by name, and on a read of Light Mode (with `NSApp.appearance = nil` and a `color-scheme` that names light, in CSS or a `<meta>`), Reduce motion or Increase contrast, comments included.
- **TLA+ explain protocol**: changes to the functions of `packages/dw/src` that `.claude/skills/verify-dw-explain-protocol/coverage.tsv` lists, `explainer/page.html` (`type: 'rendered'`), or `hud/Explainer.swift` (`case "rendered":`) must pass `.claude/skills/verify-dw-explain-protocol/check` with `0 STALE`.
- **Unique test IDs**: take a new one from `scripts/hud-cases --free <letter> <suite>`; keep `U`/`V` IDs unique in `hud-tests/unit/` and `W` IDs unique per suite in `hud-tests/acting/` and `hud-tests/preview/`.

## Default Layout

The first launch of a HUD with layouts applies Default Layout once and saves earlier frame files (`hud-position`, `hud-width`, `hud-height`, `explain-frame`, `mirror-frame`, `ask-position`) into `~/.local/state/desktop-walkthrough/layout-before/` (marked by `.kept`). Choosing Default Layout in the settings card's `Layout` menu with the bar out of it saves the same files into `layout-last/` (with its own `.kept`). While a HUD runs, `解除（前の配置に戻す）` in that menu turns the layout off and puts the frames back, from `layout-last/`, else `layout-before/`. To restore pre-layout frames from `layout-before/` while no HUD is running (`scripts/dw end`), as for a HUD that does not start, run:

```sh
cd ~/.local/state/desktop-walkthrough && test -e layout-before/.kept && sh -c 'for f in hud-position hud-width hud-height explain-frame mirror-frame ask-position; do [ -e "layout-before/$f" ] && { cp -p "layout-before/$f" "$f" || exit 1; }; done; for f in hud-position hud-width hud-height explain-frame mirror-frame ask-position; do [ -e "layout-before/$f" ] || rm -f "$f"; done; rm -f hud-layout'
```

(`packages/checks/src/wayBack.spec.ts` and `hud-tests/acting/FirstLaunch.swift` `W47` extract and execute this block directly.)

## Agent skills

### Issue tracker

GitHub Issues of `ryota-murakami/desktop-walkthrough`, through `gh`; pull requests are no request surface. See `docs/agents/issue-tracker.md`.

### Triage labels

The five default labels (`needs-triage`, `needs-info`, `ready-for-agent`, `ready-for-human`, `wontfix`). See `docs/agents/triage-labels.md`.

### Domain docs

Single-context: one `GLOSSARY.md` and `docs/adr/` at the root. See `docs/agents/domain.md`.

## Reference Pointers

- **Terminology (canonical names)**: read [GLOSSARY.md](GLOSSARY.md) before naming HUD surfaces, their parts, states, or commands.
- **What the user sees on the HUD (surfaces, bar states, Navigation, Spaces, layouts)**: read [references/hud.md](references/hud.md).
- **Cutting or moving text of `SKILL.md` or `references/`**: read [docs/development/editing-the-manual.md](docs/development/editing-the-manual.md).
- **HUD/bridge/test development loop**: [references/developing.md](references/developing.md) says which file of `docs/development/` to read before changing `hud/`, `hooks/`, `packages/dw`, or `hud-tests/`.
- **Handout export contract & error codes**: read [references/handout.md](references/handout.md) and [fixtures/hud-golden/README.md](fixtures/hud-golden/README.md).
- **`dw debug` (per-IDE setup, the rhythm of a Pause, values, Hold limit, error codes)**: read [references/debug.md](references/debug.md) before changing `packages/debug`, `fixtures/debug/` or `packages/dw/src/debug`.
- **Explainer Markdown, code links, and `values` syntax**: read [references/explainer-markup.md](references/explainer-markup.md).
- **Walkthrough Records, resume, and repeat**: read [references/records.md](references/records.md).
- **Past incidents & machine-specific notes**: read [references/pitfalls.md](references/pitfalls.md) (what a rule asks of the agent), [references/incidents.md](references/incidents.md) (what `dw`, the HUD or the Bridge now holds by itself; a new incident goes into the one that fits, with its Held by cell) and [references/this-mac.md](references/this-mac.md).
- **Mirror architecture & Claude Code TUI reference**: read [docs/adr/0001-the-mirror-redraws-the-conversation.md](docs/adr/0001-the-mirror-redraws-the-conversation.md), [docs/adr/0002-the-input-box-is-native.md](docs/adr/0002-the-input-box-is-native.md) (why the Input box is the HUD's own) and `docs/claude-code-tui/` (`messages.md`, `spinner-and-prompt.md`, `tools.md`).
- **TLA+ explain protocol checker**: read [.claude/skills/verify-dw-explain-protocol/SKILL.md](.claude/skills/verify-dw-explain-protocol/SKILL.md).
- **Operating manual**: [SKILL.md](SKILL.md).
