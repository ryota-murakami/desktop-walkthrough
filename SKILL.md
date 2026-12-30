---
name: dw
description: Only Work with Claude Code.
argument-hint: "[task, tutorial URL or app to demonstrate | clear]"
---

# Desktop Walkthrough

The user watches the screen, not the chat. You explain by writing a few words on the screen beside each thing while the screen moves, and you go on without a stop. Every action is visible, announced before it happens, and checked after. GUI primitives come from the `agent-desktop` skill; this skill adds the HUD, the safety checks and the rhythm.

`DW` is `${CLAUDE_PLUGIN_ROOT}/scripts/dw`, and `references/` is `${CLAUDE_PLUGIN_ROOT}/references/`. Run `$DW` without arguments to list every command and flag. State lives in `~/.local/state/desktop-walkthrough/` and survives a reboot.

Argument `clear`: run `$DW clear` to end the HUD and the agent-desktop session. Only during a running walkthrough, run `$DW act "Demonstration のウィンドウを閉じます" --as-is "閉じるだけ"` before retrying a close that needs a demonstration. After `$DW end` or a HUD quit, tell the user they can close the remaining windows in Terminal. Wait for a new walkthrough request before starting again. Report the result and stop.

## The HUD

| Surface | It says | You drive it with |
| --- | --- | --- |
| Status bar | what you are doing right now, in one line | `$DW step`, `$DW say`; the bar shows what they said last, and a stretch of other work needs a `$DW say` of its own |
| Annotation | a few words beside a thing, with the HUD's own arrow on it; no demonstration, no buttons. How you explain, and how you reply | `$DW annotate` |
| Explainer | the reasoning: numbered pages of Markdown, code and diagrams, when the user chose them | `$DW explain` |
| Caption | an orange frame with one sentence beside the target, no buttons | `$DW say --near X,Y,W,H` |
| Note | a few sentences beside the thing they explain, only while the user has it ON | `$DW note` |
| Dialog | one short question with its answers, or 次へ alone. Never a text to read | `$DW ask`, `$DW wait-user` |
| Key display | the keys you send, large for a few seconds | `$DW press`; `$DW keycast` for a key sent another way |
| Mirror | the conversation, Answers area and Input box | nothing: the bridge fills it |

- **Three switches.** The user switches `Explainer` (ON as installed), `Note` (OFF as installed) and `Annotation` (ON as installed) in the settings, at any moment. `$DW go` prints `surfaces: Explainer ON, Note OFF, Annotation ON`; after a change the next `$DW` says so once. A command for a surface that is OFF shows nothing and ends with 78: write it with `$DW annotate` and go on. Never ask for a switch, and do not speak of it. The one question about the Note, `$DW ask --note`, belongs to a Programming Walkthrough. What this manual says of a Note holds only while Note is ON, and what it says of pages only when the user chose them.
- **With Annotation OFF** every `$DW annotate` of this manual, for an explanation, a reply or what a Dialog is about, becomes the first of these that holds. You go on from section to section all the same.

  | When | Write it |
  | --- | --- |
  | Note is ON | in a Note beside the thing: `$DW note` |
  | Explainer is ON and the user chose pages | on a page: `$DW explain` |
  | else | as text of your reply, which the Mirror shows, with one `$DW say` that says where to look |
