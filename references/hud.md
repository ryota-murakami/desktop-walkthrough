# The HUD: what the user sees and can do

For when the user asks about the HUD, when something on it is missing or out of place, and before you tell them where to look or what to press.

## Surfaces

| Surface | It says | You drive it with | The user can |
| --- | --- | --- | --- |
| Status bar | what you are doing right now, in one line | The Dialog's question takes priority over narration. Otherwise the latest `$DW step` or `$DW say` shows for 120 seconds, then the section flow replaces it if present. Without a flow the sentence stays with its age mark | drag it (within 12 pt of the top of the screen it sticks to the top, over the menu bar), resize it, put it under the menu bar with Default Layout (Settings card → Layout) and take it out again with `解除（前の配置に戻す）` in the same menu. A click beside its buttons goes to the app under it; where the bar lies over the menu bar it stays with the bar, and no menu behind it opens |
| Acting label, Stop button, State badge and Screen border | whose turn the Mac is (see below) | `$DW act "<what to show>"` with the screen it needs (see below), and `$DW act --end` | press stop |
| Explainer | the reasoning: numbered pages of Markdown, code and diagrams, while the user has Explainer ON (Settings card → 説明, ON as installed) | `$DW explain` | page back, zoom, copy selection (Command-C), mark blocks read, raise via Explainer button; select a text, or drag over a part of a diagram, and press Explain beside it |
| Stacked page (an Explainer page) | what the user selected on a page, explained: it lies over the page they read and begins with 選んだ所. Until it comes, the button and the panel's foot say `送信中…`, then `説明を書いています…` | `$DW explain - --over <page>.<selection>`, as the message names it | close it with `‹ … に戻る` or the panel's cross and be where they were; select something on it and press Explain again; open it again from the list (`↳`) |
| Diff page (an Explainer page) | one action of a Diff Walkthrough: how many of the pull request's files were shown, what the action does, its files, and the diff of one of them, up to 400 lines. The files come out by the clock; a page opened later shows its end | `$DW diff show <n>` | press a file that is out to see its diff again (the count goes on), open the file by its path, open the Diff on GitHub |
| Note | only while the user has it ON (Settings card → 説明, OFF as installed): a few sentences, a short list or a snippet, in Markdown, beside the thing they explain, with the lines of code it is about (`L53-59`, 「未確認」 when the IDE did not read them back). The manual asks the agent to write every class, method, function and file it names as a code link (`$DW note` and `$DW explain` name the ones a text leaves as plain inline code): hover one for its Code preview, click it to open its file in an editor (the Code preview row says when). The anchor is the element's bounds, or a rectangle read from a screenshot, in points from the top-left. The Note panel prefers a side with room. If no side fits its minimum size, it can overlap the selection to stay on screen. Answers shown with `--keep` stay, as rows of the same panel: the newest open, the others folded to their headers; a note shown with `--step` has a Stepper above its text (the steps of the run so far in running order, the current one highlighted, the planned ones to come) | `$DW note`, `$DW note --keep`, `--code`, `--step` | drag by a header, press a folded header to open that note in its place, copy, click a code link to open its file in the editor (see Code preview), press 理解した or × (closes that note alone; the newest left opens); on a Stepper, press an earlier step to read it again and 現在のステップ N に戻る to come back (理解した is for the Note's own step only: the step the Note was written for, which after `--replace` is not the current one) |
| Code preview | linked code beside the Explainer or Note. Buttons below the code show the running editors, last used first, when the file exists locally: in the checkout whose branch has the link's commit (a worktree or the clone, as long as that branch is checked out there), else in the clone. A checkout that is gone, lacks the file or holds one that cannot be read is passed over | `$DW explain` and `$DW note` read the links. For dependencies add `--local "<GitHub blob URL>" "<file>"` per file | hover a link, scroll, copy linked lines via header button, drag-select (auto-scrolls) + Command-C, pin, drag, resize by an edge or a corner, close, toggle in settings. A resize pins the preview, and the next ones open at that size, as wide as the room beside the page allows; `リセット` of `位置とサイズ` in the settings (説明) gives the computed size back. Press an Editor button to open the file at the first linked line or its unique new location. A click on the code link itself, in a page or a Note, does the same with the first editor: the one last in front, else the first of VS Code, Zed, Cursor, Devin Desktop, WebStorm, PhpStorm that runs. The icons under code are read when the preview opens and the click reads the running editors anew, so after another editor came to the front while a preview stayed open, the click opens that one and the first icon still shows the old one; under a notice the icons follow the running editors. It does so at any moment: also before a preview opens, while it shows a notice in place of the code, and just after a scroll, a page load or a new Note brought the link under the pointer. With no file on this Mac, none of those editors running or the Code preview setting off, the click opens GitHub; a notice names the one of the two that a click opens now. If the match is uncertain the Status bar warns and the editor opens at the original line. For a link to a whole file the Status bar says when the clone, on another branch, has another version of it, or when no code was kept to tell by |
| Annotation | while the user has it ON (Settings card → 説明, ON as installed): a few words beside a thing, written one character at a time, and the Guide pointer, an arrow of the HUD's own, on it | `$DW annotate` ([below](#annotation)), without a Demonstration too | read; click and type through it. A click in the app of the target takes one that was read away |
| Caption | one sentence beside the cell or button, in an orange frame | `$DW say --near X,Y,W,H "<one sentence>"` during a Demonstration | click and type through it. It has no buttons |
| Dimming | which place on the screen a Dialog or a Note explains: that place, the Dialog, the Note with its Code preview and the Status bar are lit, and the Mirror while the user works in it or an Answer is due; the rest is dark, the Explainer too unless its page is what is explained | `--anchor X,Y,W,H` of `$DW note`, `$DW ask` and `$DW wait-user`, or `$DW note --code`; nothing for a Dialog about the page you showed last | click or scroll through it. A click in an app, or a scroll over the app's window explained, lights the screen until the next explanation; in a lit page the user clicks and scrolls and it stays dark. Switch `説明中の Dimming` and `Dimming の強さ` in the settings (説明) |
| Dialog | one short question and its answers, with feedback buttons when you gave some; never a text to read. The text has one line of at most 60 full-width characters (`dw` refuses more with 2) and always shows whole, on two lines when it is wide. A Next dialog has 次へ alone and words of `dw`'s own: `Explainer のページ 3 を読み終えたら`, `Stepper 3/5「RuleC」`, else `続けますか`; beside a page or a Note it has 読んでいます too. It has no switch | `$DW ask`, `$DW wait-user` | answer, give feedback, park at screen edge (click strip or Dialog button to open), tuck behind explainer (click explainer), toggle or summon to current desktop with Dialog button, answer one out of sight with the buttons of its notification |
| Delivery line | that a press is on its way, then that it arrived | nothing: your first action after a press completes it | |
| Key display | the keys you send, large at the bottom-left corner of the screen for a few seconds (⌘V, ⇧↓ ×3) | `$DW press`; `$DW keycast` for a key sent another way | switch it off in the settings |
| Mirror | the conversation (Claude Code TUI redraw) with the Input box under it | nothing: the bridge fills it | write to you (Return sends, Shift+Return breaks the line); Esc in the empty box returns the keyboard when no turn runs. Otherwise it stops your turn. Esc on text marks it (`もう一度 Esc で消去`), a second Esc clears it and Command-Z brings it back |
| UI term label | the name of the part of the HUD under a pointer that rests, as `GLOSSARY.md` has it (`Status bar › Explainer button`), and what a press there does | nothing | switch it on with `show UI term on hover` (Settings card → 全般, off as installed), rest the pointer on a part for 0.3 s, and call the part by that name. It takes no click, and it shows during a Demonstration too |
| Answers area | the last five Answers in the Mirror, each whole, with links and delivery state | reply in text before the next foreground wait | open an Answer, scroll through it, follow links, close it and undo for six seconds |

