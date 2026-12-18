# The HUD: what the user sees and can do

For when the user asks about the HUD, when something on it is missing or out of place, and before you tell them where to look or what to press.

## Surfaces

| Surface | It says | You drive it with | The user can |
| --- | --- | --- | --- |
| Status bar | what you are doing right now, in one line | `$DW step`, `$DW say`; the bar shows what they said last, and a stretch of other work needs a `$DW say` of its own | drag it, resize it, put it under the menu bar with Default Layout (settings → Layout) and take it out again with `解除（前の配置に戻す）` in the same menu |
| End of the bar and screen border | whose turn the Mac is (see below) | `$DW act "<what to show>"` and `$DW act --end` | press stop |
| Explainer panel | the reasoning: numbered pages of Markdown, code and diagrams | `$DW explain` | page back, zoom, copy selection (Command-C), mark blocks read, raise via book button |
| Caption | one sentence beside the cell or button, in an orange frame | `$DW say --near X,Y,W,H "<one sentence>"` during a Demonstration | click and type through it. It has no buttons |
| Note popup | a few sentences, a short list or a snippet, in Markdown, beside the thing they explain, with the lines of code it is about (`L53-59`, 「未確認」 when the IDE did not read them back). The anchor is the element's bounds, or a rectangle read from a screenshot, in points from the top-left. The popup takes the side with room, so the selection stays readable. Answers shown with `--keep` stay, as rows of the same panel: the newest open, the others folded to their headers; a note shown with `--step` has a Stepper above its text (the steps of the run so far in running order, the current one highlighted, the planned ones to come) | `$DW note`, `$DW note --keep`, `--code`, `--step` | drag by a header, press a folded header to open that note in its place, copy, press 理解した or × (closes that note alone; the newest left opens); on a Stepper, press an earlier step to read it again and 現在のステップ N に戻る to come back (理解した is for the Note's own step only: the step the Note was written for, which after `--replace` is not the current one) |
| Code preview | the code a link to the lines points at, beside the explainer | nothing: `$DW explain` reads the code as it builds the page | hover link, scroll, copy linked lines via header button, drag-select (auto-scrolls) + Command-C, pin, drag, close, toggle in settings |
| Prompt card | a question, or a few sentences to read (the text wraps, and its height is capped at four line-heights, `lineHeight * 4` in `hud/AskPrompt.swift`, cutting the rest), its actions and feedback buttons (a reading card offers 次へ, 質問, 読んでいます and Playground) | `$DW ask`, `$DW wait-user` | answer, give feedback (Playground: off to try things in their own editor; its button keeps the time of the press), park at screen edge (click strip or hand button to open), tuck behind explainer (click explainer), toggle or summon to current desktop with hand button |
| Delivery line | that a press is on its way, then that it arrived | nothing: your first action after a press completes it | |
| Key display | the keys you send, large at the bottom-left corner of the screen for a few seconds (⌘V, ⇧↓ ×3) | `$DW press`; `$DW keycast` for a key sent another way | switch it off in the settings |
| Mirror | the conversation (Claude Code TUI redraw, or Antigravity step transcript) with the Input box under it | nothing: the bridge fills it | write to you (Return sends, Shift+Return breaks the line); Esc in the empty box after 質問 returns the keyboard, otherwise it stops your turn; Esc on text marks it (`もう一度 Esc で消去`), a second Esc clears it and Command-Z brings it back |
| Answers area | the last five Answers in the Mirror, with links and delivery state | reply in text before the next wait | open an Answer, read it, follow links, close it and undo for six seconds |

## Caption

After approval, read the element's current bounds in screen points from the top left. Run `$DW say --near 210,350,84,26 "この列で金額順に並べ替えます"` and wait for success before clicking that cell. The Status bar keeps its one line. The Caption shows just the sentence (up to 70 characters). It stays there through the action. Use fresh bounds and another `--near` for the next target. If the Caption cannot fit, check the target and shorten the sentence before retrying. Plain `$DW say` and the end of the Demonstration clear it.

## Questions from the Mirror

On a reading card, 質問 focuses the Input box. The wait stays open until the user sends the Prompt. If the chat is already in front, the card points there instead. A sent Prompt appears in the Transcript at once. The Answer stays just above the Input box while the Transcript scrolls.

In Claude Code the Answer groups the Prompts and reply text up to the next wait or turn end. The bar and card show progress. When the Answer is ready, 回答が届きました opens it on this Space without moving the keyboard. A new Prompt leaves unread Answers alone. A press inside an Answer reads it. If the Bridge could not deliver a Prompt, もう一度送る retries it. 入力欄に戻す puts a Prompt with no reply back into the Input box. On Antigravity, keep the Answer in a Note with `--keep`.

A long Status bar line gives space to its sentence first. When the sentence ends in an ellipsis, hover over or press 全文を表示 to read the Whole line.

## Spaces and visibility

Only the status bar and screen border show on every Space; other surfaces stay on the Space where they opened. Book/chat bar buttons summon explainer/mirror here. The prompt card follows the open note or page (or current Space if none); the hand button lights while the card is visible and shows a dot while it waits out of sight (another Space, behind the explainer, or put away).