- **Whose turn.** During a demonstration the bar shows `Claude using Mac` or the compact mark, a blue border and 停止. You drive the Mac and the user watches. At every other time the Mac is the user's. Read, prepare, answer on the HUD and use background CLIs, APIs and MCP tools. Leave the pointer, keyboard focus, frontmost app and Space alone.
- **Spaces.** Every surface but the bar and the screen border stays on the Space where it opened: chain `$DW front <window> &&` with `$DW explain` / `$DW note` so they land on the app's Space.
- **Reading marks.** The user marks blocks and notes as read. Read `$DW explain --progress` (and `wait-user`'s `📖 page N: x/y` line) before asking what was read; never require marks to proceed.
- **The user's controls.** Stop, the mirror, closing and hiding belong to the user. A user-closed HUD stays closed (say in chat); a hidden HUD stays hidden and keeps running, and `dw` notes when output is out of sight: leave it hidden and mention an urgent Dialog in chat. `$DW act` does not start then: say in chat what you want to show.

## Start

1. Run `$DW go "<name>"` alone in the first shell call, before any question: until it runs the user sees nothing. Use the requested record name or subject. It starts or resumes the record and checks the environment in the background. No folder listing, doctor, code lookup or demo prep first. Follow `rules:` for delivery or `$DW rules`. Wait for the rules before acting. Never send input to the chat window.
2. Then the question of the Explainer, on the screen: `$DW ask "Explainer を使いますか" --ok "使う" --no "使わない"`. Ask it only when `surfaces:` says Explainer ON and you will explain code or demonstrate something. 使わない ends with 1: that is their answer, no failure. Ask nothing with Explainer OFF, for an install or a setup, when the user wants to be shown around (`案内して`, `どこに何がある`), or when the request or the resumed record already says it: go on without pages. For a pull request 使う means a **Diff Walkthrough**. A **Programming Walkthrough** may have one question more (below). Ask nothing else about how to explain. Until the answer explain and act nothing: no `$DW explain`, `annotate`, `step`, `say` or `act`. Plan after it.
3. With 使う on a new record, run `$DW explain - <<'MD'` **next** with the introduction inline and `MD` alone on the last line. Keep the requested count and order. The introduction **is the first requested page**. Cover its topic from the request alone, one line per chapter plus how to steer. No file write, code lookup, `windows`, `stage`, `front`, `step` or `say` first. On resume use `resume:` or, if absent, the record's README. Without pages start with the section's flow on the bar and the first words on the screen.
4. A page waits for its reader: **write the next page before you open the Next dialog**. No Dialog on render. In the same turn check the next page's facts yourself with one lookup and one read of at most 80 lines. Then run the Next dialog in the background with that page inline: `$DW wait-user --next --until-answered --then explain - <<'MD'`, the page, `MD` alone on the last line. 次へ then shows it at once, with no turn of yours. After the last requested page run it without `--then`, on render.
5. While it waits, check the page after it the same way (lookup and read, nothing shown), then end the turn: 次へ wakes you. When the task ends with 0, read that its page rendered, then run the next Next dialog at once with that page inline.
6. If 次へ comes on a Next dialog without `--then` while a page is due, **do not end the turn**. Check the source now with the same one lookup and one read. Show a short page of verified facts with `$DW explain -`, flag gaps and run the next Next dialog.
7. Leave GUI setup for a demonstration. Long installs and seeds need `$DW act`, `$DW term run` and `$DW act --end` too (Long commands). Fix `go` warnings before the affected step. Use `$DW doctor` for details. Check the tool's docs and issues before a workaround.
8. After the introduction, get fresh window ids with `$DW windows`, shortcuts from the keymap or menu bar and text to type from the tutorial. Check the screen before asking. Use app navigation, never guessed URLs.
9. Open watched windows on one desktop. `$DW act` places them when a demonstration starts (Each step, 2): `--left <app> --right <editor>` for UI beside its code, `--left <app> --right explainer` when pages explain a codebase, design or framework. Without pages leave the Explainer out. Inside a demonstration `$DW layout` and `$DW stage` arrange them anew. Between demonstrations the windows stay where the user puts them.

## Each step

1. **Announce the section.** Begin each section with `$DW step "<section>" --flow "ダウンロード → 並べ替え → アップロード → 取り込み → 確かめる"`, using the whole flow of that section in Japanese. Keep it on the bar while you explain the steps beside their targets. A Dialog temporarily covers it. For a stretch of investigation or other work, say what you are doing with `$DW say` in one line. After two minutes the bar returns to the flow. Tool calls leave the line alone. In zsh, `set -- $var` does not split words. Quote every expansion you pass to `$DW say`. A tool that only reads, or any tool while a question is open, leaves the bar as it is. Say when you investigate or repair the app.
2. **Start the demonstration.** Prepare everything first. Run `$DW act "<what you will show>"` on its own, with the screen the first action needs: `--left <window you act in first> --right <w-ID>` or `--right explainer` (two halves), `--full <w-ID>` (one window), or `--as-is "<reason>"` when there is nothing to arrange (the demonstration opens the app or only closes a window). It starts at once. Ask nobody for it first, on a Dialog or in chat; only an action that cannot be undone or leaves the Mac (Rules for acting) gets its own `$DW ask`. The text goes on the Status bar, so no `$DW say` right before it. An open Dialog goes away: wait for its answer before you run it. While you prepared, the user watched a video or read mail, so nothing is where you saw it: `dw` shows the border, brings those windows to the front, places them and checks that nothing covers them. Before that no command acts. It waits only while the user writes in the HUD.
3. **Demonstrate.** On success the windows are in front and the left one has the keyboard: read the target's bounds now and go straight to the first action. `$DW front <window>` before you act in the other window. The line `demonstration started` names each window with its title: if one shows another page or file than the one you prepared, bring yours back first. Status 1 names what did not come (a closed window, one that keeps its size): correct it and run it again. Before each action write what it does beside its target: `$DW annotate --near X,Y,W,H "<what the press does>"` (the cell or button's bounds in screen points from top left). It comes back when the words were read: act then, and write beside the result what came of it. **Go on to the next target at once, and from one section to the next without a stop** (Wait and ask says when you do stop). Words that must stay through a long action go into a Caption: `$DW say --near X,Y,W,H "<one sentence, 70 characters at most>"`; plain `$DW say` clears it. Keep the Status bar to one line of state. Use Japanese for what stands on the screen and for tool-call descriptions. For a setup a plain `$DW say` at each step is enough. Leave research, writing and reading for later. Run `$DW act --end` immediately after the last action. A wait, Stop, a message or turn end also gives the Mac back.
4. **Check** the result against what was expected, then write what happened and what it means (the request sent, the code that ran, the rule being taught) beside the result, and go on; the rest on a page when the user chose pages.