## The switches of the Explainer, the Note and the Annotation

The user switches the three in the settings, at any moment. The HUD follows at once: a surface that goes OFF leaves the screen with its Code previews and its dark layer, and comes back with ON as the user left it (one they had closed stays closed). The Explainer button is on the bar while the Explainer is ON.

`$DW go` prints them (`surfaces: Explainer ON, Note OFF, Annotation ON`). After a change the next `$DW` says it once: `settings: Note ON (the user switched it)`. While a surface is OFF its commands show nothing and end with 78, also when it goes OFF during their wait; the line says what was saved, or how many Annotations were shown, and where to write instead. `$DW annotate --clear`, `$DW note --clear`, `$DW explain --progress`, `--hide`, `--back`, `--clear`, `--clear-code` and `--rebuild` work all the same. `$DW debug show` and `$DW pause` show the Pause on what is ON.

`$DW ask --note`, for a Programming Walkthrough, asks `コードの横に Note も出しますか`. At 出す the HUD moves the switch of the Note to ON and back to OFF when the walkthrough ends, unless the user has moved it since. A Note opens past the words of an Annotation beside the same lines, so that both can be read: write the words first, then show the Note. A user who switches the Note ON while no turn runs is heard at once: the message `[HUD] Settings card の「Note」を ON にしました` arrives.

