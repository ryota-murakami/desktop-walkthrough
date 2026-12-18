---
name: desktop-walkthrough
description: Only Work with Claude Code and Antigravity.
argument-hint: "[task, tutorial URL or app to demonstrate | clear]"
---

# Desktop Walkthrough

The user watches the screen, not the chat. Every action is visible, announced before it happens, and checked after. GUI primitives come from the `agent-desktop` skill; this skill adds the HUD, the safety checks and the rhythm.

`DW` is `scripts/dw` in this plugin's folder (`${CLAUDE_PLUGIN_ROOT}` on Claude Code, `~/.gemini/config/plugins/desktop-walkthrough` on Antigravity); `references/` is in the same folder. `$DW` with no arguments lists every command and flag. State lives in `~/.local/state/desktop-walkthrough/` and survives a reboot. On Antigravity, read `references/antigravity.md` before anything else.

Argument `clear`: run `$DW clear` (closes the HUD, the agent-desktop session and the idle terminals it opened), report what it printed, and stop.

## The HUD

Each surface has one job. Put each thing on the surface that fits it.

| Surface | It says | You drive it with |
| --- | --- | --- |
| Status bar | what you are doing right now, in one line | `$DW step`, `$DW say`; the bar shows what they said last, and a stretch of other work needs a `$DW say` of its own |
| Explainer panel | the reasoning: numbered pages of Markdown, code and diagrams | `$DW explain` |
| Note popup | a few sentences beside the thing they explain | `$DW note` |
| Prompt card | a question, or a few sentences to read, with two answers and feedback buttons | `$DW ask`, `$DW wait-user` |
| Key display | the keys you send, large for a few seconds | `$DW press`; `$DW keycast` for a key sent another way |
| Mirror | the conversation, and the input box the user writes to you in | nothing: the bridge fills it |

