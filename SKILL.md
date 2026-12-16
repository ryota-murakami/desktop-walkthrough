---
name: desktop-walkthrough
description: Only Work with Claude Code and Antigravity.
argument-hint: "[task, tutorial URL or app to demonstrate | clear]"
---

# Desktop Walkthrough

The user watches the screen, not the chat. Every action is visible, announced before it happens, and checked after. GUI primitives come from the `agent-desktop` skill (load it and its platform guide first); this skill adds the HUD, the safety checks and the rhythm.

`DW` is `scripts/dw` in this plugin's folder (`~/.claude/skills/desktop-walkthrough` on Claude Code, `~/.gemini/config/plugins/desktop-walkthrough` on Antigravity); `references/` is in the same folder. `$DW` with no arguments lists every command and flag. State lives in `~/.local/state/desktop-walkthrough/` and survives a reboot. On Antigravity, read `references/antigravity.md` before anything else.

Argument `clear`: run `$DW clear` (closes the HUD, the agent-desktop session and the idle terminals it opened), report what it printed, and stop.

## The HUD

Each surface has one job. Put each thing on the surface that fits it.

| Surface | It says | You drive it with |
| --- | --- | --- |
| Status bar | what you are doing right now, in one line | `$DW step`, `$DW say`; un-narrated tool calls show their description |
| Explainer panel | the reasoning: numbered pages of Markdown, code and diagrams | `$DW explain` |
| Note popup | a few sentences beside the thing they explain | `$DW note` |
| Prompt card | a question, its two answers and feedback buttons | `$DW ask`, `$DW wait-user` |
| Key display | the keys you send, large for a few seconds | `$DW press`; `$DW keycast` for a key sent another way |
| Mirror | the conversation, and the input box the user writes to you in | nothing: the bridge fills it |