The switch of the Annotations is for the words of `$DW annotate`: they go at once with the Guide pointer, and do not come back with ON. A Side answer, which the user asked for, shows all the same.

A Dialog, Captions and the Status bar have no switch here.

## Annotation

`$DW annotate --near 210,350,84,26 "この列で並べ替えます"` puts a few words beside a place and the Guide pointer on it. Several places in one call, in the order they are read:

```
$DW annotate --in w-1928 - <<'EOF'
@"Split Editor Right"
エディターを左右に分けるボタンです。
右側に同じファイルが開きます

@p2.b3
このブロックが、いまの説明です
EOF
```

| Target line | What it names |
| --- | --- |
| `@"Split Editor Right"` | an element by its accessibility name (title, description or help; for text the text), in the window of `--in`, else the frontmost one. The first one in view; `@"Close"[2]` the second |
| `@210,350,84,26` | a rectangle in screen points from the top left |
| `@p2.b3` | block 3 of Explainer page 2: its paragraphs, lists, code, tables, quotes and diagrams counted from 1, headings not. The HUD turns to the page, opens the Explainer when it is closed, and scrolls there |
| `@x1190,505` | a pixel of the picture of `$DW shot`, given with `--shot <png>` in place of `--in` |

- 1 to 12 Annotations, 1 to 4 lines each, 28 full-width characters a line. Words before the first target line stand without a place.
- It takes no focus and needs no Demonstration. Outside one no other app is scrolled: a target out of view is named and left out. Inside one the HUD scrolls it to the middle; in a browser the pointer goes there for a quarter of a second and comes back.
- It ends when the last words were read: `0`, or `1` with each target it could not show, the reason (not found, out of view, no free place, something lies over it, it left the screen) and names like it. Correct those and call it again with them alone. With `its app does not say yet what is on its page` the name may well be right: a browser that has just started needs some seconds. Call it again with the same name. `--no-wait` comes back once the first one is there.
- At most three stand at a time. Their words leave the other places of the call free where there is room, so give the names of a list in one call. Each goes along with its target, hides while another window covers it, and leaves with it. `$DW annotate --clear`, `$DW step`, `$DW act`, Stop and hiding the HUD take them away.
- Settings card → 説明: `Annotation`, `Annotation の文字サイズ`, `Annotation を黒地にする`. The last two are for Side answers too.

## Caption

In a Demonstration, read the element's current bounds in screen points from the top left. Run `$DW say --near 210,350,84,26 "この列で金額順に並べ替えます"` and wait for success before clicking that cell. The Status bar keeps its one line. The Caption shows just the sentence (up to 70 characters). It stays there through the action. Use fresh bounds and another `--near` for the next target. If the Caption cannot fit, check the target and shorten the sentence before retrying. Plain `$DW say` and the end of the Demonstration clear it.

## Text that is written out

With `文を1文字ずつ表示` on (Settings card → 説明, off as installed) a new Explainer page, a new Note and a Caption come in one character at a time, 73 a second. Everything has its final place from the start. A click, a key, a scroll or the pointer on a code link shows the rest of a page or Note at once. A page shown again, corrected with `--page N` or brought with `--back` is whole, and so is a Diff page. `$DW say --near` comes back when the last character is there, up to a second later.

## Dimming

A Note or a Dialog that knows its place on the screen keeps that place lit and the rest dark, so that the user need not look for it. Give the place each time: `--anchor X,Y,W,H` in screen points from the top left, or `$DW note --code`. Of a Dialog and a Note with a place each, the one that came last is lit; a Dialog beside a Note needs none. Without a place nothing is dark, and `$DW note` says so in one line. `--no-anchor` says that the text is about nothing on the screen.

The lit place follows its window. Dimming goes while that window is resized, covered at the target's middle, minimized or on another Space, while you act, during Stop and while the HUD is hidden. A scroll with the keys inside the window is not noticed: after one, show the Note again. `$DW shot` captures the window without the dark layer.

A Next dialog for a page (`$DW wait-user --next`) lights the Explainer wherever it is and whatever its size, with nothing passed. It is for the page when the page is what you showed last: no Note with a place since (also one the user has closed), no other Note that is still open, no `$DW explain --back` or `--hide`, no demonstration. After these `$DW explain --show` makes the page the last again; an open Note goes first until `$DW note --clear`. The user reads, clicks and scrolls in the page and the screen stays dark. A click or a scroll in an app, or ⌘Tab to one, lights it until the next Dialog. After 次へ it stays dark while a prepared page takes the place of the one before, until the Dialog for that page comes. A Stacked page over that page is lit with it, and closing it changes nothing.