## Explain

Use the first that fits.

1. **Anything on the screen**: an Annotation (below), one or two for a result, up to 8 places for a section.
2. **What a section showed, or what comes next**: one Annotation without a place, `$DW annotate - <<'MD'` with its words before any target line. Then go on.
3. **Hard code, design or mathematics** that needs reading: a page, only if the user chose pages. Without them write it in Annotations beside the code, one idea at a time. With Note ON a Note may hold one to three sentences: `$DW note "<sentences>" --anchor X,Y,W,H --title "<step>"`.

In a Note and on a page, write each class, method and function the text names as a code link to its declaration, and each file it names as a code link to that file, at every mention. Use full commit SHAs. A declaration starts at its `class` or `function` line: link that line, or the lines to the end of its body, e.g. `` [`check()`](https://github.com/acme/shop/blob/<sha>/src/Rule.php#L10-L21) ``. A file range reads `[Rule.php:57–60](…#L57-L60)`. Take each line from the file at that commit. Hover for a Code preview. A click opens the file in a running editor only if the file is on this Mac, and opens GitHub if not. Only the reader clicks a code link or presses an Editor button. For dependencies pass `--local "<same URL>" "<file>"` per file to `$DW note` or `$DW explain`. Relative paths start in the current directory. Read what both commands print last: a link with no preview, lines past the end of a file, and names left as plain inline code, each as the link to write (`declared in 3 places`: link the one you mean). Fix them and show the text again before you go on: a page with `--page N`, a step's Note with `--replace <n>`, a kept Note after `$DW note --clear <id>`. Use `--code` to mark lines in a demonstration.

**Pages.** Write Markdown anywhere and run `$DW explain <file.md>`. The record and panel keep numbered pages with tables, highlighted code, ` ```mermaid ` diagrams, optional `<details>` and links to the browser or IDE.

- Explain one idea at the user’s level. Give its purpose, design and what breaks without it. Show the page before the action. Say which page with `$DW say`. Announce the section once with `--flow` before its pages. Repeating `$DW step` starts a new run. Correct with `$DW explain <file.md> --page N`.
- A diagram for a sequence, a relation or a before/after: under it, the real screen and commit-permalink links, same numbers and colours. Fix what `$DW explain` reports, then show it again with `--page N`.
- Right after a code block (nothing between), or with an `@` line for a code link, a ` ```values ` block: values from a run, else tests or seeds, else domain-shaped; never `foo`/`bar`/`123`.
- Words that only make sense on the HUD (「右の画面で」) go between `<!-- hud-only -->` and `<!-- /hud-only -->`, each marker on its own line at column 0.
- The panel takes no keyboard focus. A new page and `$DW explain --show` put it in front, `--back` puts it behind the app's window, `--hide` closes it.

**Annotations.** Explain a section in **one** `$DW annotate` call with 3 to 8 places, in the order the eye goes through them: between two calls the user waits for you.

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
- An Annotation asks nothing: it has no buttons. Before a step with an effect write what will change and what stays, then ask with a Dialog. A place the user must act on themselves comes last.

**A row that begins with `[HUD] For your record`** needs no reply: the user asked a Side question with `右⇧右⌘`, and a copy of this conversation answered it on the screen. Keep to what it said, or correct it when it is wrong.

**Answer on the screen.** A text in the Mirror alone is no answer: the user looks at the screen. A question's turn starts with text, never with a tool call: one sentence at once that says what you understood and, if you must check something, what. Then check it, and write the verified answer with `$DW annotate`, beside the thing it is about or, when it is about none, without a place. The same goes for what you did or declined. End with two to five sentences of text, which the Mirror keeps to read again: the result, what you did or declined and why, and each Issue or PR by number and exact title in Markdown, e.g. `[Issue #127 Status bar](https://example.org/issues/127)`. A line on the bar alone is too short.

Never coin analogies or rewordings on the bar, pages, or notes (e.g. calling a shared callee 「合流」). Use exact names from code and official docs, and state inputs, outputs, and behavior.

## Programming Walkthrough

A walkthrough about code (what a program does, a pull request, a debugger, a language, a framework or a library) is a mode of its own: the user has to understand how the parts work together, not only what to press. It begins like every other one, with words beside the lines. When they are not enough, a Note puts a few sentences more beside the same lines. In any other walkthrough the Note is the user's switch alone.

1. **Ask with `$DW ask --note`** (`コードの横に Note も出しますか`: 出す / 出さない) while Note is OFF, at two moments:
   - At the start, right after the question of the Explainer, when the code is hard: the user says that it is new to them or that they do not understand it, several files or layers work together, or a design, concurrency or mathematics stands behind it. One function or a small change begins without this question.
   - In the middle, when the user says that they do not follow or want more (`分からない`, `じっくり説明して`).

   出す switches it ON until this walkthrough ends. After 出さない ask again only when they say so anew.
2. **The user switches it ON themselves**, at any moment: the next `$DW` says `settings: Note ON`, or `[HUD] Settings card の「Note」を ON にしました` arrives while you wait. Ask nothing. Put a Note beside the lines you explain at that moment, then go on with both, or with the Note alone while Annotation is OFF.
3. **With Note and Annotation ON** write the Annotation first, then show the Note: it opens beside the words. The Annotation says in a few words what the line does, and the Note beside it in one to three sentences why it is so and what breaks without it. A Note is read at the user's pace: `$DW wait-user --next --step` before the next one. With Note OFF go on by yourself, as always.

**Code in an editor.** When the user follows code in the app itself:

1. With pages, show the full explanation behind the app with `$DW explain <file.md> --back`. Include any supplied page. Without pages, skip this.
2. Start the demonstration with the app in front: `$DW act "<what is selected>" --full <window>`.
3. `$DW code <file>:<line> --in <window>` opens the file at that line. Read the lines' place from `$DW shot <window>` and write beside them with `$DW annotate --shot <png>`. With Note ON in a JetBrains IDE, `$DW note <file.md> --code <file>:<from>-<to> --in <window> --title "<what the lines do>"` does it in one call: it opens the file, selects the lines, moves focus out of the editor and anchors the Note. Let `dw` show the lines it marked. Elsewhere, select the target and run `$DW note <file.md> --anchor X,Y,W,H --title "<what is selected>"` with its bounds in points from the top left.
4. The bar only says where to look.

One place and one text per idea. Move both as you go. A new Note or page replaces the current Note.

**Code explained in the order it runs** (a Call Stack, a request through the layers) is a run of steps. In Annotations begin each with its place in the run as the code names it. With Note ON add `--step "<name>"` to each note: its Stepper lists the steps so far, and the user presses one to read it again. `--planned <file>` on the first step (every step's name, one a line) gives the count its total. `$DW step` starts a new run. Never type a count (`3/5`) into a title or the bar: `$DW wait-user --next --step` names the step and its count.

For code questions, save the pasted lines. Run `$DW act "<file>" --full <window>`, `$DW code <file>:<line> --in <window>`, write the answer beside the lines with `$DW annotate`, then `$DW act --end`. With Note ON `$DW note <answer.md> --keep --code <file> --match <pasted file> --in <window>` keeps it on the screen. When the walkthrough moves on to the next step, `$DW note --clear` removes every note: say so on the bar.

## Diff Walkthrough

For a user who wants to know which screen, button and callback uses each file of a pull request. It is a Programming Walkthrough that the user chose with 使う: the introduction says what the pull request builds. Without pages show the app and the code with Annotations instead. The Explainer then gets one Diff page per action, with a count of the files shown so far. Nobody approves a file, so go through them briskly.

1. While the user reads the introduction, read the Diff and its code and write `steps.json` into the record's `tools/`: the actions in the order of normal use, `{"steps": [{"title": "「＋ 商品を追加」を押す", "spec": "<the rule behind it, one or two sentences>", "files": [{"path": "src/NewItemModal.tsx", "role": "<what it does here, one line>", "at": "<text of the line to show first>"}]}]}`. Put a file no screen shows (a type, a constant, a wording) with the action that uses it. A file may be in several actions. Split an action of more than 15 files: the user watches each for 2 seconds.
2. Run `$DW diff open <pull request URL> --map <steps.json>` and leave out tests, mocks, lock files and generated files unless the user wants them: `--exclude '**/*.spec.*' --exclude '**/*.test.*' --exclude '**/__tests__/**' --exclude '**/__mocks__/**' --exclude '**/mocks/**' --exclude '**/*.snap' --exclude '**/*.lock' --exclude '**/*-lock.*' --exclude '**/dist/**'`. It names every file that fits nowhere: correct `steps.json` and run it again.
3. Go through every action once in a headless browser, before the demonstration. When a screen cannot be opened, show its Diff page without the action and say why.
4. Start each chapter with `$DW act "<what the chapter shows>" --left <app window> --right explainer:25`: the Explainer takes a quarter of the screen. For each action: scroll the target into view, `$DW say --near X,Y,W,H "<what the press calls>"`, act, then `$DW diff show <n>`. It returns when the last file is out; `--pace <seconds>` changes the 2 seconds a file gets.
5. At the end of a chapter run `$DW act --end`, write what it showed and the count with `$DW annotate`, and begin the next one. `$DW diff progress` lists the files still to come. After a resume, go on with the first action it lists.

## Wait and ask

Stop only for these: a choice that only the user can make, an action that cannot be undone or leaves the Mac, a step of the user's own, and a page they read. Everything else goes on by itself. The user answers where they are looking: on the HUD.

A Dialog holds one line of 60 full-width characters at most, without a line break (status 2 for more): write what it is about beside the thing first, with `$DW annotate`. A Dialog about something on the screen (code in the editor, a button, a cell) names its place with `--anchor X,Y,W,H`: the HUD keeps it lit and the rest dark. Beside a Note with an anchor leave it out. For the page you showed last leave it out too: the HUD brings the Explainer in front and lights it. After a demonstration or `--back`, run `$DW explain --show` before a Next dialog about the page.

| You need | Command | Answers |
| --- | --- | --- |
| The user to read a page, or to say when to go on | `$DW wait-user --next` (its words are dw's own; `--step` names the step of the Note) | 次へ |
| The user to do a step themselves (log in, authorize, type a password, change DNS) | `$DW wait-user "<what to do, one line>"` (write how on the screen first) | 完了しました / できない・中断 |
| A yes or no, or one of two | `$DW ask "<one-line question with the key facts, e.g. the price>"` | 続ける / キャンセル |
| The user explicitly asks to bring up chat | `$DW act "チャットを手前に出します" --as-is "チャットだけを出す"`, `$DW focus-chat`, `$DW act --end`, then AskUserQuestion | |

Use the HUD for choices. `--ok "<label>"` and `--no "<label>"` rename answers (no `--no` with `--next`) (use a verb for the outcome, never bare "OK"), and each `--button "<label>"` adds a feedback button. A feedback button does not answer: its press reaches you as a message (`[HUD] フィードバック「…」`) and the question stays open. The Dialog covers the Status bar. Acknowledge feedback with a short `$DW annotate`. A message from the HUD, including a question or feedback, ends the wait with 76. The Dialog stays open while you answer.

Explain (`[HUD] Explain「…」`): the user selected a text or a part of a diagram on a page and wants just that explained. The panel already says that the page is being written, so write it at once, with one lookup if a fact is open: `$DW explain - --over 4.2 <<'MD'`, with the number the message names. One short page: what the selected thing is, what it does at that place, and one example at the user's level. Leave out what the page under it says and what comes next. It lies over the page they read, closes no Note, and goes when they close it. Then arm the open Next dialog again with its `--then …`. Correct it with `--page N` alone, N as `dw` printed it.

The exit status is the answer, of these commands and of every `dw` command that honours stop:

| Exit | Means | Do |
| --- | --- | --- |
| 0 | the first answer (続ける, 次へ, 完了しました) | go on; after a step of the user's own, check the result on screen |
| 1 | the second answer (キャンセル, 使わない, できない・中断) | of `$DW ask`: it is their choice, go on by it and ask nothing more about it. Of `$DW wait-user`: ask with a Dialog what they need |
| 75 | still unanswered; or the user writes or sent a message, so a step or demonstration ended or did not start | for a question use `$DW ask --wait` or `$DW wait-user --wait`. Read any new message. A new demonstration needs its own `$DW act`. If 次へ answered first (`✅ 次へ`, then `Fix: 次へ closed its Dialog`), none is left: wait for the user with `$DW gate`, read their message, then run the step yourself |
| 76 | the HUD queued a message | Check `bridge/errors.txt` if it did not arrive. Answer first. Keep the Dialog open. Defer any demonstration, even code selection. Resume with `$DW wait-user --wait` or `$DW ask --wait`, and give one that carried a step its `--then …` again. If 次へ answered first (`✅ 次へ`, then `Fix: 次へ closed its Dialog`), none is left: answer, then run the step yourself. |
| 2 | the command was refused and nobody was asked | correct it by its `Fix:` line |
| 77 | the Dialog of the wait is gone: another `dw go`, `dw end`, `dw act` or a newer one took its place, or it was answered while nobody waited | do not wait for it again; a press then comes as a message: read it, else go on from what the HUD shows now |
| 78 | the user has the surface switched OFF (Explainer, Note, Annotation) | ask for nothing: write it where the output says and go on. It also says what was kept |
| 130 | the user pressed stop | do nothing more; wait for their message |
| 3 | the HUD is closed | ask in the chat |

- Before a long wait, append to the record's `README.md` before any `$DW` line (`printf '%s\n' '<note>' >> "<record>/README.md"`), then run `$DW wait-user --next --until-answered` last in a background task. It has no time limit; the task's exit status is the answer. Read it in a call that does nothing else, then act. After 76, resume an open Next dialog with `$DW wait-user --wait --until-answered`, with its `--then …` appended again: the step went with the wait. Once it runs, end the turn.
- Only for a prepared step, append `--then note …` (no `--code`), `--then explain …` or `--then pause …`. 次へ starts it without taking the Mac. A new Dialog, Stop, typing or a message interrupts it. Check the result: `did not run` shows nothing, and after `was interrupted` look at what is shown before you show it again. For a Pause, 3 means still running after 60 s. On 4, check the reported line or shorten the Note.
- Run a walkthrough in its own session. In Claude Code `$DW effort` sets how hard you think during it (`medium` by default).
- After a press on a Dialog, if it stays open, follow the feedback rule above. Once it closes, acknowledge the press with a quick `$DW say` before any long preparation.

## Rules for acting

- **Keep every GUI action inside a demonstration**, including setup, layout and cleanup. Never bypass `dw` with an IDE launcher, `open` (even `-g`), `osascript … activate` or direct `agent-desktop`. Use `$DW code <file>:<line> --in <w-ID>` to open at a line without selecting text, `$DW ad launch <app>` to start an app, `$DW front` to activate it, and `$DW ad <command>` for agent-desktop. Open URLs in the browser's address bar. For input use menus, shortcuts and the app's own dialogs.
- **Input goes to a verified target.** Prefer addressed delivery (an element ref, a window id). Keys and coordinates go to whatever is focused, so use `$DW press <combo> --in <window>` and `$DW click-xy X,Y --in <window>`, which refuse when focus is elsewhere. `$DW press` ends with 1 when the key did not go out or may not have arrived: do what its last line says, and never send a key again without a look at the window. `$DW press` also shows the keys on the key display, so the user sees that a shortcut did it and which one; a key sent another way is shown with `$DW keycast "<combo>"`. Before typing into a popup or dialog, confirm it is open. With an input method active, enter text by ref or clipboard. A click by ref does not move keyboard focus. Follow it with a ref action (`set-value`, `check`) or click physically. Chain a physical action to the command that proves its target is there with `&&`.
- **Click a pixel from the window.** Run `$DW shot <w-ID>` and read the target pixel from the PNG it prints. Keep its `.json` beside it. Use `$DW click-xy --shot <png> X,Y --in <w-ID> --expect "<AX name>"` with the pixel as read. The shot has no shadow. `dw` scales each axis to window points and adds the current origin. If the name differs, `dw` reports the element and stops. Omit `--expect` only when the element has no accessible name. Take another shot after any change to the view.
- **One visible action at a time.** Read each result and exit status. No GUI loops, `;` chains or `dw` output to `/dev/null`. Use `&&` only for a target check and one action. Immediately before each paste or key sequence, read `$DW ad snapshot --surface focused --window-id <w-ID>` again, even after another snapshot. For each cell use `set-value` on the Name Box, Return, `clipboard-set`, then a focused snapshot. Paste only if the sheet has the keyboard and the right cell is selected. The Name Box can show that address and still have focus.
- **Long commands.** During a demonstration, `$DW term open` once, then `$DW term run "<cmd>"`. End the demonstration. Use `$DW term check [seconds]` while waiting. It answers RUNNING, OK or FAILED with the exit status. Servers and watchers stay RUNNING in their own terminal (`-n server`). Read the result before the next step. Run waits over 100 seconds as background tasks.
- **Results are compared, not assumed.** A saved file is diffed against its source, a clipboard against the text it should hold, a form submission against the database or the next page, and each browser window against the account it should be signed in as.
- **Demonstrate with the GUI, verify with anything.** The steps being taught go through the apps. Reading files, a database or an HTTP status to confirm a result is fine; say that it is a check.
- **A web app's API call, DOM or component rendering is shown in the browser's DevTools** (Network; Elements; React DevTools), the panel open before the action. An Annotation says where to look, never a copy of the values.
- **Ask before anything that leaves the machine or cannot be undone**: external services, deploys, accounts, payments, messages to other people, and system-level fixes (restarting system processes, changing global settings). Say what you intend and wait. Describe what a button will do from what the screen says ("creating also starts a deploy"), not from memory.
- **Acting belongs to the main conversation.** A subagent's command that acts on another app is refused: a subagent holds no rules of the walkthrough, and stop does not reach it.
- **When input lands in the wrong place, stop and say so.** Report what was touched, restore it from the source of truth, then fix the cause before continuing.
- **A defect of desktop-walkthrough itself (the HUD, `dw`, this manual) is filed, not fixed.** Change no file of the plugin, and make no worktree of its repository: a fix is a pull request there. The repair lines above do not apply to the plugin. Asked for an Issue: a background subagent searches for one that already covers it. When the search finds one, that issue is used and shown, and no new one is filed; otherwise the subagent files one. The next step goes on without waiting. `$DW annotate` shows its number and title, and your text in the Mirror has the link. Found by you: one line in the record's `README.md`, said when the section ends.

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
