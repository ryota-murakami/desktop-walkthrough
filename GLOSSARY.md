# Desktop Walkthrough

A skill that lets an agent show its work on the user's Mac: it acts in real apps, says what it is doing and explains why, on a HUD that floats over whatever app is in front.

## Language

The headword is the one name of a thing, everywhere: in the code, on the screen, in the settings and the help texts, for VoiceOver, in the journal, in what `dw` prints, in the documents and when you write to the user. Write it in English also in a Japanese sentence: `Mirror を表示／隠す`.

`_Label_` is what a button or a line says, which is no name: the words on it, or its help text when it shows a symbol alone. A name inside it is the headword too.
`_Avoid_` lists other names, also those that the screen had until issue 382.

### Runs

**Session**:
The Claude Code session that owns a walkthrough. It runs in Terminal. The HUD shows its progress on the desktop.
_Avoid_: the process, the engine, the real one

**Walkthrough**:
One guided tour of a piece of work, performed by a Session's agent for one user, from its start to a pause or its end.
_Avoid_: demo, tour

**Programming Walkthrough**:
A Walkthrough about code: what a program does, a pull request, a debugger, a language, a framework. It explains with Annotations like any other, and it alone may ask the user whether a Note shows beside the code too (`dw ask --note`). A yes lasts until the Walkthrough ends.
_Avoid_: code mode, code tour

**Diff Walkthrough**:
A Walkthrough of one pull request: the agent uses the app, and beside it the user sees the diff of each file the current action uses, with a count of the files shown so far.
_Avoid_: PR tour, diff review (nobody approves a file in it)

**Demonstration**:
The part of a Walkthrough when the agent drives the Mac. It starts with `dw act`, which asks nobody, shows the Screen border and brings the windows it names to the front before the agent acts, and ends with `dw act --end`, an interruption, a wait or the end of the turn.
_Avoid_: 実演

**Prepared step**:
A Note, an Explainer page or a Pause the agent prepared while the user reads, which 次へ on the Next dialog starts without a new turn (`dw wait-user --next … --then note|explain|pause …`, or `dw wait-user --wait … --then …` on the Next dialog that stays open after a message). It leaves focus where it is, keeps 停止 on the Status bar until it ends, and gives way to Stop, typing, a message or a new Dialog.

**Record**:
What a Walkthrough leaves behind so that it can be resumed or repeated: its pages, its journal and its handbook.

**Handout**:
One file made from a Record's pages, in the Explainer's order and look but without the HUD's controls, for people who did not watch the Walkthrough.
_Avoid_: exported explainer, shared explainer (the Explainer is the panel on screen)

### Surfaces

**HUD**:
Everything the skill shows on screen over the user's apps.

**Status bar**:
The line that says what the agent is doing right now, with the buttons of the other surfaces.
_Avoid_: toolbar, ステータスバー, バー

**Flash**:
The short light of the whole Status bar when its words change. After a change of state it has that state's colour (red after a stop), and the slider for its strength leaves that one as it is.
_Avoid_: フラッシュ

**Annotation**:
A few words in a rounded block beside what they are about, written one character at a time, with a line to it and the Guide pointer on it. It moves with its target and leaves with it, takes no clicks or keys, and needs no Demonstration. A Walkthrough explains with Annotations while their switch in the Settings card is on; the Explainer and a Note come on top while the user has them on.
_Avoid_: label, tooltip, callout, bubble, 注釈

**Guide pointer**:
The HUD's own arrow that goes to an Annotation's target. It never clicks, and the user's pointer stays where it is.
_Avoid_: fork cursor, fake cursor

**Caption**:
One sentence in an orange frame beside a Demonstration target. A Caption takes no clicks or keys.

**Dimming**:
The dark layer over the screen while a Dialog or a Note is about something on it. Only that thing (a place in an app, or the Explainer for a Dialog about its page), the Dialog, the Note with its Code preview, the Status bar and a Mirror in use stay lit.
_Avoid_: spotlight, overlay, 暗さ, ほかを暗くする

**Explainer**:
The panel of numbered pages that carry the reasoning, while its switch in the Settings card is on. One of them is an Explainer page, `Explainer のページ 3` in a Japanese sentence.
_Avoid_: 解説パネル, 解説

**Reading mark**:
What the user leaves on a block of a page (読んだ) or on a Note (理解した) to say that they read it.
_Avoid_: checkmark, done mark, 読んだ印