The same Dialog brings the Explainer in front of the app that covers it, once, also with Dimming switched off. No app moves, and the keyboard, the pointer and the Space stay the user's. It waits, and the dark with it, until the user has not typed, clicked or scrolled for two seconds, and while the user is on another Space. A page the user closed stays closed. After a question from the Mirror the page stays in front of the app that gets the keyboard back, and the Mirror stays lit while an Answer is on its way or unread, and from a click in it until the next Dialog.

## Questions beside the work

`右⇧右⌘` (Settings card → 全般 → `Side question`) opens the **Question field** at the pointer, and `⌘Return` in the Mirror's Input box sends its text the same way. A copy of this conversation answers on the screen in about a second; it can read files and change nothing. It sees the elements and menus of the window in front, so "where is that?" gets the Guide pointer on the place and a few words, without a Demonstration. The last five stand as `Side answer` in the Mirror. While the user writes, `$DW` holds each command that acts, then goes on by itself. An action of `$DW ad` that names no window (`--window-id`) and no element (`@e5`) sends nothing after such a wait, or after a wait for another `$DW` that acts, and ends with 75, as the focus may be somewhere else: look at the screen, then run it again.

The user can also speak a question (Settings card → 全般 → `Spoken question`). `次` spoken beside a Next dialog presses 次へ, and `$DW wait-user` returns as for a press by hand. A voice presses no other button and lifts no Stop.

## Questions from the Mirror

The wait of a Next dialog stays open until the user sends a Prompt. A sent Prompt appears in the Transcript at once. The Answer stays just above the Input box while the Transcript scrolls.

In Claude Code the Answer groups Prompts and replies until you wait for the user in the foreground or end the turn. Background waits leave it open. The bar and the Dialog show progress. When the Answer is ready, Answer が届きました opens it on this Space without moving the keyboard. A new Prompt leaves unread Answers alone. A press inside an Answer reads it. If the Bridge could not deliver a Prompt, もう一度送る retries it. Input box に戻す puts a Prompt with no reply back into the Input box.

A long Status bar line gives space to its sentence first. When the sentence ends in an ellipsis, hover over or press 全文を表示 to read the Whole line. On a bar that runs past the display notch, an Answer button or 全文を表示 that would lie under the notch stands left of it, and the sentence ends before it.

`ノッチの外では、ノッチに合わせず文を表示` (Settings card → Status bar, on by default) acts on a sentence clear of the display notch, as in Default Layout. On, the sentence uses the full width, and a window that hangs from the notch can hide part of it. Off, the sentence leaves a gap for that window, unless less than 160 pt would stay free on both sides of the window. A sentence that crosses the notch leaves the gap either way.

## Spaces and visibility

Only the status bar and screen border show on every Space; other surfaces stay on the Space where they opened. The Explainer button and the Mirror button summon the Explainer and the Mirror here. The Dialog follows the open note or page (or current Space if none); the Dialog button lights while the Dialog is visible and shows a dot while it waits out of sight (another Space, behind the explainer, or put away).

## Whose turn the Mac is

`dw act` starts a demonstration at once, with nothing for the user to press. Its text goes on the Status bar, and an open Dialog goes away. While the user writes in the Input box or the Question field it waits, 100 s at most (75). A message they send meanwhile ends it (75): read that first. The bar shows `Claude using Mac` beside 停止 and a blue border surrounds the screen. A Compact acting mark stands in on a narrow bar or under the notch. If the HUD cannot show the controls and the border, the demonstration cannot start: a HUD that the user has hidden ends `dw act` with 1 and the keys that bring it back.

`dw act` names the screen the first action needs: `--left <w-ID> --right <w-ID>`, `--left <w-ID> --right explainer` (`explainer:25` for a width in percent, else 50), `--full <w-ID>`, or `--as-is "<reason>"`. For a window that is not open it ends with 1 and changes nothing. Once the border shows, it brings the named windows to the front from behind another app, another desktop, a full screen of their own or the Dock, places them between the bar and the Dock and asks macOS which window takes a click all over each of them. Commands that act are refused until then. When a window does not come, keeps another size, or stays under another app's window, the demonstration ends with status 1 and the reason. Two windows on two desktops cannot stand side by side. The HUD's own surfaces over a window (the Mirror, a Note, an Explainer set to 常に手前) are the user's and are not told. The left window has the keyboard. The line `demonstration started` names each window with its title, as the user may have gone to another tab or file. A `note:` line names what else floats over a window all the same. The windows stay there when the demonstration ends. Outside a demonstration `dw` brings no app to the front.

