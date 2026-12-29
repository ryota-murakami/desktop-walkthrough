---
name: desktop-walkthrough
description: Only Work with Claude Code.
argument-hint: "[task, tutorial URL or app to demonstrate | clear]"
---

# Desktop Walkthrough

The user watches the screen, not the chat. Every action is visible, announced before it happens, and checked after. GUI primitives come from the `agent-desktop` skill; this skill adds the HUD, the safety checks and the rhythm.

`DW` is `${CLAUDE_PLUGIN_ROOT}/scripts/dw`, and `references/` is `${CLAUDE_PLUGIN_ROOT}/references/`. Run `$DW` without arguments to list every command and flag. State lives in `~/.local/state/desktop-walkthrough/` and survives a reboot.

Argument `clear`: run `$DW clear` to end the HUD and the agent-desktop session. Only during a running walkthrough, run `$DW act "実演用のウィンドウを閉じます" --as-is "閉じるだけ"` before retrying a close that needs a demonstration. After `$DW end` or a HUD quit, tell the user they can close the remaining windows in Terminal. Wait for a new walkthrough request before starting again. Report the result and stop.

## The HUD

| Surface | It says | You drive it with |
| --- | --- | --- |
| Status bar | what you are doing right now, in one line | `$DW step`, `$DW say`; the bar shows what they said last, and a stretch of other work needs a `$DW say` of its own |
| Explainer | the reasoning: numbered pages of Markdown, code and diagrams | `$DW explain` |
| Annotation | a few words beside a thing, with the HUD's own arrow on it; no demonstration, no buttons | `$DW annotate` |
| Caption | an orange frame with one sentence beside the target, no buttons | `$DW say --near X,Y,W,H` |
| Note | a few sentences beside the thing they explain | `$DW note` |
| Prompt card | a question or text to read, with actions and feedback buttons | `$DW ask`, `$DW wait-user` |
| Key display | the keys you send, large for a few seconds | `$DW press`; `$DW keycast` for a key sent another way |
| Mirror | the conversation, Answers area and Input box | nothing: the bridge fills it |