**Explain button**:
Explain, beside what the reader selected on an Explainer page: a text, or the nodes and arrows of a diagram under a dragged area. A press asks the agent for a Stacked page about just that.

**Stacked page**:
An Explainer page about one thing of another page (`dw explain --over`), laid over the page on screen. Closing it shows that page as the reader left it. Paging passes over it, the Record keeps it with what it explains, and a Handout leaves it out.
_Avoid_: popup, modal, Note (a Note stands beside its target)

**Diff page**:
The Explainer page of one action in a Diff Walkthrough: what the action does, the files it uses, the diff of one of them and how many of the pull request's files the user has seen so far.
_Avoid_: diff panel (the Explainer is the panel), diff viewer

**Note**:
A short explanation shown beside the thing it explains, only while its switch in the Settings card is on; it is off as installed. A link on a name or file range can show a Code preview. A Note that answers a question stays until the user closes it; the Notes on screen are the rows of one panel, one of them open, the others folded to their headers.
_Avoid_: popup, tooltip, banner, 説明バナー (its name on screen until issue 382), メモ (until issue 354)

**Stepper**:
The list at the top of a Note that is one step of a run: the steps explained so far in the order the code runs, the current one highlighted, the planned ones still to come. A press on an earlier step shows that step's text again.
_Avoid_: breadcrumb, progress bar, timeline, ステップ (that is one step of the Run)

**Run** (of steps):
The steps of one section, explained in the order the code runs (a Call Stack, a debugger chapter). `dw note --step` adds a step; `dw step` starts a new run.
_Avoid_: sequence, flow, chain

**Code link**:
A link to a file of a GitHub repository at a commit, a tag or a branch, `https://github.com/<owner>/<repo>/blob/<commit, tag or branch>/<path>#L<from>-L<to>`, on an Explainer page or in a Note. The manual asks for a commit's full SHA, and asks the agent to write every class, method, function and file such a text names as one (a class, method or function links to its declaration, its `class` or `function` line; a file to the file); `dw` names each one the text leaves as plain inline code though the repository declares it. Hover shows its Code preview. A click opens the file in the first running editor, at any moment: also when the Code preview shows a notice, or none is open. The file comes from the `--local` pair when the link has one, else from the checkout of the repository whose branch has the link's commit (a worktree or the clone, as `dw` listed them), else from the clone. With no such file, with no supported editor running or with the Code preview setting off, the click opens GitHub.
_Avoid_: GitHub link, source link

**Code preview**:
The code a Code link on an Explainer page or in a Note points at. The panel opens beside the page or Note on hover and stays once pinned. A drag of an edge or a corner resizes it and pins it; the next previews open at that size. The header copies the code. Buttons below the code open the local file in a running editor. A click on the Code link opens it in the first of them. A preview with no code to show says what a click opens.
_Avoid_: popup, tooltip, peek, hover card, コード表示, コード

