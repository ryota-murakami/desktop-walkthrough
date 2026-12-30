---
name: verify-dw-explain-protocol
description: Model-checks (TLA+) how `dw explain` numbers, publishes and confirms explainer pages while other dw explain calls, a `dw explain --clear` and the HUD's explainer panel run at the same time. Use when a change touches the functions of packages/dw/src that coverage.tsv lists (showPage, publishPage, buildPage, savePage, clearPanel, clearRecord, holdLock and their parts), the `rendered` report in explainer/page.html, or the "rendered" case of hud/Explainer.swift, or when someone asks whether parallel dw explain calls can collide or lose a page.
---

# Verify the dw explain protocol

`dw explain` writes a numbered page into the explainer panel and into the running record, then waits until the panel says it rendered that page. Several dw explain calls can run at once (an agent sends two pages back to back, or a `--clear` lands mid-page), and the HUD renders pages on its own schedule. Tests run one order of these steps. This check tries every order of the steps of a small model, `DwExplain.tla`, with the TLC model checker.

TLA+ fits because the question is about the order of steps across processes, not about one function's inputs.

## What it checks

| Property | In one sentence | Harm when broken | Now |
|---|---|---|---|
| `NoNumberCollision` | A new page never takes a number the panel already lists. | Two pages share a number: one overwrites the other in the panel and in the record. | holds |
| `RecordMatchesPanel` | Whenever no dw explain holds lock 7, the record holds exactly the pages the panel lists. | The Handout built from the record misses pages the reader saw, or shows ones they did not. | holds |
| `AckSound` | dw explain says "the panel did not confirm it rendered" (exit 3) only when the panel has not reported its page by then. | A false "HUD closed?" alarm, and the page's diagram errors are never printed. | holds |
| `AckFresh` | The report dw explain takes as its page's confirmation is of the version it built. | Diagram errors are printed for another version of the page: a broken page passes as fine. | holds |