- **Whose turn.** While `dw` narrates or acts, the Mac is yours (blue screen border, stop button); otherwise it is the user's. Keep walkthrough actions and checks in separate tool calls; act in tight stretches; after any user turn, begin with `$DW say` then `$DW front <window>` (if `dw press`/`dw click-xy` refuses focus twice, ask on the HUD).
- **Spaces.** Every surface but the bar and the screen border stays on the Space where it opened: chain `$DW front <window> &&` with `$DW explain` / `$DW note` so they land on the app's Space.
- **Reading marks.** The user marks blocks and notes as read. Read `$DW explain --progress` (and `wait-user`'s `📖 page N: x/y` line) before asking what was read; never require marks to proceed.
- **The user's controls.** Stop, the mirror, closing and hiding belong to the user. A user-closed HUD stays closed (say in chat); a hidden HUD stays hidden and keeps running, and `dw` notes when output is out of sight: leave it hidden and mention urgent prompts in chat.

## Start

1. Before showing the HUD, ask in chat (`AskUserQuestion`) how the walkthrough explains, the options in this order: **「Prompt card で補足しながら実演」** (no pages: the section's flow on the bar, each step's reason in a Note beside what you operate, a few sentences on a Prompt card), **with pages** (for what cannot be understood without reading: hard code, a design, mathematics), **bar only** (bar narration only, e.g., install/setup; skip pages, notes, and `$DW stage` unless asked later). Recommend the first unless the subject needs reading or is a setup. Skip on resume or if already specified.
2. Your first shell call is `$DW go "<name>"` alone. Use the requested record name or the subject of the request. It starts a record or restores the named one and checks the environment in the background. Do not list folders, run the doctor, inspect code or prepare the demo first. The `rules:` line tells you when the rules arrive or what to read with `$DW rules`. Wait for them before acting. Never send input to the chat window.
3. For a new walkthrough with pages, the **second command** is `$DW explain intro.md`. Write this short first page from the request alone. No `windows`, `stage`, `front`, `step`, `say` or code lookup until that page is on screen. Say what will happen, in what order and how to steer. Save the detailed explanation for later pages. On resume, use the `resume:` line. If absent, read the record's README for where to continue. Without pages, start the first section with its flow on the bar.
4. When asked to wait after each page, **open the reading card as soon as that page renders**. If the next page is still unknown, run `$DW wait-user --read "Read this page" --until-answered` in the background. Do not delay the card to research or draft later pages. Attach `--then` only for a ready step.
5. While the user reads, prepare credentials, snapshots, services, test requests and the debugger. Fix any problem `go` reports before the affected step. Use `$DW doctor` for details. Check the tool's docs and issue tracker before a workaround.
6. After the introduction, discover, never assume: `$DW windows` for window ids (they change on every relaunch), the app's own keymap or menu bar for shortcuts, the tutorial's real text for what to type. Read the screen before asking the user for a fact it already shows (a verified domain, an account name), and move through an app's own navigation instead of guessed URLs.
7. Keep watched windows on one desktop (open new ones there). Show code beside UI with `$DW layout <editor> <app>`. When the user chose pages and the walkthrough teaches why (codebase, design, framework), `$DW stage <app window>` puts app left, explainer right, and bar below the app. When they chose no pages, do not `$DW stage`. Respect any later user rearrangement.

## Each step

1. **Announce the section.** Begin each section with `$DW step "<section>" --flow "ダウンロード → 並べ替え → アップロード → 取り込み → 確かめる"`, using the whole flow of that section in Japanese. Keep it on the bar while you explain the steps beside their targets. A card temporarily covers it. For a stretch of investigation or other work, say what you are doing with `$DW say` in one line. After two minutes the bar returns to the flow. Tool calls leave the line alone. In zsh, `set -- $var` does not split words. Quote every expansion you pass to `$DW say`.
2. **Announce the step beside what you operate**, before the action: `$DW note "<one to three sentences: what, and why>" --anchor X,Y,W,H --title "<the step, in the flow's words>"`. `X,Y,W,H` is the element's bounds, or read from a screenshot. The next Note, on the next element, replaces this one. With bar only, or with nothing beside the step, `$DW say` that step instead. Notes, bar lines and tool-call descriptions are in Japanese, one line on the bar. A tool that only reads, or any tool while a question is open, leaves the bar as it is. Say when you investigate or repair the app you are showing: no silent stretches.
3. **Act** the way a person would: menus, shortcuts, typing, the app's own dialogs. Run agent-desktop as `$DW ad <command>`: stop applies, and it waits while the user types a message. What only shows something on the HUD (`say`, `step`, `explain`, `note` without `--code`) does not wait: an answer is shown at once.
4. **Check** the result against what was expected, then say what happened and what it means (the request sent, the code that ran, the rule being taught): a Note beside the result, or one line on the bar; the rest on a page when the user chose pages.

## Explain

Explain in the flow, where the user looks, on the first of these that fits:

1. **A step's what and why**: the Note beside what you operate (Each step, 2).
2. **A few sentences to read before you go on** (what the section showed, what comes next): a Prompt card, `$DW wait-user --read "<the sentences>"`. The card wraps the text and its height is capped at four line-heights (`lineHeight * 4` in `hud/AskPrompt.swift`), so the rest is cut. It waits until 次へ.
3. **What cannot be understood without reading** (hard code, a design, mathematics): a page, only when the user chose pages (Start). Choose by where the thing to read is.

**The reasoning is the thing to read: a page.** Write Markdown to a file (anywhere: every page is kept in the record) and run `$DW explain <file.md>`. It becomes a numbered page with tables, highlighted code, ` ```mermaid ` diagrams, `<details>` for optional depth and links that open in the browser or the IDE; the panel keeps the earlier pages, so the user can go back while you move on.

- One page, one idea, written for the user's level: what it is for, why it is built this way, what would break without it. Up before the action it explains, and `$DW say` which page to read. Announce the section once, before its first page, with the `--flow` command in **Each step**. Repeating `$DW step` starts a new run. A later correction: `$DW explain <file.md> --page N`.
- A diagram for a sequence, a relation or a before/after: under it, the real screen and commit-permalink links, same numbers and colours. Fix what `$DW explain` reports, then `--replace`.
- After a code block or a code link, a ` ```values ` block: values from a run, else tests or seeds, else domain-shaped; never `foo`/`bar`/`123`.
- Words that only make sense on the HUD (「右の画面で」) go between `<!-- hud-only -->` and `<!-- /hud-only -->`, each marker on its own line at column 0.
- The panel takes no keyboard focus. A new page and `$DW explain --show` put it in front, `--back` puts it behind the app's window, `--hide` closes it.

**Something in the app is the thing to read (code in an editor, a row in a table): a selection and a note.**

1. When the user chose pages, add the long page behind the app, for when they want the depth: `$DW explain <file.md> --back`. When this step was given a long page to put on screen, do that. When they chose no pages, there is no page.
2. Bring the app's window to the front (`$DW front <window>`).
3. Code in a JetBrains IDE: `$DW note <file.md> --code <file>:<from>-<to> --in <window> --title "<what the lines do>"` opens the file, selects the lines, moves the keyboard out of the editor and anchors the note to them. Anything else: select it, then `$DW note <file.md> --anchor X,Y,W,H --title "<what is selected>"`, the selection's rectangle on screen in points from the top-left (an element's bounds, or read from a screenshot). The note shows the lines `dw` marked, never a count of yours.
4. The bar only says where to look.