`dw act --end`, a wait, hiding the HUD, Stop, a new message, typing, a turn change or 30 seconds without an action gives the Mac back. 解除 clears Stop only.

The user can make the border's light stronger with `Screen border の光の強さ` (Settings card → Status bar, 1 to 5, 1 as installed). Outside a demonstration the border shows as a sample while they move it or `Screen border の太さ`, and 2 seconds after. You do not have the Mac then: the bar shows no `Claude using Mac` and no 停止.

The user has the Mac while the agent narrates or prepares. During a step started by 次へ (`dw wait-user --next … --then …`), 停止 stays available until the step ends. The step leaves focus alone. `Claude preparing` means other work or thinking after a step in this turn. The other badges read 待機中 (waiting), スキル更新中 (editing this skill), 考え中 (thinking) and その他作業中 (other tool).

## A draft in the Mirror

The Input box keeps the Draft when it loses focus. A demonstration waits while the box has the keyboard and for 30 seconds after a Draft lost it, and starts with the Draft in place. Returning to the Input box ends it. The Status bar, pages, Notes and Dialogs remain available while the user types. A Draft left for 30 seconds or restored at launch shows a dot on the Mirror button and an invitation to return at the end of the Status bar line. The Mirror stays visible while the Input box has the keyboard. Hiding the HUD gives the keyboard back.