Each holding property was seen failing on a broken copy of the protocol (`Variant = "unlock-early"`: lock 7 let go right after the page number is taken; `Variant = "shared-rendered"`: pre-#10 single shared `rendered.json` without `buildId`). `check` reruns those broken copies every time, so a property that can no longer fail shows up as UNEXPECTED.

## Run it

```bash
.claude/skills/verify-dw-explain-protocol/check
```

It needs Java 17 or newer (`brew install openjdk@17`). On first run it downloads the pinned tla2tools 1.7.4 into `.tools/` and checks its sha256. The run takes about 10 seconds. Each check prints one line:

- `HOLDS`: the property held in every reachable state.
- `KNOWN FINDING`: the current code breaks the property in the way recorded below.
- `CAUGHT`: the broken copy broke the property, as it must.
- `UNEXPECTED`: a check came out otherwise. Read the next section.
- `STALE`: covered code changed since the sync commit. See "When the covered code changed".

Exit 0 means everything came out as expected and nothing covered changed. Exit 1 means a check came out otherwise. Exit 2 means covered code changed, or Java or the jar is missing. TLC's full output, with any counterexample, is in `out/<check>.out` (ignored by git).

## Read the result

Read every result with the pstack `/statechart` skill. For a violation it shows the shortest path to the bad state in plain words. For a pass it draws how the system moves between states.

- **`holds` came out violated.** Turn the counterexample into steps of the code, using the model map below. If the code allows that order, it is a real bug: report it with those steps. Do not weaken the property or the model until it passes, and do not change product code unless the user asks. If one step of the trace is not one step of the code (the model let two things happen apart that the code does together, or the reverse), the model is wrong: fix the model.
- **`ack` or `ack-fresh` came out holding.** The finding may be fixed. Confirm in the code which change fixed it. Then change its expectation in check.ts to `holds` and move it to "Fixed findings".
- **A `mutant-*` check came out holding.** The property no longer catches the break it guards. The model drifted from the code, or the property became vacuous. Fix that before you trust a pass.
- **`error`.** TLC could not parse or evaluate the model. The reason is in `out/<check>.out`.

## Does my change touch it?

`coverage.tsv` lists every covered unit (a function is an exported one of `packages/dw/src`, from its `export` line to its closing brace), its hash at the sync commit, and the sync commit itself (the `# sync` line). `check` compares the hashes on each run and prints `STALE` for a unit that changed.

The files of `dw` below are in `packages/dw/src`. Lock 7 is `explain/.dw-lock`, lock 8 the Record's `pages/.dw-lock` and lock 9 `explain/.dw-code-lock`: the numbers are the model's names for them.

| Covered unit | What the model takes from it |
|---|---|
| explain/show.ts `showPage`, `publishPage`, `placePage` | The page path from `holdLock` on `explain/.dw-lock` to its release: the number, the build, the save in the Record; its own report goes at the end |
| explain/show.ts `confirmPage`, `waitForReport` | The wait for `(page, buildId)` in `rendered/<buildId>.json` (or `rendered.json`) |
| explain/clear.ts `clearPanel`, `emptyPanel` | The `--clear` path |
| explain/page.ts `buildPage`, explain/panel.ts `listPage` | `buildId` in the data of `pages/NNN.html`; `index.json` written beside itself and renamed: the page is listed, `.current` is set |
| record/page.ts `savePage`, `stagePage`, `installPage`; record/clear.ts `clearRecord`, `archivePages`, `removeArchived` | The Record's pages (lock 8, always taken inside lock 7 on these paths) |
| os/lock.ts `holdLock` | `open` with `O_EXLOCK`, the lock that `flock` takes: one holder at a time |
| explainer/page.html `type: 'rendered'` | A loaded page reports `{type: 'rendered', page: data.n, buildId: data.buildId, ...}` |
| hud/Explainer.swift `case "rendered":` | Writes `rendered/<buildId>.json` atomically (when `buildId` is valid) and `rendered.json` |

## When the covered code changed

1. Read what changed: `git diff <sync commit> -- <the STALE files>`, looking at the STALE units.
2. For each change, find the model actions that describe it (model map below). Update them so that each action is again one step the code takes without another process seeing a half-done state. Keep the names of the functions.
3. A new step that writes index.json, rendered.json or the record, or a step that moves in or out of the lock 7 section, needs its own action.
4. Run `check` until every check comes out as expected, or until you have a real violation to report.
5. Only after you have confirmed that the model describes the code at HEAD, run `check --record`. It writes the current hashes and HEAD's commit into coverage.tsv. Never run it only to silence STALE.

## Model map

| Action in DwExplain.tla | Code |
|---|---|
| `TakeLock`, `LockBusy` | `holdLock` on `explain/.dw-lock` (`showPage`, `clearPanel`), which gives up after `DW_LOCK_WAIT` ("being changed by another dw: nothing changed"). A page or a `--clear` that gets the lock and finds the panel handed to another walkthrough, or one still starting (`panelRefusal`), or a page whose `--record` was taken over or whose record is gone, gives up the same way: it lets the lock go and writes nothing. So does a page that is to be stacked over one the panel does not list (`--over`, issue 239) |
| `Number` | `placePage`: `.current`, then max + 1 for a new page, a stacked one too (`--over`: its index entry also names the page it lies over). Under lock 7, `--page N` takes N or refuses the rewrite if the page is missing or its build no longer matches the expected Pause build |
| `CancelPrepared` | `preparedStepGate` in `publishPage`: a prepared page gives way to typing, a message, a replacement card or Stop before the first page write. The computed number stays local, and lock 7 is released. |
| `RmRendered` | Pre-#10 mutant only (`Variant = "shared-rendered"`): `rendered.json` removed before the build |
| `Build` | `buildPage`: unique `buildId` embedded in `pages/NNN.html`; pages gains N; `.current` becomes N, or the shown page for a `--page` rewrite |
| `Record` | `savePage` |
| `Unlock` | The release of lock 7 in `showPage`, however `publishPage` ended |
| `CodeRead` | `readCode` (time passes), then `confirmPage`. A rewrite of a page the reader does not have before them (`pageOnScreen`: the HUD's `on-screen` file, else `.current`) returns 0 here and cleans its own report file. The reader turns pages at any time, so the model lets a rewrite take either way |
| `Confirmed`, `TimedOut` | `waitForReport`: 200 pauses of 50 ms, matching `(page, buildId)` in `rendered/<buildId>.json` (or `rendered.json`), cleaning only its own report file, then exit 0, or exit 3 with "the panel did not confirm it rendered" |
| `SwitchedOff` | `waitForReport` ends at the look that finds the Explainer switched off (`surfaceOn`, read after the reports, so that a press between the two is seen: issue 377), and `confirmPage` returns 78: the page is in the panel and the record, and not on the screen (issue 354). With the switch off before the page is published `dw explain` ends with 78 before `showPage`, outside the model |
| `ClearRecord`, `ClearIndex`, `ClearRendered` | `--clear` (`clearPanel`): `clearRecord`; `emptyPanel`, the pages moved aside and the empty index renamed into place; then `rendered.json` removed (leaving per-build files in `rendered/` for in-flight waiters), `clearCode` and the release of lock 7 |
| `PanelLoads`, `PanelReports` | The panel loads any listed page. A stacked page and the page under it are in a web view each: both can be loaded at once, and closing the stacked one drops a report it has not sent, as a load that replaces another does in the model. page.html posts `rendered` with `buildId`; Explainer.swift writes `rendered/<buildId>.json` and `rendered.json` |

`MC.tla` holds the scenario: two new pages (`a`, `b`), one `--page` rewrite (`r`, which also stands for `--replace`, since both rewrite the shown page) and one `--clear` (`z`). Each `.cfg` file is one check.

## Findings in the current code

None.

## Fixed findings

Fixed in GitHub issue #10: each build of `dw explain` gets a unique `buildId` embedded in the page's data by `buildPage`, echoed in the `rendered` postMessage by `explainer/page.html`, and written atomically to `explain/rendered/<buildId>.json` (plus backwards-compatible `rendered.json`) by `hud/Explainer.swift`. `dw explain` no longer removes `rendered.json` before building, `--clear` removes only `rendered.json`, and the wait matches both `page` and `buildId` before removing only its own per-build file on exit.

**F1: a confirmation removed by another call (`AckSound`).**

1. `dw explain a.md` builds page 1, lets go of lock 7, reads the code of its links, and starts waiting for rendered.json to name page 1.
2. The panel renders page 1, and Explainer.swift writes `{"page": 1, ...}` to rendered.json.
3. Before the wait's next look (every 0.5 s), `dw explain b.md` took lock 7 and ran `rm -f "$EXPLAIN/rendered.json"`.
4. rendered.json never named page 1 again, so the first call printed "page 1 written, but the panel did not confirm it rendered (HUD closed?)" and exited 3.

**F2: another version's report taken as the confirmation (`AckFresh`).**

1. `dw explain a.md` builds page 1 and starts waiting.
2. Before the panel reported it, `dw explain c.md --page 1` (or `--replace`) rewrote page 1.
3. Without `buildId`, either call could accept the other version's `{"page": 1, ...}` report and print diagram counts and errors for the wrong version.

## Scope

- **Verified:** every order of the steps of two new pages, one `--page` rewrite and one `--clear`, with the panel loading any listed page at any moment and reporting late. Page numbers go up to 4.
- **Assumed:** holdLock excludes every other holder, also a `dw` of an older version (`flock`). Each index.json and rendered.json write is one rename (`replaceFile`, Swift `.atomic`).
- **Left out:**
  - File-system failures. A failing `savePage` leaves the page in the panel but not in the record and prints a retry command, so `RecordMatchesPanel` is claimed only for runs where no file operation fails.
  - A `dw explain` that is ended after the panel listed the page and before the record held it (Stop on a prepared page: TERM to its process group, KILL 100 ms later; Ctrl-C). The page is then in the panel and not in the record until its mark (`.recording` in the panel's folder: page, build, record) is read under lock 7 by the wait that ended the step, or by the next `dw explain`, `dw explain --rebuild`, `dw record`, `dw go` or `dw end`: `savePending` saves that one page when the panel lists it and shows the mark's build. It tries once: a page the record cannot take is named with the command that records it, and the mark goes, saved or not; only a save that fails after `dw end` (no record is being recorded) names `dw record <name>` and leaves the mark for it. `dw go`, and every one of them when the record's folder is gone or the panel's own files cannot be read, keeps a copy of the page in `explain/cleared/` instead, names it and takes the mark away; it stays only when no copy can be made. While that mark stays, `dw explain` and `dw explain --rebuild` let lock 7 go and change nothing, as `dw record` and `dw explain --clear` do after any save that fails. The next `savePage` or `dw explain --clear` clears what the step left in the record's folder. No signal ends the command between the renames of `installPage`: it does not wait for anything there. A Stop after them leaves handbook.md as it was until the next save. `CancelPrepared` is the step's own look before it writes; an end by force after it is not in the model.
  - `clearRecord` takes lock 8 twice: once to put back or remove what an ended dw left, then for the archive. Both are inside lock 7. A page set aside that the first cannot put back (its rename fails, a file-system failure as above, or something that is no page holds its name) stops the clear there, with nothing removed; `savePage` says such a page and goes on with its save.
  - Locks 8 and 9 themselves. They are always taken inside lock 7 on these paths, and `holdLock` gives up after `DW_LOCK_WAIT`, so they cannot deadlock.
  - The code cache (lock 9): the page's `--local` pairs, kept inside lock 7 right before `Build` (`readCode` with `mode: 'pairs'`), and the read after it. `clearCode`'s own comment says a read may put an entry back after a clear, harmlessly.
  - `dw record`, `dw explain --rebuild` and `dw start`, which also take lock 7 or move the record pointer.
  - Runs without a running record, dw handout's renderer, and time beyond "the 10-second wait can run out whenever rendered.json does not name the page".
- A pass covers this model, not `dw` itself.

## Changing the model

- `DwExplain.tla` is the model, `MC.tla` the scenario, `<check>.cfg` one check each, `check.ts` the runner (`check` starts it).
- A new property needs its own `.cfg` and `run` line, and a broken copy that breaks it: add a `Variant` value to the model and a `mutant-*.cfg`, as `unlock-early` does.
- A bigger scenario (three new pages, two clears) goes in `MCCalls` and `MCKind` of MC.tla. The state count grows fast, so keep the run under a minute.

## When changes skipped this check

Use the pstack `/maintain-formal-verification-skill` skill to bring the model, coverage.tsv and the sync commit back in line with the code.