- **Whose turn.** During a demonstration the bar shows `Claude using Mac` or the Compact acting mark, a blue border and 停止. You drive the Mac and the user watches. At every other time the Mac is the user's. Read, prepare, answer on the HUD and use background CLIs, APIs and MCP tools. Leave the pointer, keyboard focus, frontmost app and Space alone.
- **Spaces.** Every surface but the bar and the screen border stays on the Space where it opened: chain `$DW front <window> &&` with `$DW explain` / `$DW note` so they land on the app's Space.
- **Reading marks.** The user marks blocks and notes as read. Read `$DW explain --progress` (and `wait-user`'s `📖 page N: x/y` line) before asking what was read; never require marks to proceed.
- **The user's controls.** Stop, the mirror, closing and hiding belong to the user. A user-closed HUD stays closed (say in chat); a hidden HUD stays hidden and keeps running, and `dw` notes when output is out of sight: leave it hidden and mention an urgent Prompt card in chat. `$DW act` does not start then: say in chat what you want to show.

## Start

1. Run `$DW go "<name>"` alone in the first shell call, before any question: until it runs the user sees nothing. Add `--ask` when the question of step 2 comes next, so that the bar sends the user to the chat. Use the requested record name or subject. It starts or resumes the record and checks the environment in the background. No folder listing, doctor, code lookup or demo prep first. Follow `rules:` for delivery or `$DW rules`. Wait for the rules before acting. Never send input to the chat window.
2. Then ask in chat (`AskUserQuestion`) how the walkthrough explains, the options with these names in this order: **「Prompt card で補足しながら実演」** (no pages: the section's flow on the bar, each action's reason in a Caption beside its target, a few sentences on a Prompt card), **「画面に書きながら案内」** (Annotations: a few words at a time, written beside each thing; no pages), **「ページあり」** (with pages, for what cannot be understood without reading: hard code, a design, mathematics), **「バーのみ」** (bar narration only, e.g., install/setup; skip pages, notes, Captions and `$DW stage` unless asked later). Recommend the first unless the subject needs reading or is a setup. When the user asks to be shown around (`案内して`, `どこに何がある`), recommend 「画面に書きながら案内」 without moving it. Only when the request is about a pull request, put **Diff Walkthrough** (the app and the pull request's Diff side by side) before them, recommend it and leave out 「バーのみ」: the question takes four options. Skip the question if the request or the resumed record already says it. Until the answer explain and act nothing: no `$DW explain`, `note`, `step`, `say` or `act`. Plan after it.
3. With pages on a new record, run `$DW explain - <<'MD'` **next** with the introduction inline and `MD` alone on the last line. Keep the requested count and order. The introduction **is the first requested page**. Cover its topic from the request alone, one line per chapter plus how to steer. No file write, code lookup, `windows`, `stage`, `front`, `step` or `say` first. On resume use `resume:` or, if absent, the record's README. Without pages start with the section's flow on the bar.
4. If asked to wait after each page, **write the next page before you open the reading card**. No card on render. In the same turn check the next page's facts yourself with one lookup and one read of at most 80 lines. Then run the card in the background with that page inline: `$DW wait-user --read "Read this page" --until-answered --then explain - <<'MD'`, the page, `MD` alone on the last line. 次へ then shows it at once, with no turn of yours. After the last requested page run the card without `--then`, on render.
5. While the card waits, check the page after it the same way (lookup and read, nothing shown), then end the turn: 次へ wakes you. When the task ends with 0, read that its page rendered, then run the next card at once with that page inline.
6. If 次へ comes on a card without `--then` while a page is due, **do not end the turn**. Check the source now with the same one lookup and one read. Show a short page of verified facts with `$DW explain -`, flag gaps and run the next card.
7. Leave GUI setup for a demonstration. Long installs and seeds need `$DW act`, `$DW term run` and `$DW act --end` too (Long commands). Fix `go` warnings before the affected step. Use `$DW doctor` for details. Check the tool's docs and issues before a workaround.
8. After the introduction, get fresh window ids with `$DW windows`, shortcuts from the keymap or menu bar and text to type from the tutorial. Check the screen before asking. Use app navigation, never guessed URLs.
9. Open watched windows on one desktop. `$DW act` places them when a demonstration starts (Each step, 2): `--left <app> --right <editor>` for UI beside its code, `--left <app> --right explainer` when pages explain a codebase, design or framework. Without pages leave the Explainer out. Inside a demonstration `$DW layout` and `$DW stage` arrange them anew. Between demonstrations the windows stay where the user puts them.

## Each step

1. **Announce the section.** Begin each section with `$DW step "<section>" --flow "ダウンロード → 並べ替え → アップロード → 取り込み → 確かめる"`, using the whole flow of that section in Japanese. Keep it on the bar while you explain the steps beside their targets. A card temporarily covers it. For a stretch of investigation or other work, say what you are doing with `$DW say` in one line. After two minutes the bar returns to the flow. Tool calls leave the line alone. In zsh, `set -- $var` does not split words. Quote every expansion you pass to `$DW say`. A tool that only reads, or any tool while a question is open, leaves the bar as it is. Say when you investigate or repair the app.
2. **Start the demonstration.** Prepare everything first. Run `$DW act "<what you will show>"` on its own, with the screen the first action needs: `--left <window you act in first> --right <w-ID>` or `--right explainer` (two halves), `--full <w-ID>` (one window), or `--as-is "<reason>"` when there is nothing to arrange (the demonstration opens the app or only closes a window). It starts at once. Ask nobody for it first, on a card or in chat; only an action that cannot be undone or leaves the Mac (Rules for acting) gets its own `$DW ask`. The text goes on the Status bar, so no `$DW say` right before it. An open Prompt card goes away: wait for 次へ before you run it. While you prepared, the user watched a video or read mail, so nothing is where you saw it: `dw` shows the border, brings those windows to the front, places them and checks that nothing covers them. Before that no command acts. It waits only while the user writes in the HUD.
3. **Demonstrate.** On success the windows are in front and the left one has the keyboard: read the target's bounds now and go straight to the first action. `$DW front <window>` before you act in the other window. The line `demonstration started` names each window with its title: if one shows another page or file than the one you prepared, bring yours back first. Status 1 names what did not come (a closed window, one that keeps its size): correct it and run it again. Before each action put the explanation beside the element with `$DW say --near X,Y,W,H "<what and why>"` (the cell or button's bounds in screen points from top left). Wait for success before clicking. This Caption stays through the action. Repeat at the next target with fresh bounds. Keep the Status bar to one line of state. Use Japanese for the Caption, Notes, bar and tool-call descriptions. Keep the sentence within 70 characters. Plain `$DW say` clears the Caption. With bar only, `$DW say` each step instead. Leave research, writing and reading for later. Run `$DW act --end` immediately after the last action. A wait, Stop, a message or turn end also gives the Mac back.
4. **Check** the result against what was expected, then say what happened and what it means (the request sent, the code that ran, the rule being taught): a Note beside the result, or one line on the bar; the rest on a page when the user chose pages.

## Explain

Use the first that fits.

1. **An action's what and why**: a Caption (Each step, 3). For more detail beside the result use `$DW note "<one to three sentences>" --anchor X,Y,W,H --title "<step>"`.
2. **A few sentences before moving on** (what the section showed, what comes next). Run `$DW wait-user --read "<the sentences>" --no-anchor`, or with `--anchor` when they are about something on the screen (Wait and ask). The Prompt card wraps, cuts after four lines and waits for 次へ.
3. **Hard code, design or mathematics** that needs reading. Use a page only if the user chose pages.

In a Note and on a page, write each class, method and function the text names as a code link to its declaration, and each file it names as a code link to that file, at every mention. Use full commit SHAs. A declaration starts at its `class` or `function` line: link that line, or the lines to the end of its body, e.g. `` [`check()`](https://github.com/acme/shop/blob/<sha>/src/Rule.php#L10-L21) ``. A file range reads `[Rule.php:57–60](…#L57-L60)`. Take each line from the file at that commit. Hover for a Code preview. A click opens the file in a running editor only if the file is on this Mac, and opens GitHub if not. Only the reader clicks a code link or presses an Editor button. For dependencies pass `--local "<same URL>" "<file>"` per file to `$DW note` or `$DW explain`. Relative paths start in the current directory. Read what both commands print last: a link with no preview, lines past the end of a file, and names left as plain inline code, each as the link to write (`declared in 3 places`: link the one you mean). Fix them and show the text again before you go on: a page with `--page N`, a step's Note with `--replace <n>`, a kept Note after `$DW note --clear <id>`. Use `--code` to mark lines in a demonstration.

**Pages.** Write Markdown anywhere and run `$DW explain <file.md>`. The record and panel keep numbered pages with tables, highlighted code, ` ```mermaid ` diagrams, optional `<details>` and links to the browser or IDE.

- Explain one idea at the user’s level. Give its purpose, design and what breaks without it. Show the page before the action. Say which page with `$DW say`. Announce the section once with `--flow` before its pages. Repeating `$DW step` starts a new run. Correct with `$DW explain <file.md> --page N`.
- A diagram for a sequence, a relation or a before/after: under it, the real screen and commit-permalink links, same numbers and colours. Fix what `$DW explain` reports, then show it again with `--page N`.
- Right after a code block (nothing between), or with an `@` line for a code link, a ` ```values ` block: values from a run, else tests or seeds, else domain-shaped; never `foo`/`bar`/`123`.
- Words that only make sense on the HUD (「右の画面で」) go between `<!-- hud-only -->` and `<!-- /hud-only -->`, each marker on its own line at column 0.
- The panel takes no keyboard focus. A new page and `$DW explain --show` put it in front, `--back` puts it behind the app's window, `--hide` closes it.

**Annotations.** With 「画面に書きながら案内」 explain each section in **one** `$DW annotate` call with 3 to 8 places, in the order the eye goes through them: between two calls the user waits for you. In the other ways use it at one or two places in place of a Note that would hold four words.

```sh
$DW annotate --in w-12 - <<'MD'
@"retry.ts"
開いているファイルはタブに並ぶ
@"Split Editor Right"
押すと右に同じファイルが開く
再起動後の幅は未確認
MD
```

- Say what the thing is or does, first the thing, then what follows from it. Never say where it is: the pointer shows that. One fact a line, 24 full-width characters a line, 3 lines at most, plain text, names as they stand on the screen, no greeting, no `次に`. What you did not check comes last (`未確認`).
- Get all targets first, in one read: names from `$DW ad snapshot --window-id <w-ID>`, else pixels of `$DW shot <w-ID>` as `@x1190,505` with `--shot <png>`. Prefer `@"name"`: it is found again when the window moved.
- Outside a demonstration it shows only what is in view. For places behind a scroll or a click run `$DW act` first and the one call inside it.
- An Annotation asks nothing: it has no buttons. Before a step with an effect write what will change and what stays, then ask on a Prompt card. A place the user must act on themselves comes last. The action that comes next keeps its Caption.
- After the last place run `$DW wait-user --read "<what the section showed>" --no-anchor`.

**A selection and a Note.** When the user reads in the app, such as code in an editor, follow these steps.

1. With pages, show the full explanation behind the app with `$DW explain <file.md> --back`. Include any supplied page. Without pages, skip this.
2. Start the demonstration with the app in front: `$DW act "<what is selected>" --full <window>`.
3. In JetBrains IDEs, `$DW note <file.md> --code <file>:<from>-<to> --in <window> --title "<what the lines do>"` opens the file, selects the lines, moves focus out of the editor and anchors the Note. Let `dw` show the lines it marked. Elsewhere, select the target and run `$DW note <file.md> --anchor X,Y,W,H --title "<what is selected>"` with its bounds in points from the top left.
4. The bar only says where to look.

Use one selection and Note per idea. Move both as you go. A new Note or page replaces the current Note.

**Code explained in the order it runs** (a Call Stack, a request through the layers) is a run of steps: add `--step "<name>"` to each note. Its Stepper lists the steps so far; the user presses one to read it again. `--planned <file>` on the first step (every step's name, one a line) gives the count its total. `$DW step` starts a new run. Never type a count (`3/5`) into a title or the bar: wait with `$DW wait-user --read --step`, which names the step and its count.

**A row that begins with `[HUD] For your record`** needs no reply: the user asked a Side question with `右⇧右⌘`, and a copy of this conversation answered it on the screen. Keep to what it said, or correct it when it is wrong.

**Answer on the HUD.** In Claude Code the Mirror's Answers area shows your text. A question's turn starts with text, never with a tool call: one sentence at once that says what you understood and, if you must check something, what. Then check it, and give the verified result in two to five sentences before waiting again. Include what you did or declined and why, and link each Issue or PR by number and exact title in Markdown, e.g. `[Issue #127 Status bar](https://example.org/issues/127)`. A line on the bar alone is too short.

For code questions, save the pasted lines. Run `$DW act "<file>" --full <window>`, `$DW note <answer.md> --keep --code <file> --match <pasted file> --in <window>`, then `$DW act --end`. When the walkthrough moves on to the next step, `$DW note --clear` removes every note: say so on the bar.

Never coin analogies or rewordings on the bar, pages, or notes (e.g. calling a shared callee 「合流」). Use exact names from code and official docs, and state inputs, outputs, and behavior.

## Diff Walkthrough

For a user who wants to know which screen, button and callback uses each file of a pull request. It counts as with pages: the introduction says what the pull request builds. The Explainer then gets one Diff page per action, with a count of the files shown so far. Nobody approves a file, so go through them briskly.

1. While the user reads the introduction, read the Diff and its code and write `steps.json` into the record's `tools/`: the actions in the order of normal use, `{"steps": [{"title": "「＋ 商品を追加」を押す", "spec": "<the rule behind it, one or two sentences>", "files": [{"path": "src/NewItemModal.tsx", "role": "<what it does here, one line>", "at": "<text of the line to show first>"}]}]}`. Put a file no screen shows (a type, a constant, a wording) with the action that uses it. A file may be in several actions. Split an action of more than 15 files: the user watches each for 2 seconds.
2. Run `$DW diff open <pull request URL> --map <steps.json>` and leave out tests, mocks, lock files and generated files unless the user wants them: `--exclude '**/*.spec.*' --exclude '**/*.test.*' --exclude '**/__tests__/**' --exclude '**/__mocks__/**' --exclude '**/mocks/**' --exclude '**/*.snap' --exclude '**/*.lock' --exclude '**/*-lock.*' --exclude '**/dist/**'`. It names every file that fits nowhere: correct `steps.json` and run it again.
3. Go through every action once in a headless browser, before the demonstration. When a screen cannot be opened, show its Diff page without the action and say why.
4. Start each chapter with `$DW act "<what the chapter shows>" --left <app window> --right explainer:25`: the Explainer takes a quarter of the screen. For each action: scroll the target into view, `$DW say --near X,Y,W,H "<what the press calls>"`, act, then `$DW diff show <n>`. It returns when the last file is out; `--pace <seconds>` changes the 2 seconds a file gets.
5. Stop only at the end of a chapter: `$DW act --end`, then `$DW wait-user --read "<what the chapter showed, and the count>"`. `$DW diff progress` lists the files still to come. After a resume, go on with the first action it lists.

## Wait and ask

Reading takes longer than acting, and the user answers where they are looking: on the HUD.

A card about something on the screen (code in the editor, a button, a cell) names its place with `--anchor X,Y,W,H`: the HUD keeps it lit and the rest dark. Beside a Note with an anchor leave it out. For the page you showed last leave it out too: the HUD brings the Explainer in front and lights it. After a demonstration or `--back`, run `$DW explain --show` before a card about the page. A card or a Note about nothing on the screen (what comes next, a receipt) gets `--no-anchor`. `nothing is dark` in the output means that one of these is missing.

| You need | Command | Answers |
| --- | --- | --- |
| The user to read | `$DW wait-user --read "<what to read: four lines at most>"` | 次へ, 読んでいます |
| The user to do a step themselves (log in, authorize, type a password, change DNS) | `$DW wait-user "<what to do, one line>"` (explain on the HUD first) | 完了しました / できない・中断 |
| A yes or no | `$DW ask "<one-line question with the key facts, e.g. the price>"` | 続ける / キャンセル |
| The user explicitly asks to bring up chat | `$DW act "チャットを手前に出します" --as-is "チャットだけを出す"`, `$DW focus-chat`, `$DW act --end`, then AskUserQuestion | |

Use the HUD for choices or explanations. `--ok "<label>"` and `--no "<label>"` rename answers (no `--no` with `--read`) (use a verb for the outcome, never bare "OK"), and each `--button "<label>"` adds a feedback button. A feedback button does not answer: its press reaches you as a message (`[HUD] フィードバック「…」`) and the question stays open. The Prompt card covers the Status bar. Acknowledge feedback with a short `$DW note "<message>" --no-anchor`. If the user is reading a Note, keep it and acknowledge in chat. A message from the HUD, including a question or feedback, ends the wait with 76. The card stays open while you answer.

Explain (`[HUD] Explain「…」`): the user selected a text or a part of a diagram on a page and wants just that explained. The panel already says that the page is being written, so write it at once, with one lookup if a fact is open: `$DW explain - --over 4.2 <<'MD'`, with the number the message names. One short page: what the selected thing is, what it does at that place, and one example at the user's level. Leave out what the page under it says and what comes next. It lies over the page they read, closes no Note, and goes when they close it. Then arm the open card again with its `--then …`. Correct it with `--page N` alone, N as `dw` printed it.

The exit status is the answer, of these commands and of every `dw` command that honours stop:

| Exit | Means | Do |
| --- | --- | --- |
| 0 | the first answer (続ける, 次へ, 完了しました) | go on; after a step of the user's own, check the result on screen |
| 1 | the second answer (キャンセル, できない・中断) | Ask on the HUD what they need |
| 75 | still unanswered; or the user writes or sent a message, so a step or demonstration ended or did not start | for a question use `$DW ask --wait` or `$DW wait-user --wait`. Read any new message. A new demonstration needs its own `$DW act`. If 次へ answered the card first (`✅ 次へ`, then `Fix: 次へ closed its card`), no card is left: wait for the user with `$DW gate`, read their message, then run the step yourself |
| 76 | the HUD queued a message | Check `bridge/errors.txt` if it did not arrive. Answer first. Keep the reading card open. Defer any demonstration, even code selection. Resume with `$DW wait-user --wait` or `$DW ask --wait`, and give a card that carried a step its `--then …` again. If 次へ answered the card first (`✅ 次へ`, then `Fix: 次へ closed its card`), no card is left: answer, then run the step yourself. |
| 77 | the card of an `--until-answered` wait is gone (another `dw go`, `dw end`, `dw act`, or a newer card took its place) | do not wait for it again; go on from what the HUD shows now |
| 130 | the user pressed stop | do nothing more; wait for their message |
| 3 | the HUD is closed | ask in the chat |

- Before a long wait, append to the record's `README.md` before any `$DW` line (`printf '%s\n' '<note>' >> "<record>/README.md"`), then run `$DW wait-user --read "…" --until-answered` last in a background task. It has no time limit; the task's exit status is the answer. Read it in a call that does nothing else, then act. After 76, resume an open card with `$DW wait-user --wait --until-answered`, with its `--then …` appended again: the step went with the wait. Once it runs, end the turn.
- Only for a prepared step, append `--then note …` (no `--code`), `--then explain …` or `--then pause …`. 次へ starts it without taking the Mac. A new card, Stop, typing or a message interrupts it. Check the result: `did not run` shows nothing, and after `was interrupted` look at what is shown before you show it again. For a Pause, 3 means still running after 60 s. On 4, check the reported line or shorten the Note.
- Run a walkthrough in its own session. In Claude Code `$DW effort` sets how hard you think during it (`medium` by default).
- After a Prompt card press, if the card stays open, follow the feedback rule above. Once it closes, acknowledge the press with a quick `$DW say` before any long preparation.

## Rules for acting

- **Keep every GUI action inside a demonstration**, including setup, layout and cleanup. Never bypass `dw` with an IDE launcher, `open` (even `-g`), `osascript … activate` or direct `agent-desktop`. Use `$DW code <file>:<line> --in <w-ID>` to open at a line without selecting text, `$DW ad launch <app>` to start an app, `$DW front` to activate it, and `$DW ad <command>` for agent-desktop. Open URLs in the browser's address bar. For input use menus, shortcuts and the app's own dialogs.
- **Input goes to a verified target.** Prefer addressed delivery (an element ref, a window id). Keys and coordinates go to whatever is focused, so use `$DW press <combo> --in <window>` and `$DW click-xy X,Y --in <window>`, which refuse when focus is elsewhere. `$DW press` ends with 1 when the key did not go out or may not have arrived: do what its last line says, and never send a key again without a look at the window. `$DW press` also shows the keys on the key display, so the user sees that a shortcut did it and which one; a key sent another way is shown with `$DW keycast "<combo>"`. Before typing into a popup or dialog, confirm it is open. With an input method active, enter text by ref or clipboard. A click by ref does not move keyboard focus. Follow it with a ref action (`set-value`, `check`) or click physically. Chain a physical action to the command that proves its target is there with `&&`.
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

To show a line while the program runs, pause the IDE's own debugger there with `$DW debug`.

## What you learn

Append a fact the next walkthrough needs to `~/.config/desktop-walkthrough/notes.md` (private, outside the plugin): one about this Mac (a keymap, the screen, how the user arranges a walkthrough) or about the user's projects. When `references/this-mac.md` is wrong, append the right fact to `notes.md` too and say what it replaces: `notes.md` wins, and the next version of the plugin replaces its own files.
