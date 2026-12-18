---
name: desktop-walkthrough
description: Only Work with Claude Code and Antigravity.
argument-hint: "[task, tutorial URL or app to demonstrate | clear]"
---

# Desktop Walkthrough

The user watches the screen, not the chat. Every action is visible, announced before it happens, and checked after. GUI primitives come from the `agent-desktop` skill; this skill adds the HUD, the safety checks and the rhythm.

`DW` is `scripts/dw` in this plugin's folder (`${CLAUDE_PLUGIN_ROOT}` on Claude Code, `~/.gemini/config/plugins/desktop-walkthrough` on Antigravity); `references/` is in the same folder. `$DW` with no arguments lists every command and flag. State lives in `~/.local/state/desktop-walkthrough/` and survives a reboot. On Antigravity, read `references/antigravity.md` before anything else.

Argument `clear`: run `$DW clear` to end the HUD and the agent-desktop session. With approval it closes idle walkthrough windows in Terminal. After `$DW end` or a HUD quit, tell the user they can close any remaining windows in Terminal. If closing a window needs a demonstration, ask with `$DW act "実演用のウィンドウを閉じます"` before retrying. Report the result and stop.

## The HUD

| Surface | It says | You drive it with |
| --- | --- | --- |
| Status bar | what you are doing right now, in one line | `$DW step`, `$DW say`; the bar shows what they said last, and a stretch of other work needs a `$DW say` of its own |
| Explainer panel | the reasoning: numbered pages of Markdown, code and diagrams | `$DW explain` |
| Caption | an orange frame with one sentence beside the target, no buttons | `$DW say --near X,Y,W,H` |
| Note popup | a few sentences beside the thing they explain | `$DW note` |
| Prompt card | a question or text to read, with actions and feedback buttons | `$DW ask`, `$DW wait-user` |
| Key display | the keys you send, large for a few seconds | `$DW press`; `$DW keycast` for a key sent another way |
| Mirror | the conversation, Answers area and Input box | nothing: the bridge fills it |