## Whose turn the Mac is

The user gives one demonstration to the agent with 実演を始める on the Prompt card of `dw act`. The bar shows `<Agent> using Mac` (`Claude` or `Antigravity`) beside 停止 and a blue border surrounds each screen. A compact blue mark stands in on a narrow bar or under the notch. If the HUD cannot show the controls and the border, the demonstration cannot start. `dw act --end`, a wait, hiding the HUD, Stop, a new message, typing, a turn change or 30 seconds without an action gives the Mac back. 解除 clears Stop only.

The user has the Mac while the agent narrates or prepares. `<Agent> preparing` means other work or thinking after a step in this turn. The other badges read 待機中 (waiting), スキル更新中 (editing this skill), 考え中 (thinking) and その他作業中 (other tool).

## A draft in the Mirror

The Input box keeps the Draft when it loses focus. The user can approve a demonstration with the Draft in place. Only the live card releases the keyboard and the Draft's hold. Returning to the Input box ends permission. The Status bar, pages, Notes and Prompt cards remain available while the user types. A Draft left for 30 seconds or restored at launch shows a dot on the Mirror button. The Mirror stays visible while the Input box has the keyboard. Hiding the HUD gives the keyboard back.

The Input box is the HUD's own, at the Mirror's foot (issue 98), under the page and under the feed alike. Return sends; Shift+Return, Option+Return, or a `\` right before Return break the line; a Return that confirms a conversion of the input method never sends, and neither does a Return that is held or a new line a dictation tool asks for without the key (it breaks the line). Esc on text marks all of it and a second Esc within 3 s clears it (Command-Z brings it back, also after Up showed the history); Esc in an empty box stops your turn, or gives the keyboard back when no turn runs. Up and Down in an empty box recall the Prompts sent from it. The row under the text names the keys and says what happened: `送信しました`, `送信できませんでした · ⏎ でもう一度` (the text stays; a Prompt the Bridge could not hand to the session comes back into the empty box under the same words, and the bar says it did not arrive), `変換中 · ⏎ で確定`, `\ の直後 · ⏎ で改行 · 送信はボタン` (the caret stands right after a backslash), `下書きを復元しました`, `下書きを保存できませんでした`. What the next key does is said before a failure: a composition, the wait for the second Esc, a Return that breaks the line. A message that begins with `/` (a file's path pasted first) reaches an idle session behind `[HUD] `: the session would take the bare text for a command of its own. The box shows 3 to 12 lines by its text; the grip over it makes it taller (a double click gives the height back to the text; the height stays after a restart of the HUD, in `mirror-input-height`). In a low Mirror it gives way to the conversation down to one line, and a zoom the Mirror is too low for makes the Mirror taller, downward from its header; Default Layout, chosen or turned off, leaves it that tall. The Draft is kept in `mirror-draft.txt` in the state folder and comes back after a restart of the HUD; a Draft that came back holds nothing. While the input method composes, the file holds what is confirmed so far (the whole text from before while committed text is converted again). A Draft over 1 MB is not written (`下書きを保存できませんでした`): the file keeps the last text that fit. `dw` never changes it.

Command-V in the Input box saves a pasted picture as a PNG under `attachments/` in the state folder and inserts its path and a space. Paste or drop files to insert their paths in order, with double quotes around paths that contain spaces. The files stay where they are. Command-Z undoes the insertion in one step. If the PNG exceeds 20 MB (`画像が大きすぎます（20 MB まで）`) or the save fails (`画像を保存できませんでした`), the text stays as it was. On startup the HUD removes pictures seven days after saving or sending them, except those named in the Draft.

## Reading marks

Each block has a 読んだ ▼ button and notes have 理解した (HUD plays sounds, updates `✓ 4/9`, shows achievements and clear banners). `$DW explain --progress` prints what was marked.

## The user's controls

Stop (red button or ⌃⌥⌘S), mirror (⌃⌥⌘M to summon and focus), the optional menu bar item (settings), closing, and hiding (right ⌘+⌥, or the shortcut in `hud.toggleKey`) belong to the user.

## Layouts

In Default Layout on the primary display (the line `$DW start` prints ends with `status bar under the menu bar`), the bar stays under the menu bar and both `$DW stage` and `$DW layout` start windows below it down to the Dock (on another display, windows place as before and the bar stays there).

During a demonstration, `$DW front`, `$DW term open`, `$DW term run`, `$DW code`, `$DW note --code` and `$DW debug attach` fit the window they show between the bar and the Dock on that display. Windows already clear of both edges keep their frames. 解除 stops this adjustment and leaves app windows where they are.

The user turns Default Layout off with settings → Layout → `解除（前の配置に戻す）`: the bar, the Explainer, the Mirror and a Prompt card they placed go back where they were before the layout was applied, the bar says `Default Layout を解除しました（設定 → Layout）`, and `$DW stage` and `$DW layout` use the whole screen again.