One selection and one note per idea: move both as the explanation moves. A new note or a new page replaces the note.

**Code explained in the order it runs** (a Call Stack, a request through the layers) is a run of steps: add `--step "<name>"` to each note. The note then shows the steps so far above its text, the current one highlighted, and the user presses an earlier step to read it again. `--planned <file>` on the first step (every step's name, one a line) gives the count its total. `$DW step` starts a new run. Never type a count (`3/5`) into a title or the bar: wait with `$DW wait-user --read --step`, which names the step and its count.

**A question from the mirror** gets its answer in a note shown with `--keep`, titled with the question it answers: the next question often builds on it, so it stays (five at most) until the user closes it. A question about code marks that code too: save the pasted lines to a file, say on the bar which file opens, then `$DW note <answer.md> --keep --code <file> --match <pasted file> --in <window>`; the editor changes to that file. When the walkthrough moves on to the next step, `$DW note --clear` removes every note: say so on the bar.

Never coin analogies or rewordings on the bar, pages, or notes (e.g. calling a shared callee 「合流」). Use exact names from code and official docs, and state inputs, outputs, and behavior.

## Wait and ask

Reading takes longer than acting, and the user answers where they are looking: on the HUD.

| You need | Command | Answers |
| --- | --- | --- |
| The user to read | `$DW wait-user --read "<what to read: four lines at most>"` | 次へ / 中断, and the feedback buttons 読んでいます and Playground |
| The user to do a step themselves (log in, authorize, type a password, change DNS) | `$DW wait-user "<what to do, one line>"` (say in chat what to do first) | 完了しました / できない・中断 |
| A yes or no | `$DW ask "<one-line question with the key facts, e.g. the price>"` | 続ける / キャンセル |
| An answer that needs explanation or choices | `$DW focus-chat`, then ask in the chat (AskUserQuestion) | |

Both commands take your own words: `--ok "<label>"` and `--no "<label>"` rename the two answers (use a verb for the outcome, never bare "OK"), and each `--button "<label>"` adds a feedback button. A feedback button does not answer: its press reaches you as a message (`[HUD] フィードバック「…」`) and the question stays open. The Prompt card covers the Status bar. Acknowledge feedback with a short `$DW note "<message>"` without `--code`. If the user is reading a Note, keep it and acknowledge in chat. Add no button for a question or for more detail: the user writes those in the mirror, the wait ends with 76, and the card stays open while you answer.

Playground (`[HUD] フィードバック「Playground」`): the user went to try things in their own editor, and what the walkthrough set up may change or go. For a page, use `$DW note "Playground を受け取りました。戻るまで待ちます"`. If they are reading a Note, keep that Note and acknowledge Playground in chat. Ask nothing. Send no key or click. Bring no app forward. Leave a paused Debug session paused. Write the resume point in the record's `README.md`, as for a paused walkthrough. End the turn with the card open. When they come back (`↩ Playground since HH:MM`, also on a late answer or their next message, in Japanese), compare branch, `git status`, services, Debug sessions, data and window ids with what the next step needs, rebuild what is missing, and `$DW say` what changed once the card closes. While it stays open, use the same rule as for feedback.

The exit status is the answer, of these commands and of every `dw` command that honours stop:

| Exit | Means | Do |
| --- | --- | --- |
| 0 | the first answer (続ける, 次へ, 完了しました) | go on; after a step of the user's own, check the result on screen |
| 1 | the second answer (キャンセル, できない・中断) | `$DW focus-chat` and ask in the chat what they need. 中断 of a `--read` card is a pause: ask nothing, no `focus-chat`; say it on the bar and wait for their message. When they ask to go on, open the `--read` card again |
| 75 | still unanswered, or the user started typing / sent a message mid-command | wait (`$DW ask --wait` / `$DW wait-user --wait` / `$DW gate`), read any message, then re-run the command (e.g. `dw front`, whose target may or may not be in front). If you end the turn on an unanswered prompt, a later click arrives as a message |
| 76 | a HUD message was queued while the question was open (may be unconfirmed if ack timed out) | if the message reached the session, read and answer it first; otherwise check `bridge/errors.txt` or ask in chat. The question stays on the HUD — run `$DW ask --wait` / `$DW wait-user --wait` afterwards |
| 77 | the card of an `--until-answered` wait is gone (another `dw go`, `dw end`, or a newer card took its place) | do not wait for it again; go on from what the HUD shows now |
| 130 | the user pressed stop | do nothing more; wait for their message |
| 3 | the HUD is closed | ask in the chat |

- A wait that may outlast a foreground call lists the record's `README.md` append first, before any `$DW` line (`printf '%s\n' '<note>' >> "<record>/README.md"`), then the wait as the last command of a background task (`$DW wait-user --read "…" --until-answered`), with nothing after it. It has no time limit; the task's exit status is the answer. Read it in a call that does nothing else, then act. After a 76, `$DW wait-user --wait --until-answered`. Once it runs, end the turn.
- When the next step is ready, append `--then note …`, `--then explain …` or `--then pause …` to that one background wait. 次へ runs the step. No shell chain. Read the step's result before acting again. An interruption or a replacement card cancels it.
- Example with pages. Each line is a separate call. Write `intro.md` from the request. While the user reads, attach the debugger, read the code, then write `save.md` for the next Pause. Run the last line in the background.

```sh
$DW go "Save a cart"
$DW explain intro.md
$DW wait-user --read "Read the introduction" --until-answered --then pause cart --at src/store.ts:42 --title "Save" --meaning save.md
```

Use `--first` only to wait without resuming, and `--no-page` for Notes alone. A Pause elsewhere or a Note that does not fit exits 4. Read the reported place, or shorten the meaning and show the same Pause again.
- Answer a question from the user in text first, in two to five sentences, before any command; a demonstration on the app comes after, when it adds something.
- A walkthrough runs in a session of its own; on Claude Code `$DW effort` sets how hard you think during it (`medium` by default).
- A press is acknowledged for you: the bar shows it on its way, then that it arrived, and its line completes at your first tool call. Make that first action a quick `$DW say` of what you understood, before any long preparation.

## Rules for acting

- **Input goes to a verified target.** Prefer addressed delivery (an element ref, a window id). Keys and coordinates go to whatever is focused, so use `$DW press <combo> --in <window>` and `$DW click-xy X,Y --in <window>`, which refuse when focus is elsewhere. `$DW press` also shows the keys on the key display, so the user sees that a shortcut did it and which one; a key sent another way is shown with `$DW keycast "<combo>"`. Before typing into a popup or dialog, confirm it is open. With an input method active, enter text by ref or clipboard. A click by ref does not move keyboard focus. Follow it with a ref action (`set-value`, `check`) or click physically. Chain a physical action to the command that proves its target is there with `&&`.
- **Click a pixel from the window.** Run `$DW shot <w-ID>` and read the target pixel from the PNG it prints. Keep its `.json` beside it. Use `$DW click-xy --shot <png> X,Y --in <w-ID> --expect "<AX name>"` with the pixel as read. The shot has no shadow. `dw` scales each axis to window points and adds the current origin. If the name differs, `dw` reports the element and stops. Omit `--expect` only when the element has no accessible name. Take another shot after any change to the view.
- **One visible action at a time.** A tight stretch does not batch them. Read the output before the next, text as well as the exit status. No `for` or `while` over GUI actions, no `;` between `dw` commands, and no `dw` output sent to `/dev/null`. A `&&` still only ties one physical action to the command that proves its target is there. Before **each** paste or typed key sequence, run `$DW ad snapshot --surface focused --window-id <w-ID>` and read which element has the keyboard. In a spreadsheet, check that the sheet has focus and the selected cell is the one you mean. The Name Box can show the right address while it still has the keyboard. If either check fails, send nothing.
- **Commands never block the session.** `$DW term open` once, then `$DW term run "<cmd>"` and `$DW term check [seconds]`: it answers RUNNING, OK or FAILED with the exit status. Servers and watchers stay RUNNING in their own terminal (`-n server`). Read the result before the next step. A foreground tool call returns within about 100 seconds; anything longer (watching a deploy, a wait for the user) runs as a background task and reports back when it ends. A wait lasts as long as the thing waited for.
- **Results are compared, not assumed.** A saved file is diffed against its source, a clipboard against the text it should hold, a form submission against the database or the next page, and each browser window against the account it should be signed in as.
- **Demonstrate with the GUI, verify with anything.** The steps being taught go through the apps. Reading files, a database or an HTTP status to confirm a result is fine; say that it is a check.
- **A web app's API call, DOM or component rendering is shown in the browser's DevTools** (Network; Elements; React DevTools), the panel open before the action. A Note says where to look, never a copy of the values.
- **Ask before anything that leaves the machine or cannot be undone**: external services, deploys, accounts, payments, messages to other people, and system-level fixes (restarting system processes, changing global settings). Say what you intend and wait. Describe what a button will do from what the screen says ("creating also starts a deploy"), not from memory.
- **Acting belongs to the main conversation.** A subagent's command that acts on another app is refused: a subagent holds no rules of the walkthrough, and stop does not reach it.
- **When input lands in the wrong place, stop and say so.** Report what was touched, restore it from the source of truth, then fix the cause before continuing.
- **A defect of desktop-walkthrough itself (the HUD, `dw`, this manual) is filed, not fixed.** Change no file of the plugin, and make no worktree of its repository: a fix is a pull request there. The repair lines above do not apply to the plugin. Asked for an Issue: a background subagent searches for one that already covers it. When the search finds one, that issue is used and shown, and no new one is filed; otherwise the subagent files one. The next step goes on without waiting. A kept Note (`$DW note … --keep`) shows the number, title and link. Found by you: one line in the record's `README.md`, said when the section ends.

## Pause or finish

Every walkthrough is recorded as it runs; what you add by hand is the record's `README.md`.

**Finish.** Write in the record's README what a repeat needs: the starting state, the chapters with what each one proves, the cleanup. Remove temporary files and sample data you created, list what you left on purpose (uncommitted changes, test records), `$DW clear` (`$DW end` keeps the terminals), and summarize what was demonstrated.

**Pause** (the user stops before the end: tired, out of time). The walkthrough is paused, not finished. Append `## Resume` and the resume point to the record's README (the last step done, the next page, what the environment looked like), put the user's environment back the way an ordinary working day expects it (branch, data, services) or list exactly what stays changed, remove credentials you fetched, then `$DW clear`.

## Handout

Offer a Handout at Finish when pages were shown, or when the user asks for something to share (配布物, 資料にして, 同僚に渡したい). `$DW handout` writes the running record, else the last one; `$DW handout <record> --out <path>` writes another. Run it in the background and read its last line. Send `handout.html`. A failure exits 1 with a `HANDOUT_*` code and writes nothing. A value that must not leave stands in a `hud-only` block.

## Debug

To show a line while the program runs, pause the IDE's own debugger there with `$DW debug`. Each Pause shows the IDE at the paused line, the browser at that moment, and a Note with the line's real values.

## What you learn

Write a fact about this Mac (a keymap, the screen, how the user arranges a walkthrough) into `references/this-mac.md`, and one about the user's projects into `~/.config/desktop-walkthrough/notes.md` (private, outside the repo).