- **Whose turn.** During a demonstration the bar shows `Claude using Mac`, `Antigravity using Mac` or the compact mark, a blue border and 停止. You drive the Mac and the user watches. At every other time the Mac is the user's. Read, prepare, answer on the HUD and use background CLIs, APIs and MCP tools. Leave the pointer, keyboard focus, frontmost app and Space alone.
- **Spaces.** Every surface but the bar and the screen border stays on the Space where it opened: chain `$DW front <window> &&` with `$DW explain` / `$DW note` so they land on the app's Space.
- **Reading marks.** The user marks blocks and notes as read. Read `$DW explain --progress` (and `wait-user`'s `📖 page N: x/y` line) before asking what was read; never require marks to proceed.
- **The user's controls.** Stop, the mirror, closing and hiding belong to the user. A user-closed HUD stays closed (say in chat); a hidden HUD stays hidden and keeps running, and `dw` notes when output is out of sight: leave it hidden and mention urgent prompts in chat.

## Start

1. Before showing the HUD, ask in chat (`AskUserQuestion`) how the walkthrough explains, the options in this order: **「Prompt card で補足しながら実演」** (no pages: the section's flow on the bar, each action's reason in a Caption beside its target, a few sentences on a Prompt card), **with pages** (for what cannot be understood without reading: hard code, a design, mathematics), **bar only** (bar narration only, e.g., install/setup; skip pages, notes, and `$DW stage` unless asked later). Recommend the first unless the subject needs reading or is a setup. Skip on resume or if already specified. Plan after `$DW go`.
2. Run `$DW go "<name>"` alone in the first shell call. Use the requested record name or subject. It starts or resumes the record and checks the environment in the background. No folder listing, doctor, code lookup or demo prep first. Follow `rules:` for delivery or `$DW rules`. Wait for the rules before acting. Never send input to the chat window.
3. With pages on a new record, run `$DW explain - <<'MD'` **second** with the introduction inline and `MD` alone on the last line. Keep the requested count and order. The introduction **is the first requested page**. Cover its topic from the request alone, one line per chapter plus how to steer. No file write, code lookup, `windows`, `stage`, `front`, `step` or `say` first. On resume use `resume:` or, if absent, the record's README. Without pages start with the section's flow on the bar.
4. If asked to wait after each page, **open the reading card on render**, before research. Run `$DW wait-user --read "Read this page" --until-answered` in the background. Attach `--then` only for a ready step.
5. In the same turn as the card, before any search, start one read-only background subagent per known later page, up to two ahead. No `dw`, GUI or writes. Give each the topic. For code, each locates one function with one lookup and reads at most 80 lines once. Return brief Markdown, file, exact line ranges and gaps. Stop there. Only you verify and publish.
6. If a page is due on 次へ (exit 0 without `--then`), **do not wait for drafts or end the turn**. Check the source yourself now. For a pending code draft use the same one lookup and one read. Show a short page of verified facts with `$DW explain -`, flag gaps and open the next requested card. Ignore late duplicates.
7. Leave GUI setup for a demonstration. Long installs and seeds need `$DW act`, `$DW term run` and `$DW act --end` too (Long commands). Fix `go` warnings before the affected step. Use `$DW doctor` for details. Check the tool's docs and issues before a workaround.
8. After the introduction, discover, never assume: `$DW windows` for window ids (they change on every relaunch), the app's own keymap or menu bar for shortcuts, the tutorial's real text for what to type. Read the screen before asking the user for a fact it already shows (a verified domain, an account name), and move through an app's own navigation instead of guessed URLs.
9. Keep watched windows on one desktop (open new ones there). Show code beside UI with `$DW layout <editor> <app>`. When the user chose pages and the walkthrough teaches why (codebase, design, framework), `$DW stage <app window>` puts the app left and the Explainer right. Default Layout keeps the Status bar in place. Otherwise it goes below the app. When they chose no pages, do not `$DW stage`. Respect any later user rearrangement.

## Each step

1. **Announce the section.** Begin each section with `$DW step "<section>" --flow "ダウンロード → 並べ替え → アップロード → 取り込み → 確かめる"`, using the whole flow of that section in Japanese. Keep it on the bar while you explain the steps beside their targets. A card temporarily covers it. For a stretch of investigation or other work, say what you are doing with `$DW say` in one line. After two minutes the bar returns to the flow. Tool calls leave the line alone. In zsh, `set -- $var` does not split words. Quote every expansion you pass to `$DW say`. A tool that only reads, or any tool while a question is open, leaves the bar as it is. Say when you investigate or repair the app.
2. **Get approval.** Prepare everything first. After a reply, announce with `$DW say`. Run `$DW act "<what you will show>"` on its own. The user presses 実演を始める on the Prompt card for this demonstration only. 今はしない ends the request. Never treat a late reply as permission.
3. **Demonstrate.** On success, bring the target forward (`$DW front <window>`). Before each action put the explanation beside the element with `$DW say --near X,Y,W,H "<what and why>"` (the cell or button's bounds in screen points from top left). Wait for success before clicking. This Caption stays through the action. Repeat at the next target with fresh bounds. Keep the Status bar to one line of state. Use Japanese for the Caption, Notes, bar and tool-call descriptions. Keep the sentence within 70 characters. Plain `$DW say` clears the Caption. Leave research, writing and reading for later. Run `$DW act --end` immediately after the last action. A wait, Stop, a message or turn end also gives the Mac back.
4. **Check** the result against what was expected, then say what happened and what it means (the request sent, the code that ran, the rule being taught): a Note beside the result, or one line on the bar; the rest on a page when the user chose pages.

## Explain

Use the first that fits.

1. **An action's what and why**: a Caption (Each step, 3). For more detail beside the result use `$DW note "<one to three sentences>" --anchor X,Y,W,H --title "<step>"`.
2. **A few sentences before moving on** (what the section showed, what comes next). Run `$DW wait-user --read "<the sentences>"`. The Prompt card wraps, cuts after four lines and waits for 次へ.
3. **Hard code, design or mathematics** that needs reading. Use a page only if the user chose pages.

Link each implementation and file range the reader needs in a Note. Use full commit SHAs, e.g. `` [`check()`](https://github.com/acme/shop/blob/<sha>/src/Rule.php#L10-L21) `` and `[Rule.php:57–60](…#L57-L60)`. Hover for a Code preview. Only the reader presses an editor icon. For dependencies pass `--local "<same URL>" "<file>"` per file to `$DW note` or `$DW explain`. Relative paths start in the current directory. Fix reported misses. Use `--code` to mark lines in a demonstration.

**Pages.** Write Markdown anywhere and run `$DW explain <file.md>`. The record and panel keep numbered pages with tables, highlighted code, ` ```mermaid ` diagrams, optional `<details>` and links to the browser or IDE.

- Explain one idea at the user’s level. Give its purpose, design and what breaks without it. Show the page before the action. Say which page with `$DW say`. Announce the section once with `--flow` before its pages. Repeating `$DW step` starts a new run. Correct with `$DW explain <file.md> --page N`.
- A diagram for a sequence, a relation or a before/after: under it, the real screen and commit-permalink links, same numbers and colours. Fix what `$DW explain` reports, then `--replace`.
- After a code block or a code link, a ` ```values ` block: values from a run, else tests or seeds, else domain-shaped; never `foo`/`bar`/`123`.
- Words that only make sense on the HUD (「右の画面で」) go between `<!-- hud-only -->` and `<!-- /hud-only -->`, each marker on its own line at column 0.
- The panel takes no keyboard focus. A new page and `$DW explain --show` put it in front, `--back` puts it behind the app's window, `--hide` closes it.

**A selection and a Note.** When the user reads in the app, such as code in an editor, follow these steps.

1. With pages, show the full explanation behind the app with `$DW explain <file.md> --back`. Include any supplied page. Without pages, skip this.
2. During a demonstration, bring the app forward with `$DW front <window>`.
3. In JetBrains IDEs, `$DW note <file.md> --code <file>:<from>-<to> --in <window> --title "<what the lines do>"` opens the file, selects the lines, moves focus out of the editor and anchors the Note. Let `dw` show the lines it marked. Elsewhere, select the target and run `$DW note <file.md> --anchor X,Y,W,H --title "<what is selected>"` with its bounds in points from the top left.
4. The bar only says where to look.

Use one selection and Note per idea. Move both as you go. A new Note or page replaces the current Note.

**Code explained in the order it runs** (a Call Stack, a request through the layers) is a run of steps: add `--step "<name>"` to each note. The note then shows the steps so far above its text, the current one highlighted, and the user presses an earlier step to read it again. `--planned <file>` on the first step (every step's name, one a line) gives the count its total. `$DW step` starts a new run. Never type a count (`3/5`) into a title or the bar: wait with `$DW wait-user --read --step`, which names the step and its count.

**Answer on the HUD.** In Claude Code the Mirror's Answers area shows your text. Answer a question in text first, in two to five sentences, before any command. Start with what you understood. If you must check something, say what, then check it. Give the verified result in text before waiting again. Include what you did or declined and why, and link each Issue or PR by number and exact title in Markdown, e.g. `[Issue #127 Status bar](https://example.org/issues/127)`. A line on the bar alone is too short. In Antigravity show the answer in a Note with `$DW note <answer.md> --keep`.

For code questions, save the pasted lines. Announce the file, get `$DW act` approval, run `$DW note <answer.md> --keep --code <file> --match <pasted file> --in <window>`, then `$DW act --end`. When the walkthrough moves on to the next step, `$DW note --clear` removes every note: say so on the bar.

Never coin analogies or rewordings on the bar, pages, or notes (e.g. calling a shared callee 「合流」). Use exact names from code and official docs, and state inputs, outputs, and behavior.

## Wait and ask

Reading takes longer than acting, and the user answers where they are looking: on the HUD.

| You need | Command | Answers |
| --- | --- | --- |
| The user to read | `$DW wait-user --read "<what to read: four lines at most>"` | 次へ, 質問, 読んでいます and Playground |
| The user to do a step themselves (log in, authorize, type a password, change DNS) | `$DW wait-user "<what to do, one line>"` (explain on the HUD first) | 完了しました / できない・中断 |
| A yes or no | `$DW ask "<one-line question with the key facts, e.g. the price>"` | 続ける / キャンセル |
| The user explicitly asks to bring up chat | `$DW act "チャットを手前に出します"`, `$DW focus-chat`, `$DW act --end`, then AskUserQuestion | |

Use the HUD for choices or explanations. `--ok "<label>"` and `--no "<label>"` rename answers (no `--no` with `--read`) (use a verb for the outcome, never bare "OK"), and each `--button "<label>"` adds a feedback button. A feedback button does not answer: its press reaches you as a message (`[HUD] フィードバック「…」`) and the question stays open. The Prompt card covers the Status bar. Acknowledge feedback with a short `$DW note "<message>"` without `--code`. If the user is reading a Note, keep it and acknowledge in chat. 質問 focuses the Mirror's Input box and keeps waiting. A message from the HUD, including a question or feedback, ends the wait with 76. The card stays open while you answer.

Playground (`[HUD] フィードバック「Playground」`): the user went to try things in their own editor, and what the walkthrough set up may change or go. For a page, use `$DW note "Playground を受け取りました。戻るまで待ちます"`. If they are reading a Note, keep that Note and acknowledge Playground in chat. Ask nothing. Send no key or click. Bring no app forward. Leave a paused Debug session paused. Write the resume point in the record's `README.md`, as for a paused walkthrough. End the turn with the card open. When they come back (`↩ Playground since HH:MM`, also on a late answer or their next message, in Japanese), compare branch, `git status`, services, Debug sessions, data and window ids with what the next step needs, rebuild what is missing, and `$DW say` what changed once the card closes. While it stays open, use the same rule as for feedback.

The exit status is the answer, of these commands and of every `dw` command that honours stop:

| Exit | Means | Do |
| --- | --- | --- |
| 0 | the first answer (続ける, 次へ, 完了しました) | go on; after a step of the user's own, check the result on screen |
| 1 | the second answer (キャンセル, できない・中断) | Ask on the HUD what they need |
| 75 | still unanswered, or typing interrupted a step or demonstration | for a question use `$DW ask --wait` or `$DW wait-user --wait`. Read any new message. A new demonstration needs its own `$DW act` |
| 76 | the HUD queued a message | Check `bridge/errors.txt` if it did not arrive. Answer first. Keep the reading card open. Defer any demonstration, even code selection. Resume with `$DW wait-user --wait` or `$DW ask --wait`. An interrupted demonstration request closes and needs fresh `$DW act` approval |
| 77 | the card of an `--until-answered` wait is gone (another `dw go`, `dw end`, or a newer card took its place) | do not wait for it again; go on from what the HUD shows now |
| 130 | the user pressed stop | do nothing more; wait for their message |
| 3 | the HUD is closed | ask in the chat |

- Before a long wait, append to the record's `README.md` before any `$DW` line (`printf '%s\n' '<note>' >> "<record>/README.md"`), then run `$DW wait-user --read "…" --until-answered` last in a background task. It has no time limit; the task's exit status is the answer. Read it in a call that does nothing else, then act. After 76, resume an open card with `$DW wait-user --wait --until-answered`. Once it runs, end the turn.
- Only for a ready step, append `--then note …` (no `--code`), `--then explain …` or `--then pause …`. 次へ starts it without taking the Mac. A new card, Stop, typing or a message interrupts it. Check the result. For a Pause, 3 means still running after 60 s. On 4, check the reported line or shorten the Note.
- Run a walkthrough in its own session. In Claude Code `$DW effort` sets how hard you think during it (`medium` by default).
- The Status bar shows when a Prompt card press leaves the HUD and when it arrives. Your first tool call completes its line. If the Prompt card stays open, follow the feedback rule above. Once it closes, acknowledge the press with a quick `$DW say` before any long preparation.

## Rules for acting

- **Keep every GUI action inside a demonstration**, including setup, layout and cleanup. Never bypass `dw` with an IDE launcher, `open` (even `-g`), `osascript … activate` or direct `agent-desktop`. Use `$DW code <file>:<line> --in <w-ID>` to open at a line without selecting text, `$DW ad launch <app>` to start an app, `$DW front` to activate it, and `$DW ad <command>` for agent-desktop. Open URLs in the browser's address bar. For input use menus, shortcuts and the app's own dialogs.
- **Input goes to a verified target.** Prefer addressed delivery (an element ref, a window id). Keys and coordinates go to whatever is focused, so use `$DW press <combo> --in <window>` and `$DW click-xy X,Y --in <window>`, which refuse when focus is elsewhere. `$DW press` also shows the keys on the key display, so the user sees that a shortcut did it and which one; a key sent another way is shown with `$DW keycast "<combo>"`. Before typing into a popup or dialog, confirm it is open. With an input method active, enter text by ref or clipboard. A click by ref does not move keyboard focus. Follow it with a ref action (`set-value`, `check`) or click physically. Chain a physical action to the command that proves its target is there with `&&`.
- **Click a pixel from the window.** Run `$DW shot <w-ID>` and read the target pixel from the PNG it prints. Keep its `.json` beside it. Use `$DW click-xy --shot <png> X,Y --in <w-ID> --expect "<AX name>"` with the pixel as read. The shot has no shadow. `dw` scales each axis to window points and adds the current origin. If the name differs, `dw` reports the element and stops. Omit `--expect` only when the element has no accessible name. Take another shot after any change to the view.
- **One visible action at a time.** Read each result and exit status. No GUI loops, `;` chains or `dw` output to `/dev/null`. Use `&&` only for a target check and one action. Immediately before each paste or key sequence, read `$DW ad snapshot --surface focused --window-id <w-ID>` again, even after another snapshot. For each cell use `set-value` on the Name Box, Return, `clipboard-set`, then a focused snapshot. Paste only if the sheet has the keyboard and the right cell is selected. The Name Box can show that address and still have focus.
- **Long commands.** During a demonstration, `$DW term open` once, then `$DW term run "<cmd>"`. End the demonstration. Use `$DW term check [seconds]` while waiting. It answers RUNNING, OK or FAILED with the exit status. Servers and watchers stay RUNNING in their own terminal (`-n server`). Read the result before the next step. Run waits over 100 seconds as background tasks.
- **Results are compared, not assumed.** A saved file is diffed against its source, a clipboard against the text it should hold, a form submission against the database or the next page, and each browser window against the account it should be signed in as.
- **Demonstrate with the GUI, verify with anything.** The steps being taught go through the apps. Reading files, a database or an HTTP status to confirm a result is fine; say that it is a check.
- **A web app's API call, DOM or component rendering is shown in the browser's DevTools** (Network; Elements; React DevTools), the panel open before the action. A Note says where to look, never a copy of the values.
- **Ask before anything that leaves the machine or cannot be undone**: external services, deploys, accounts, payments, messages to other people, and system-level fixes (restarting system processes, changing global settings). Say what you intend and wait. Describe what a button will do from what the screen says ("creating also starts a deploy"), not from memory.
- **Acting belongs to the main conversation.** A subagent's command that acts on another app is refused: a subagent holds no rules of the walkthrough, and stop does not reach it.
- **When input lands in the wrong place, stop and say so.** Report what was touched, restore it from the source of truth, then fix the cause before continuing.
- **A defect of desktop-walkthrough itself (the HUD, `dw`, this manual) is filed, not fixed.** Change no file of the plugin, and make no worktree of its repository: a fix is a pull request there. The repair lines above do not apply to the plugin. Asked for an Issue: a background subagent searches for one that already covers it. When the search finds one, that issue is used and shown, and no new one is filed; otherwise the subagent files one. The next step goes on without waiting. A kept Note (`$DW note … --keep`) shows the number, title and link. Found by you: one line in the record's `README.md`, said when the section ends.

## Pause or finish

`dw` records each walkthrough. You write the record’s `README.md`.

**Finish.** Write in the record's README what a repeat needs: the starting state, the chapters with what each one proves, the cleanup. Remove temporary files and sample data you created, list what you left on purpose (uncommitted changes, test records), `$DW clear` (`$DW end` keeps the terminals), and summarize what was demonstrated.

**Pause.** If the user stops early, append `## Resume` to the record’s README with the last step, next page and state of the environment. Restore their working environment (branch, data, services) or list what stays changed. Remove credentials you fetched, then run `$DW clear`.

## Handout

Offer a Handout at Finish when pages were shown, or when the user asks for something to share (配布物, 資料にして, 同僚に渡したい). `$DW handout` writes the running record, else the last one; `$DW handout <record> --out <path>` writes another. Run it in the background and read its last line. Send `handout.html`. A failure exits 1 with a `HANDOUT_*` code and writes nothing. A value that must not leave stands in a `hud-only` block.

## Debug

To show a line while the program runs, pause the IDE's own debugger there with `$DW debug`. Each Pause shows the IDE at the paused line, the browser at that moment, and a Note with the line's real values.

## What you learn

Write a fact about this Mac (a keymap, the screen, how the user arranges a walkthrough) into `references/this-mac.md`, and one about the user's projects into `~/.config/desktop-walkthrough/notes.md` (private, outside the repo).