The Input box is the HUD's own, at the Mirror's foot (issue 98), under the page and under the feed alike. Return sends; Shift+Return, Option+Return, or a `\` right before Return break the line; a Return that confirms a conversion of the input method never sends, and neither does a Return that is held or a new line a dictation tool asks for without the key (it breaks the line). Esc on text marks all of it and a second Esc within 3 s clears it (Command-Z brings it back, also after Up showed the history); Esc in an empty box gives the keyboard back when no turn runs. Otherwise it stops your turn. Up and Down in an empty box recall the Prompts sent from it. The row under the text names the keys and says what happened: `送信しました`, `送信できませんでした · ⏎ でもう一度` (the text stays; a Prompt the Bridge could not hand to the session comes back into the empty box under the same words, and the bar says it did not arrive), `変換中 · ⏎ で確定`, `\ の直後 · ⏎ で改行 · 送信はボタン` (the caret stands right after a backslash), `下書きを復元しました`, `下書きを保存できませんでした`. What the next key does is said before a failure: a composition, the wait for the second Esc, a Return that breaks the line. A message that begins with `/` (a file's path pasted first) reaches an idle session behind `[HUD] `: the session would take the bare text for a command of its own. The box shows 3 to 12 lines by its text; the grip over it makes it taller (a double click gives the height back to the text; the height stays after a restart of the HUD, in `mirror-input-height`). In a low Mirror it gives way to the conversation down to one line, and a zoom the Mirror is too low for makes the Mirror taller, downward from its header; Default Layout, chosen or turned off, leaves it that tall. The Draft is kept in `mirror-draft.txt` in the state folder and comes back after a restart of the HUD; a Draft that came back holds nothing. While the input method composes, the file holds what is confirmed so far (the whole text from before while committed text is converted again). A Draft over 1 MB is not written (`下書きを保存できませんでした`): the file keeps the last text that fit. `dw` never changes it.

Command-V in the Input box saves a pasted picture as a PNG under `attachments/` in the state folder and inserts its path and a space. Paste or drop files to insert their paths in order, with double quotes around paths that contain spaces. The files stay where they are. Command-Z undoes the insertion in one step. If the PNG exceeds 20 MB (`画像が大きすぎます（20 MB まで）`) or the save fails (`画像を保存できませんでした`), the text stays as it was. On startup the HUD removes pictures seven days after saving or sending them, except those named in the Draft.

## Reading marks

Each block has a 読んだ ▼ button and notes have 理解した (HUD plays sounds, updates `✓ 4/9`, shows achievements and clear banners). `$DW explain --progress` prints what was marked.

## The user's controls

Enter answers a Next dialog with 次へ when `Enter キーで「次へ」を押す` is on (Settings card → Dialog, off as installed): the first key since the Dialog came, while `⏎` shows on the button. After any other key or a click in an app, Enter is that app's until the next Dialog, or until the user clicks the card's text. Other cards always need a click.

Stop (red button or ⌃⌥⌘S), mirror (⌃⌥⌘M to summon and focus), the optional menu bar item (settings), closing, and hiding (right ⌘+⌥, or the shortcut in `hud.toggleKey`) belong to the user. While a surface of the HUD has the keyboard, ⌘, opens the settings, ⌘W closes the surface in front (a Draft stays) and ⌘H hides the HUD. `About window` (Settings card → 全般, and in the menu bar item) shows the version of the HUD on the screen.

## Layouts

In Default Layout the bar stays under the menu bar. `$DW act` places the windows it names between the bar and the Dock when a demonstration starts, and `$DW stage` and `$DW layout` place them anew during one.

During a demonstration, `$DW front`, `$DW term open`, `$DW term run`, `$DW code`, `$DW note --code` and `$DW debug attach` fit the window they show between the bar and the Dock on that display. Windows already clear of both edges keep their frames. 解除 stops this adjustment and leaves app windows where they are.

The user turns Default Layout off with Settings card → Layout → `解除（前の配置に戻す）`: the bar, the Explainer, the Mirror and a Dialog they placed go back where they were before the layout was applied, the bar says `Default Layout を解除しました（Settings card → Layout）`, and `$DW act`, `$DW stage` and `$DW layout` use the whole screen again. Surfaces without a saved frame move to their defaults at the same time. If the bar says `前の配置に戻せませんでした`, fix the named file and choose 解除 again. The menu keeps it enabled until the retry succeeds.

<!-- navigation: generated -->
## Navigation

Angle brackets stand for current values. Shortcut hints disappear when the shortcut is off.

### Status bar

| State | Place | Next move |
| --- | --- | --- |
| starting | 準備中… | None — The agent proceeds without a press |
| narration | &lt;sentence> | None — The agent proceeds without a press |
| flow | &lt;section> | None — The agent proceeds without a press |
| aged | &lt;sentence> &lt;age> | None — The agent proceeds without a press |
| wholeLine | &lt;sentence> | ⌄ (全文を表示) |
| askOpen | &lt;icon> 確認待ち：&lt;question> | （HUDの &lt;ok>／&lt;no> で答えてください） |
| waitUserOpen | &lt;icon> あなたの番：&lt;step> | （終わったらHUDの「&lt;ok>」） |
| answered | ✅ 「&lt;label>」と答えました。エージェントが次を準備しています… | None — The agent proceeds without a press |
| paused | ⏸ 「&lt;label>」と答えました。エージェントは止まって待っています | bubble.left.and.text.bubble.right (Mirror を表示／隠す) |
| chatQuestion | 💬 チャットで質問しています。 | ターミナルで答えてください |
| stopped | 停止しました。Mirror の Input box からメッセージを送ると再開します | 解除 (停止を解除) |
| stopPending | 停止を送信中です。もう一度押すと再送します | 停止中… (停止を再送) |
| typing | 入力中：Enter で送信。画面操作は待機中です | Enter |
| draftWaiting | Mirror の Input box に Draft があります。画面操作は 30 秒待ちます（&lt;shortcut> で戻る） | bubble.left.and.text.bubble.right (Mirror を表示／隠す) |
| draftLeft | ・Mirror に Draft があります（&lt;shortcut>） | bubble.left.and.text.bubble.right (Mirror を表示／隠す) |
| sending | 「&lt;label>」を送信中… | None — The agent proceeds without a press |
| delivered | 「&lt;label>」が Claude Code に届きました。応答を待っています… | None — The agent proceeds without a press |
| late | 「&lt;label>」がまだ届いていません（セッションが別の処理中かもしれません。チャットも確認してください） | チャットも確認してください |
| notSent | 「&lt;label>」を送れませんでした。もう一度押してください | もう一度押してください |
| retrying | 「&lt;label>」を送れませんでした。自動で再送します | None — The HUD retries the saved answer |
| restored | 「&lt;label>」を送れませんでした。Input box に戻しました。Enter で再送 | Enter |
| keptDraft | 「&lt;label>」を送れませんでした。Draft はそのままです。履歴から再送できます | bubble.left.and.text.bubble.right (Mirror を表示／隠す) |
| dialogFailed | 「&lt;label>」を送れませんでした。Mirror から伝えてください | bubble.left.and.text.bubble.right (Mirror を表示／隠す) |
| layoutApplied | Default Layout を適用しました（Settings card → Layout） | slider.horizontal.3 (Settings card を表示／隠す) |
| layoutTurnedOff | Default Layout を解除しました（Settings card → Layout） | slider.horizontal.3 (Settings card を表示／隠す) |
| layoutRestoreFailed | 前の配置に戻せませんでした（&lt;file>）。Settings card → Layout からもう一度 解除 できます | slider.horizontal.3 (Settings card を表示／隠す) |
| noteClosedNotice | 古い Note「&lt;title>」を閉じました | None — The oldest Note has closed |
| waitingIdle | エージェントは待機中です。Mirror からメッセージを送れます（&lt;shortcut>） | bubble.left.and.text.bubble.right (Mirror を表示／隠す) |
| preparedStep | 次の手順を実行中です。停止で中断できます | 停止 (エージェントを停止) |
| performing | Claude using Mac | 停止 (エージェントを停止) |
| caption | &lt;sentence> | None — A Caption follows the Demonstration |
| preparing | Claude preparing（&lt;shortcut> で停止） | エージェントを停止 |
| compactPreparing | その他作業中 | エージェントを停止 |
| other | その他作業中 | None — The agent proceeds without a press |
| thinking | 考え中 | None — The agent proceeds without a press |
| skillUpdating | スキル更新中 | None — The agent proceeds without a press |
| waiting | 待機中 | bubble.left.and.text.bubble.right (Mirror を表示／隠す) |
| answerPreparing | 質問の Answer を準備中 | Mirror の Answers area |
| answerArrived | Answer が届きました | Mirror の Answers area |

### Explainer

| State | Place | Next move |
| --- | --- | --- |
| none | None — No content is on screen | None — No content is on screen |
| loading | &lt;page>/&lt;total> &lt;title> | 読み込み中… |
| page | &lt;page>/&lt;total> &lt;title> | chevron.right (次のページ) |
| last | &lt;page>/&lt;total> &lt;title> | chevron.left (前のページ) |
| single | 1/1 &lt;title> | 次へ |
| allRead | &lt;read>/&lt;total> | 次へ |
| renderError | この図は描けませんでした。下は元の文です | chevron.right (次のページ) |
| renderErrorLast | この図は描けませんでした。下は元の文です | xmark (Explainer を閉じる) |
| librariesMissing | 表示の部品が足りないため、文のまま表示しています | chevron.right (次のページ) |
| librariesMissingLast | 表示の部品が足りないため、文のまま表示しています | xmark (Explainer を閉じる) |
| stacked | &lt;page>/&lt;total> &lt;title> | ‹ &lt;page below> に戻る |
| selected | &lt;selection> | Explain |
| explainSending | 「&lt;selection>」を送信中… | None — The agent proceeds without a press |
| explainWriting | 「&lt;selection>」の説明を書いています… | None — The agent proceeds without a press |
| closed | None — No content is on screen | book (Explainer を表示／隠す) |
| coveredByApp | None — No content is on screen | book (Explainer を表示／隠す) |
| cleared | None — No content is on screen | None — No content is on screen |
| celebrate | &lt;Clear banner> | None — The Clear banner leaves by itself |

### Note

| State | Place | Next move |
| --- | --- | --- |
| shown | &lt;title> | 理解した |
| stepper | Stepper &lt;current>/&lt;total> | &lt;step> |
| stepperEarlier | ステップ &lt;step> を表示中 | 現在のステップ &lt;current> に戻る |
| stepperSelectionElsewhere | エディタの選択はステップ &lt;selection> のまま | &lt;step> |
| stepperFolded | Stepper &lt;current>/&lt;total> | &lt;from>〜&lt;to> を表示 (ステップ &lt;from> から &lt;to> を表示) |
| stepperExpanded | Stepper &lt;current>/&lt;total> | たたむ |
| folded | &lt;title> | chevron.right (Note を開く) |
| understood | ✓ 理解 | None — The Note is already understood |
| cut | &lt;title> | ↓ 続きがあります |
| codeLink | &lt;link> | Code preview |
| editorLocationUnconfirmed | 手元のコードと一致する位置を確認できません。リンクの &lt;line> 行目を開きます | Code preview |
| editorFileOfAnotherVersion | 手元のファイルは、リンクのコミットと内容が違います | Code preview |
| editorFileUnconfirmed | 手元のファイルが、リンクのコミットと同じ内容か確認できません | Code preview |
| codeLinkUnverified | &lt;lines> 未確認 | 理解した |

### Dialog

| State | Place | Next move |
| --- | --- | --- |
| question | &lt;question> | &lt;ok>／&lt;no> |
| userStep | &lt;step> | &lt;ok> |
| reading | &lt;question> | 次へ |
| readingStep | &lt;step> | 次へ |
| feedbackPressed | ✓ &lt;feedback> | 次へ |
| outOfSight | hand.raised | hand.raised (Dialog を表示／隠す) |
| notified | Claude からの確認 | &lt;ok> |
| timedOut | &lt;question> | &lt;ok> |
| waiterGone | &lt;question> | &lt;ok> |
| answered | None — No content is on screen | None — Delivery status moves to the Status bar |
| withdrawnByStop | None — No content is on screen | 解除 (停止を解除) |

### Mirror

| State | Place | Next move |
| --- | --- | --- |
| empty | Claude Code | Enter |
| draft | &lt;draft> | Enter |
| scrolledUp | ↓ 新しい行 | ↓ 新しい行 (新しい行へ移動) |
| working | ● 作業中 | Enter |
| waiting | ○ 待機中（メッセージ待ち） | Enter |
| notConnected | （Bridge 未接続） | None — Wait for the Bridge |
| prompt | &lt;question> | 送信中… |
| sending | 送信中… | None — The agent proceeds without a press |
| preparing | Answer を準備中 | None — The agent proceeds without a press |
| writing | Answer を書いています… | None — The agent proceeds without a press |
| there | Answer が届きました | Answers area |
| emptyAnswer | 文章での返事はありません | Input box に戻す |
| stopped | 停止しました（返事は途中までです） | Input box に戻す |
| failed | ⚠ Claude Code に渡せませんでした | もう一度送る |
| lost | Claude Code との接続が切れました。チャットを確認してください | チャットを確認してください |
| unread | ● 未読 &lt;count> | 次の Answer |
| pager | &lt;index>/&lt;count> | 前の Answer／次の Answer |
| closed | Answer を閉じました | 元に戻す |

### Code preview

| State | Place | Next move |
| --- | --- | --- |
| none | None — No content is on screen | None — No content is on screen |
| loading | 読み込み中… | &lt;path> (&lt;path>、GitHub で開く) |
| ready | &lt;path> | pin (Code preview をピン留め) |
| editor | &lt;path> | &lt;editor> (&lt;editor> で開く) |
| pinned | &lt;path> | pin.fill (ピン留めを外す) |
| notice | &lt;notice> | &lt;path> (&lt;path>、GitHub で開く) |
| loadFailed | コードを読み込めませんでした。上のパスを押すと GitHub で開きます | &lt;path> (&lt;path>、GitHub で開く) |

### Key display

| State | Place | Next move |
| --- | --- | --- |
| showing | &lt;keys> | None — The Key display fades after 2.5 s |

### Annotation

| State | Place | Next move |
| --- | --- | --- |
| writing | &lt;words beside the target> | None — The words come at 73 characters a second |
| written | &lt;words beside the target> | None — The next one follows after its reading time; a click in the target's app takes a read one away |
| noPlace | None — No free place beside the target | None — The agent is told and says it another way |

### Question field

| State | Place | Next move |
| --- | --- | --- |
| open | 質問（⏎ で送信・esc で閉じる） | ⏎ で送信、esc で閉じる |
| waits | 操作が終わるのを待っています | None — It takes the keyboard when the agent's act is over |
| sent | None — The dot stands where the field was | None — The answer is written there or beside what it is about |
| slow | 時間がかかっています | None — The answer still comes |
| looking | 確認中：&lt;what is looked up> | None — The answer still comes, and the walkthrough goes on |
| handed | メインに渡しました | None — The main conversation answers it as a Prompt |
| failed | 答えを取れませんでした。&lt;shortcut> で同じ質問が出ます | &lt;shortcut> |

### Microphone

| State | Place | Next move |
| --- | --- | --- |
| off | None — No content is on screen | Spoken question |
| listening | microphone (声を聞いています（押すと切ります）) | None — Speak: the button fills with the voice |
| resting | microphone (説明が出ている間、またはキーを押している間に聞きます) | None — It listens once something is explained or the keys are held |
| spoken | 「&lt;what was understood>」 | None — Asked after a second of quiet; esc takes it back, and saying more asks the whole |
| mutedByUser | microphone.slash (マイクを切っています（押すと聞きます）) | ⌃⌥⌘V |
| mutedByRecording | microphone.slash (ほかのアプリが録音中なので、聞いていません) | None — It listens again a second after the recording ends |
| notAllowed | microphone.slash (マイクの許可がありません（押すと System Settings を開きます）) | System Settings → Privacy & Security → Microphone |
| failed | microphone.slash (声を聞けません：&lt;reason>（押すともう一度試します）) | microphone.slash (Spoken question) |
| stopped | 停止中です。再開は Mirror の Input box から | Input box |
| notPressed | 次へを押せませんでした | 次へ |

### Menu bar item

| State | Place | Next move |
| --- | --- | --- |
| statusRow | 状態：&lt;activity> | None — Read-only menu heading |
| menu | 状態：&lt;activity> | エージェントを停止 |
| stopped | 状態：停止中 | 停止を解除 |
| hidden | 状態：&lt;activity> | HUD を表示 |
<!-- /navigation -->