- **Whose turn.** While `dw` narrates or acts, the Mac is yours (blue screen border, stop button); otherwise it is the user's. Keep walkthrough actions, skill edits and checks in separate tool calls; act in tight stretches; after any user turn, begin with `$DW say` then `$DW front <window>` (if `dw press`/`dw click-xy` refuses focus twice, ask on the HUD).
- **Spaces.** Every surface but the bar and the screen border stays on the Space where it opened: chain `$DW front <window> &&` with `$DW explain` / `$DW note` so they land on the app's Space.
- **Reading marks.** The user marks blocks and notes as read. Read `$DW explain --progress` (and `wait-user`'s `📖 page N: x/y` line) before asking what was read; never require marks to proceed.
- **The user's controls.** Stop, the mirror, closing and hiding belong to the user. A user-closed HUD stays closed (say in chat); a hidden HUD keeps running and `dw` notes when output is out of sight: leave it hidden and mention urgent prompts in chat.

Every surface, what the user can do on it, the bar's states and the layouts: `references/hud.md`.

## Start

1. Run `$DW doctor` and fix findings before working around them; check the tool's docs and issue tracker first, workaround only if repair fails.
2. Before showing the HUD, ask in chat (`AskUserQuestion`) whether the walkthrough needs pages: **with pages** (pages/notes explain reasoning, e.g., codebase, design, framework) or **bar only** (bar narration only, e.g., install/setup; skip pages, notes, and `$DW stage` unless asked later). Recommend the fit. Skip on `$DW resume` or if already specified.
3. `$DW start --name <name>` launches the HUD, names the walkthrough's record and prints the environment: chat window (never send input there), input method, focused window, bridge state (when it says the bridge is not loaded, do what that line says, then carry on). To take up a paused walkthrough, `$DW resume <name>` instead: see `references/records.md`.
4. Discover, never assume: `$DW windows` for window ids (they change on every relaunch), the app's own keymap or menu bar for shortcuts, the tutorial's real text for what to type. Read the screen before asking the user for a fact it already shows (a verified domain, an account name), and move through an app's own navigation instead of guessed URLs.
5. Keep watched windows on one desktop (open new ones there). Show code beside UI with `$DW layout <editor> <app>`. When teaching why (codebase, design, framework), `$DW stage <app window>` puts app left, explainer right, and bar below the app. Respect any later user rearrangement.
6. With pages, put the first page in front of the user within the first minutes (what will happen, in what order, how to steer); credentials, snapshots and helper scripts are prepared while they read. With bar only, start the first step: the bar says what is happening.

## Each step

1. **Announce**: `$DW step "<section>"` once per section, then `$DW say "<what you are about to do and why>"` before every visible action, in Japanese, one line. Write tool call descriptions in Japanese too: the bar shows them between `say` lines (tools that only read, and anything run while a question is open, leave the bar as it is). When you investigate or repair, say that: no silent stretches.
2. **Act** the way a person would: menus, shortcuts, typing, the app's own dialogs. Run agent-desktop as `$DW ad <command>` so stop applies and it waits while the user types a message.
3. **Check** the result against what was expected, then say what happened and what it means (the request sent, the code that ran, the rule being taught): one line on the bar, the rest in a page or a note when the user chose pages.

## Explain

Only when the user chose pages at the start (Start, step 2). Choose by where the thing to read is. The syntax of diagram ties, hover links, images and ` ```values ` is in `references/explainer-markup.md`: read it before the first page that has one.

**The reasoning is the thing to read: a page.** Write Markdown to a file (anywhere: every page is kept in the record) and run `$DW explain <file.md>`. It becomes a numbered page with tables, highlighted code, ` ```mermaid ` diagrams, `<details>` for optional depth and links that open in the browser or the IDE; the panel keeps the earlier pages, so the user can go back while you move on.

- One page per idea, written for the user's level: what this piece is for, why it is built this way, what would break without it. Put the page up before the action it explains, and `$DW say` which page to read.
- A diagram for anything with a sequence, a relation or a before/after. `dw explain` reports each diagram that failed to render: fix the source and run it again with `--replace`.
- **Tie every diagram to the real thing.** Under each diagram include, as far as it exists, the real screen (annotated screenshot or ` ```record ` log) and a table of GitHub commit-permalink code links, with matching numbers and colours. Fix every link `$DW explain` reports (no preview, past the end of its file).
- **Show realistic values inline.** After a code block, or for a code link, add a ` ```values ` block: values observed in a run, else from tests or seeds, else domain-shaped; never `foo`/`bar`/`123` or secrets.
- `$DW step "<section>"` before the first page of a section: a page is filed under the section that is current when it is written.
- A mistake found later is corrected in place: `$DW explain <file.md> --page N`.
- A sentence that only makes sense on the HUD (「右の画面で」) goes between `<!-- hud-only -->` and `<!-- /hud-only -->`, each on its own line at column 0, so the record's Handout reads well without it (audience markers: `references/handout.md`).
- The panel takes no keyboard focus. A new page and `$DW explain --show` put it in front, `--back` puts it behind the app's window, `--hide` closes it.

**Something in the app is the thing to read (code in an editor, a row in a table): a selection and a note.**

1. Add the long page behind the app, for when the user wants the depth: `$DW explain <file.md> --back`.
2. Bring the app's window to the front (`$DW front <window>`).
3. Mark what the explanation is about and put the explanation beside it. Code in a JetBrains IDE: `$DW note <file.md> --code <file>:<from>-<to> --in <window> --title "<what the lines do>"` opens the file there, selects the lines, moves the keyboard out of the editor and anchors the note to them; the note shows the lines `dw` marked (never a count of yours). Anything else: select it, then `$DW note <file.md> --anchor X,Y,W,H --title "<what is selected>"`, the selection's rectangle on screen in points from the top-left corner (an element's bounds, or read from a screenshot). The popup takes the side with room, so the selection stays readable. A note is a few sentences, a short list or a snippet, in Markdown.
4. The bar only says where to look.

One selection and one note per idea: move both as the explanation moves. A new note or a new page replaces the note.

**Code explained in the order it runs** (a Call Stack, a request through the layers) is a run of steps: add `--step "<name>"` to each note. The note then shows the steps so far above its text, the current one highlighted, and the user presses an earlier step to read it again. `--planned <file>` on the first step (every step's name, one a line) gives the count its total. `$DW step` starts a new run. Never type a count (`3/5`) into a title or the bar: wait with `$DW wait-user --read --step`, which names the step and its count.

**A question from the mirror** gets its answer in a note shown with `--keep`, titled with the question it answers: the next question often builds on it, so it stays (five at most) until the user closes it. A question about code marks that code too: save the pasted lines to a file, say on the bar which file opens, then `$DW note <answer.md> --keep --code <file> --match <pasted file> --in <window>`; the editor changes to that file. When the walkthrough moves on to the next step, `$DW note --clear` removes every note: say so on the bar.

Nothing secret goes on a page or in a note (`dw note` masks secret-shaped values: a net, not permission).

Never coin analogies or rewordings on the bar, pages, or notes (e.g. calling a shared callee 「合流」). Use exact names from code and official docs, and state inputs, outputs, and behavior.

## Wait and ask

Reading takes longer than acting, and the user answers where they are looking: on the HUD.

| You need | Command | Answers |
| --- | --- | --- |
| The user to read | `$DW wait-user --read "<what to read, one line>"` | 次へ / 中断, and the feedback buttons 読んでいます and Playground |
| The user to do a step themselves (log in, authorize, type a password, change DNS) | `$DW wait-user "<what to do, one line>"` (say in chat what to do first) | 完了しました / できない・中断 |
| A yes or no | `$DW ask "<one-line question with the key facts, e.g. the price>"` | 続ける / キャンセル |
| An answer that needs explanation or choices | `$DW focus-chat`, then ask in the chat (AskUserQuestion) | |

Both commands take your own words: `--ok "<label>"` and `--no "<label>"` rename the two answers (use a verb for the outcome, never bare "OK"), and each `--button "<label>"` adds a feedback button. A feedback button does not answer: its press reaches you as a message (`[HUD] フィードバック「…」`) and the question stays open: acknowledge it on the bar (`$DW say`). Add no button for a question or for more detail: the user writes those in the mirror, the wait ends with 76, and the card stays open while you answer.

Playground (`[HUD] フィードバック「Playground」`) means the user went to try things in their own editor and local environment, maybe for long, and what the walkthrough set up may change or go. `$DW say` that it arrived; ask nothing, send no key or click, bring no window forward, leave a paused Debug session paused; write the resume point into the record's `README.md`, as for a paused walkthrough; end the turn with the card open. When they come back (the answer prints `↩ Playground since HH:MM`; so does a late answer or their next message, in Japanese), compare branch, `git status`, services, Debug sessions, data and window ids with what the next step needs, rebuild what is missing, and say on the bar what changed.

The exit status is the answer, of these commands and of every `dw` command that honours stop:

| Exit | Means | Do |
| --- | --- | --- |
| 0 | the first answer (続ける, 次へ, 完了しました) | go on; after a step of the user's own, check the result on screen |
| 1 | the second answer (キャンセル, できない・中断) | `$DW focus-chat` and ask in the chat what they need. 中断 of a `--read` card is a pause: ask nothing, no `focus-chat`; say it on the bar and wait for their message. When they ask to go on, open the `--read` card again |
| 75 | still unanswered, or the user started typing / sent a message mid-command | wait (`$DW ask --wait` / `$DW wait-user --wait` / `$DW gate`), read any message, then re-run the command (e.g. `dw front`, whose target may or may not be in front). If you end the turn on an unanswered prompt, a later click arrives as a message |
| 76 | a HUD message was queued while the question was open (may be unconfirmed if ack timed out) | if the message reached the session, read and answer it first; otherwise check `bridge/errors.txt` or ask in chat. The question stays on the HUD — run `$DW ask --wait` / `$DW wait-user --wait` afterwards |
| 77 | the card of an `--until-answered` wait is gone (another `dw start`, `dw end`, or a newer card took its place) | do not wait for it again; go on from what the HUD shows now |
| 130 | the user pressed stop | do nothing more; wait for their message |
| 3 | the HUD is closed | ask in the chat |

- A wait that may outlast a foreground call runs as a background task whose last command is the wait itself with `--until-answered` (`$DW wait-user --read "…" --until-answered`), and nothing after it: it has no time limit, and the task's exit status is then the answer. Read it in a call that does nothing else, then act. After a 76, wait again the same way: `$DW wait-user --wait --until-answered`. Write notes for the record's `README.md` before you start a wait; once it runs, end the turn, with no command after it.
- Answer a question from the user in text first, in two to five sentences, before any command; a demonstration on the app comes after, when it adds something.
- `[HUD] ミラーに仮の答えを表示しました` means the user has read a small model's answer to their question: open yours with 「仮の答えは合っています。」 or 「仮の答えを直します：」 and write only what it missed or got wrong; if you already answered, write again only to correct an error.
- A walkthrough runs in a session of its own; on Claude Code `$DW effort` sets how hard you think during it (`medium` by default).
- A press is acknowledged for you: the bar shows it on its way, then that it arrived, and its line completes at your first tool call. Make that first action a quick `$DW say` of what you understood, before any long preparation.

## Rules for acting

- **Input goes to a verified target.** Prefer addressed delivery (an element ref, a window id). Keys and coordinates go to whatever is focused, so use `$DW press <combo> --in <window>` and `$DW click-xy X,Y --in <window>`, which refuse when focus is elsewhere. `$DW press` also shows the keys on the key display, so the user sees that a shortcut did it and which one; a key sent another way is shown with `$DW keycast "<combo>"`. Before typing into a popup or dialog, confirm it is open. With an input method active, enter text by ref or clipboard. A click by ref does not move keyboard focus: follow it with a ref action (`set-value`, `check`), or read the place from a screenshot and click it physically. Chain a physical action to the command that proves its target is there with `&&`.
- **Commands never block the session.** `$DW term open` once, then `$DW term run "<cmd>"` and `$DW term check [seconds]`: it answers RUNNING, OK or FAILED with the exit status. Servers and watchers stay RUNNING in their own terminal (`-n server`). Read the result before the next step. A foreground tool call returns within about 100 seconds; anything longer (watching a deploy, a wait for the user) runs as a background task and reports back when it ends. A wait lasts as long as the thing waited for.
- **Results are compared, not assumed.** A saved file is diffed against its source, a clipboard against the text it should hold, a form submission against the database or the next page, and each browser window against the account it should be signed in as.
- **Demonstrate with the GUI, verify with anything.** The steps being taught go through the apps. Reading files, a database or an HTTP status to confirm a result is fine; say that it is a check.
- **Ask before anything that leaves the machine or cannot be undone**: external services, deploys, accounts, payments, messages to other people, and system-level fixes (restarting system processes, changing global settings). Say what you intend and wait. Describe what a button will do from what the screen says ("creating also starts a deploy"), not from memory.
- **Secrets never reach the chat or the mirror.** API keys, passwords and signed or one-time links go from their source (`op read`, a private file) straight to where they are used; print only names, lengths or hosts, and check that a redaction worked before showing its output. The mirror and the code previews mask secret-shaped values, and `$DW end` / `$DW clear` remove cached copies: safety nets, not permission.
- **When input lands in the wrong place, stop and say so.** Report what was touched, restore it from the source of truth, then fix the cause before continuing.

## Pause or finish

Every walkthrough is recorded as it runs (`references/records.md`); what you add by hand is the record's `README.md`.

**Finish.** Write in the record's README what a repeat needs: the starting state, the chapters with what each one proves, the cleanup. Remove temporary files and sample data you created, list what you left on purpose (uncommitted changes, test records), `$DW clear` (`$DW end` keeps the terminals), and summarize what was demonstrated.

**Pause** (the user stops before the end: tired, out of time). The walkthrough is paused, not finished. Write the resume point in the record's README (the last step done, the next page, what the environment looked like), put the user's environment back the way an ordinary working day expects it (branch, data, services) or list exactly what stays changed, remove credentials you fetched, then `$DW clear`.

## Handout

A walkthrough with pages can leave a self-contained, offline HTML Handout (pages in the Explainer's order and look). Offer it at Finish when pages were shown, or whenever the user asks for something to share (配布物, 資料にして, 同僚に渡したい).

```bash
$DW handout                          # running record, else last one → <record>/handout.html
$DW handout <record> --out <path>    # another record (dw records lists them), another path
```

Run it as a background command and read its last line (`handout: written <path> (N pages, M diagrams, K warnings)` on exit `0`). Send `handout.html`; `handbook.md` is raw Markdown. A failure exits `1` with a `HANDOUT_*` code and writes nothing: `references/handout.md` has the fix for each code, the audience markers and what a Handout may carry. Review screenshots yourself before sharing: pixels are not scanned for secrets.

## Debug

To show a line while the program runs, pause the IDE's own debugger there with `$DW debug`. Each Pause shows the IDE at the paused line, the browser at that moment, and a Note with the line's real values. Read `references/debug.md` first: the setup per IDE, the order of the commands for one Pause, values, the Hold limit, error codes.

## Look up the rest

- Before the first GUI action → `references/this-mac.md` (PhpStorm keymap, screen, shell, how the user arranges a walkthrough). Add what you learn.
- Before driving an app for the first time in a session → `references/pitfalls.md` (failure modes from real runs: agent-desktop, JetBrains IDEs, Chrome, Terminal, macOS).
- A walkthrough that touches the user's projects → `~/.config/desktop-walkthrough/notes.md` (private, outside the repo). Add what you learn.
- The user asks about the HUD, something on it is missing or out of place, or you tell them where to look → `references/hud.md`.
- A page with a diagram, a code link, an image or values → `references/explainer-markup.md`.
- A resume, a repeat, or the record's README → `references/records.md`.
- A Handout that fails, audience markers, or a page with images → `references/handout.md`.
- A debugger Pause → `references/debug.md`.
- On Antigravity → `references/antigravity.md`.
- Editing `hud/`, `hud-tests/`, `hooks/`, `packages/`, `explainer/` or `scripts/` → `references/developing.md`.