**Values**:
Concrete variable values shown inline at the end of code rows in an Explainer code block, a Code preview, or a Handout (authored in a ` ```values ` fence with `source: run | test | example`), stripped from copy and text selection.
_Avoid_: inline comments, fake values, sample data

**Dialog**:
The surface that asks the user one short thing and offers its answers (`dw ask`, `dw wait-user`). It holds no text to read and has no switch: without an answer the agent could not go on.
_Avoid_: Prompt card (its name until issue 354), card, banner, prompt (that word is the user's message, below), ダイアログ, 確認の枠, 確認

**Next dialog**:
The Dialog that waits until the user goes on: 次へ alone, in `dw`'s own words (`dw wait-user --next`). Beside a page or a Note it offers 読んでいます too. The user asks a question in the Mirror's Input box, and the Dialog stays open.
_Avoid_: reading card (its name until issue 354)

**Delivery line**:
The words that say that a press or a Prompt is on its way, and then that it arrived. The Status bar shows them for both, the Mirror under each Prompt from the Input box, and the Explainer at its foot for a press on Explain.
_Label_: 送信中…, 届きました

**Mirror**:
The surface that redraws the Session's conversation the way Claude Code's terminal draws it, and takes the user's Prompts.
_Avoid_: copy, clone, chat window, ミラー

**Key display**:
The keys the agent sends, drawn large in a corner of the screen for a few seconds.
_Avoid_: keycast (that is the command and the file), key logger (it never reads the user's keyboard), キー表示

**Settings card**:
The card with the HUD's options. The Settings button of the Status bar opens it.
_Avoid_: settings panel, settings window, preferences, 設定

**Menu bar item**:
The icon in the macOS menu bar with the HUD's state and controls in its menu. It is off until the user turns it on in the Settings card.
_Avoid_: menu bar icon, status item (that is AppKit's name), 状態アイコン

**About window**:
The standard macOS window with the HUD's icon, the version of the plugin it belongs to and the build of its program. The Settings card and the Menu bar item open it.
_Avoid_: version dialog, info panel, HUD について

**UI term label**:
The small dark label beside a pointer that rests on the HUD: the name this glossary gives the part under it, and what a press there does. It comes while the setting `show UI term on hover` is on.
_Avoid_: tooltip (that is macOS's, which says only what a press does)

**Screen border**:
The glowing line around the screen while the agent operates the Mac. Without the Acting label and the Stop button it is a sample: the user is moving a slider of its settings.
_Avoid_: frame, green line, 枠

**Acting label**:
The words on the Status bar, beside the Stop button, that say the agent is operating the Mac.
_Avoid_: spinner, shimmer (that is how it is drawn), ラベル

**Preparing label**:
The Acting label reads `Claude preparing` between two stretches of a walkthrough, followed by the Stop shortcut while it is on (`（⌃⌥⌘S で停止）`). The user has the Mac while Claude prepares the next step. The Screen border and Stop button are hidden.
_Avoid_: spinner, loading

**Stop button**:
The red button at the end of the Status bar while the agent operates the Mac or a Prepared step runs. A press stops the agent; the button then reads 解除, and a press on that takes the stop away. The stopped work goes on when the user sends a Prompt, not by itself.
_Label_: 停止, 解除

**State badge**:
The icon and words that stand in the Stop button's place the rest of the time and say what the Session does: 考え中, 待機中 and the like.

**Navigation**:
What a surface shows, in each of its states, about where the user is (its Place) and what they can do next (its Next move). `references/hud.md` lists them in one table for each of eleven surfaces.

### Parts of the surfaces

A part is named with its surface before it: the Close button of the Mirror. The same kind of part has one name on every surface.

**Grip**:
The place marked `⠿`, or the header around it, that moves its surface with a drag.
_Avoid_: drag handle

**Resize handle**:
An edge or a corner of a surface that a drag resizes it by.

**Close button**:
The `×` that takes its surface away.

**Zoom buttons**:
`−` and `＋` with the percentage between them, for the text size of the Mirror or the Explainer.
_Label_: 文字を小さく, 文字を大きく

**Copy button**:
The button that copies the code or the text it stands beside.

**Sentence**:
The words on the Status bar that say what the agent is doing.

**Sentence icon**:
The symbol before the Sentence while it says something of the HUD's own: a Stop, typing, a press on its way.
_Avoid_: status icon

**Answer buttons**:
The two buttons after the Sentence that say how far an Answer is and open it.
_Label_: 質問の Answer を準備中, Answer が届きました; 準備中, Answer where they have less room

**Whole line button**:
The `⌄` after a Sentence that did not fit. A press opens the Whole line.
_Label_: 全文を表示

**Dialog button**:
The button with the hand icon on the Status bar. It shows and hides the Dialog, and carries a dot while the Dialog waits out of sight.
_Label_: Dialog を表示／隠す
_Avoid_: hand button

**Explainer button**:
The book on the Status bar that shows and hides the Explainer.
_Label_: Explainer を表示／隠す
_Avoid_: book button, Explain button (that one is on a page)

**Mirror button**:
The speech bubbles on the Status bar that show and hide the Mirror. It carries a dot while a Draft waits.
_Label_: Mirror を表示／隠す
_Avoid_: chat button

**Settings button**:
The sliders on the Status bar that open the Settings card.
_Label_: Settings card を表示／隠す

**Compact acting mark**:
The small blue mark that stands in for the Acting label on a narrow Status bar or under the notch.
_Avoid_: compact blue mark, ownership mark

**Page list button**:
The button in the Explainer's header that lists its pages.
_Label_: ページの一覧

**Previous page button**, **Next page button**:
`‹` and `›` in the Explainer's header.
_Label_: 前のページ, 次のページ

**Back button**:
`‹ … に戻る` over a Stacked page. It goes back to the page under it.

**Read count**:
How many Blocks of the page are read, in the Explainer's header: `✓ 4/9`.
_Avoid_: chip, badge

**Progress line**:
The line under the Explainer's header that fills as the page is read.

**Block**:
One paragraph, list, code, table, quote or diagram of an Explainer page: what one Reading mark stands on.
_Avoid_: まとまり

**Reading frame**:
The frame around the Block the reader is at.
_Avoid_: 読んでいる場所の枠

**Read button**:
The button at the Reading frame that marks its Block and moves the frame to the next one.
_Label_: 読んだ ▼, 先へ ▼ on a Block that is read

**Reading rail**:
The column of dots beside an Explainer page, one for each Block, with the read ones filled.

**Note header**:
The top row of a Note: its title, its lines of code and its Close button. It is the Note's Grip, and a press on a folded one opens that Note.

**Understood button**:
The button at the foot of a Note that leaves its Reading mark.
_Label_: 理解した

**More line**:
The line at the foot of a Note whose text goes on below.
_Label_: ↓ 続きがあります

**Path button**:
The file's path in the header of a Code preview. A press opens the file on GitHub.

**Lines button**:
The lines of the Code link in the header of a Code preview. A press scrolls back to them.
_Label_: リンクの行に戻る

**Pin button**:
The pin of a Code preview: pinned, the preview stays when the pointer leaves.
_Label_: Code preview をピン留め, ピン留めを外す

**Editor buttons**:
The icons of the running editors under the code of a Code preview. A press opens the file in that editor.
_Avoid_: editor icons

**OK button**, **No button**:
The two answers of a Dialog. The agent writes their words; the OK button of a Next dialog reads 次へ, and it has no No button.

**Feedback buttons**:
The small buttons of a Dialog that tell the agent something and leave it open.
_Label_: 読んでいます (on a Next dialog)

**Answer line**:
The line of a Dialog that says how far the Answer to a question is, and opens it.

**Mirror state**:
The words in the Mirror's header that say whether the Session works or waits.
_Label_: ● 作業中, ○ 待機中（メッセージ待ち）, （Bridge 未接続）; ○ 待機中, Bridge 未接続 on a narrow Mirror

**New rows button**:
The button over the Transcript when Rows came below what the user reads.
_Label_: ↓ 新しい行

**Answer controls**:
The row at the top of the Answers area: which Answer, how many are unread, and the buttons that page, widen and close it.

**Footer**:
The last line of the Mirror's page, as the terminal draws it: the permission mode, the key hints and the modes of the Session.

**Height grip**:
The strip over the Input box that makes it taller or lower.

**Key hints**:
The row under the text of the Input box that names its keys and says what happened to a Prompt.

**Send button**:
The button of the Input box that sends the Prompt.
_Label_: 送信 ⏎

**Setting row**:
One option of the Settings card with its control.

**Clear banner**:
The strip across a page or a Note when its last Reading mark is made.
_Avoid_: toast, クリアの帯

**Achievement**:
The pill that opens under the Status bar at a point worth marking: the first Block read, half a page, a whole page, the first Note.
_Avoid_: toast, 実績

### Debugging

**Debug session**:
One debugger session of an IDE that `dw debug attach` started, on one program (a page's JavaScript, a PHP listener). The agent names it (`fe`, `be`).

**Pause**:
One halt of a Debug session at a breakpoint, shown at once on three surfaces: the IDE at the paused line, the browser as it looks at that moment, and a Note that says what the line does with the values it holds.
_Avoid_: stop (that is the Stop button), scene, tour stop

**Debug browser**:
The Chrome window the debugged page is in: the one PhpStorm opens itself for its page session, on a profile of the IDE's and with a debugging port.
_Avoid_: the user's browser (it is never theirs)

**Hold limit**:
The longest a Debug session may stay paused before something upstream gives up (a reverse proxy's read timeout). The agent states it at `dw debug attach`.

### Layouts

**Layout**:
A named arrangement of the HUD's surfaces on the screen, chosen in the Settings card's `Layout` section. The names are the owner's and are shown as written.
_Avoid_: preset, レイアウト; `dw layout` is an older command that puts two app windows side by side, not a Layout

**Default Layout**:
The Layout with the Status bar directly under the macOS menu bar, across the whole screen and about as high as the menu bar (24 to 44 pt), and every other surface clear of it. A HUD applies it once by itself at its first launch, and whenever it is chosen. `解除（前の配置に戻す）`, under it in the same menu, turns it off: the surfaces go back where they were before it was applied.
_Avoid_: top bar, menu bar mode

### Inside the Mirror

**Transcript**:
The Session's conversation as an ordered list of Rows.
_Avoid_: 会話

**Row**:
One unit of the Transcript as the terminal draws it. There are eight kinds: **Prompt row**, **Reply row** (a block of the agent's reply), **Tool row** (a tool call with its result), **Tool group row** (calls drawn as one), **Command output row**, **Turn duration row**, **Notice row** and **Log row**.
_Avoid_: entry, message, line

**Spinner line**:
The line that shows, while a turn runs, that the agent works, for how long and how much it has written.
_Avoid_: working line, status line (that is the user's own line under the Input box)

**Answer**:
A Prompt, later Prompts in the same exchange and the text the agent writes after reading them, up to the Yield.
_Avoid_: 回答

**Yield**:
The start of a foreground wait for the user or the end of the turn. This ends the current Answer. Background waits leave it open.

**Answers area**:
The part of the Mirror between the Transcript and the Input box that keeps the last five Answers.
_Avoid_: 回答欄

**Whole line**:
The complete text of a Status bar line the user opens when its sentence did not fit.

**Side question**:
A question the user asks beside the work. A copy of the conversation answers it at once, while the main conversation goes on: it ends no Demonstration and never stands in the inbox.
_Avoid_: fork question, quick question, すぐ質問

**Side answer**:
What the copy says to a Side question, drawn as Annotations beside what it is about. The last five stand folded in the Mirror, and the main conversation is told question and answer.
_Avoid_: Answer (that is the main conversation's)

**List of elements**:
What a Side question says of the window in front: its elements and menu items, each with a ref (`@e10`, `@m4`) that the answer can point at. What stands in a text field is not in it.
_Avoid_: snapshot (agent-desktop's), element tree

**Question field**:
The small field at the pointer that takes a Side question. `右⇧右⌘` opens and closes it.

**Spoken question**:
A Side question the user says instead of writing. Its words stand at the pointer, grey until the user has said no more for a second, or lets the held keys go. Words that were not meant for the walkthrough leave nothing, and an answer on the screen stays.
_Avoid_: voice command, dictation (that is speech into the Input box), 声で質問する, 声の質問

**Microphone**:
The button in the Status bar, left of the Mirror's, that shows whether the HUD listens, and mutes it. `⌃⌥⌘V` does the same.

**Input box**:
The place in the Mirror where the user writes a Prompt: a text view of the HUD's own at the Mirror's foot, under the conversation, with a row that names its keys and a send button.
_Avoid_: message box, text box, prompt box, 入力欄

**Prompt**:
What the user sends to the Session to start or steer a turn.
_Avoid_: message (every Row is a message of some kind)

**Draft**:
Text in the Input box that has not been sent. It is kept on disk and is there again after a restart of the HUD. While the box has the keyboard, and for 30 s after a Draft lost it, the agent's screen steps wait (`typing`); after that the Mirror's button carries a dot. A Draft restored at a start holds nothing back.
_Avoid_: unsent message, pending input (that is a press on its way to the Session), 書きかけ, 下書き

### Machinery

**Bridge**:
The connection between a Session and the HUD. `hooks/register.ts` tells the HUD what the Session shows, sends the user's input to the Session and updates `bridge/tool-running` and `state.json` (`tools: true`) so the Status bar distinguishes thinking from running a tool.
_Avoid_: mod, hooks (those are how it is built)

**Rule file**:
A file whose text a walkthrough's agent must have: `SKILL.md`, the guides under `references/` that `scripts/rules` lists, the user's private notes and the `agent-desktop` and `agent-desktop-macos` skills.
_Avoid_: reference (a guide is one kind of Rule file), doc

**Rules message**:
The one message in which the Bridge hands every Rule file to the agent, whole: right after a start (`dw go`, `dw start` or `dw resume`) in a conversation that does not hold them yet, and again when the conversation lost them (`hooks/rules.ts`). A Rule file that cannot be read is named in it as missing.
_Avoid_: context injection, system prompt (it is a message of the conversation)

**Hand-over**:
The Bridge putting the Rules message into the Session's conversation; `bridge/rules.json` records the last one.
_Avoid_: handoff (a Handout is something else), load, read

**Checked release**:
The Claude Code release whose terminal the Mirror's drawing was last compared with.
