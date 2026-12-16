# The HUD: what the user sees and can do

Read this when the user asks about the HUD, when something on it is missing or out of place, or before you tell them where to look or what to press. `GLOSSARY.md` holds the names.

## Surfaces

| Surface | It says | You drive it with | The user can |
| --- | --- | --- | --- |
| Status bar | what you are doing right now, in one line | `$DW step`, `$DW say`; un-narrated tool calls show their description | drag it, resize it, put it under the menu bar with Default Layout (settings → Layout) and take it out again with `解除（前の配置に戻す）` in the same menu |
| End of the bar and screen border | whose turn the Mac is (see below) | nothing: it is derived from what you do | press stop |
| Explainer panel | the reasoning: numbered pages of Markdown, code and diagrams | `$DW explain` | page back, zoom, copy selection (Command-C), mark blocks read, raise via book button |
| Note popup | a few sentences beside the thing they explain, with the lines of code it is about (`L53-59`, 「未確認」 when the IDE did not read them back); answers shown with `--keep` stay, as rows of the same panel: the newest open, the others folded to their headers; a note shown with `--step` has a Stepper above its text (the steps of the run so far in running order, the current one highlighted, the planned ones to come) | `$DW note`, `$DW note --keep`, `--code`, `--step` | drag by a header, press a folded header to open that note in its place, copy, press 理解した or × (closes that note alone; the newest left opens); on a Stepper, press an earlier step to read it again and 現在のステップ N に戻る to come back (理解した is for the Note's own step only: the step the Note was written for, which after `--replace` is not the current one) |
| Code preview | the code a link to the lines points at, beside the explainer | nothing: `$DW explain` reads the code as it builds the page | hover link, scroll, copy linked lines via header button, drag-select (auto-scrolls) + Command-C, pin, drag, close, toggle in settings |
| Prompt card | a question, its two answers and feedback buttons (a reading card's 読んでいます and Playground stand under the question, apart from the answers) | `$DW ask`, `$DW wait-user` | answer, give feedback (Playground: off to try things in their own editor; its button keeps the time of the press), park at screen edge (click strip or hand button to open), tuck behind explainer (click explainer), toggle or summon to current desktop with hand button |
| Delivery line | that a press is on its way, then that it arrived (see "After a press") | nothing: your first action after a press completes it, and the bar keeps its last line until your next one | |
| Key display | the keys you send, large at the bottom-left corner of the screen for a few seconds (⌘V, ⇧↓ ×3) | `$DW press`; `$DW keycast` for a key sent another way | switch it off in the settings |
| Mirror | the conversation with its input box (Claude Code TUI redraw, or Antigravity step transcript) | nothing: the bridge fills it | write to you; Esc in the empty box stops your turn; Esc on text selects it (`Esc again to clear`), a second Esc clears it |

## Spaces and visibility

Only the status bar and screen border show on every Space; other surfaces stay on the Space where they opened. Book/chat bar buttons summon explainer/mirror here. The prompt card follows the open note or page (or current Space if none); the hand button lights while the card is visible and shows a dot while it waits out of sight (another Space, behind the explainer, or put away).

## Whose turn the Mac is

While `dw` narrates or acts, the bar shows `<Agent> using Mac` (`Claude` or `Antigravity`) beside the stop button and a blue screen border (a compact blue mark stands in on a bar < ~734 pt or under the notch; both hide while typing in the mirror): the Mac is yours. Otherwise the Mac is the user's: `<Agent> preparing` (other work or thinking >6 s after a `dw` action in the same turn), 待機中 (turn ended or foreground `$DW ask`/`$DW wait-user`), スキル更新中 (editing this skill), 考え中 (thinking with no tool call running), その他作業中 (other tool call). Acting holds 6 s past the last action unless you start to wait or the user stops you; a wait or stop ends preparing.

## After a press

The HUD shows by itself, at once, that a press on a Prompt card was taken (the Receipt):

1. On the card the pressed button reads `✓ 次へ` (`✓ 中断`, `✓ 完了しました`, …) with its fill, and the other buttons show as disabled, for 0.8 s; then the card goes. A card you open in that time shows after it, so the second click of a double click does nothing. An answer from the card's system notification gets the bar's line alone.
2. The bar says `「次へ」を送信中…`, then `「次へ」が Claude Code に届きました。応答を待っています…` (orange `…まだ届いていません…` after 20 s, `…送れませんでした…` when it could not be written), also over the typing line for the first 4 s after the press. VoiceOver hears the bar's line once, at the press.
3. After 中断 of a reading card the bar says `「中断」が Claude Code に届きました。ミラーの入力欄からメッセージを送ってください（⌃⌥⌘M）` until the user sends a message, a new card opens or you narrate.
4. The card's own line (`あなたの番：…（終わったらHUDの「次へ」）`) does not come back: the bar keeps the press's last line until your next line.

## A draft in the Mirror

While the user writes in the Mirror's Input box, `dw` waits before it acts on the screen (`typing`). A draft they leave there (another app came to the front, the box lost the keyboard) holds `dw` for 30 s more, and the bar says 「ミラーの入力欄に書きかけがあります。画面操作は 30 秒待ちます（⌃⌥⌘M で戻る）」; after that `dw` goes on and the Mirror's button carries a dot until the draft is sent, cleared or typed in again. Nothing is held while the Mirror is concealed or the HUD hidden.

## Reading marks

Each block has a 読んだ ▼ button and notes have 理解した (HUD plays sounds, updates `✓ 4/9`, shows achievements and clear banners). `$DW explain --progress` prints what was marked.

## The user's controls

Stop (red button or ⌃⌥⌘S), mirror (⌃⌥⌘M to summon and focus), the optional menu bar item (settings), closing, and hiding (right ⌘+⌥, or the shortcut in `hud.toggleKey`) belong to the user.

## Layouts

In Default Layout on the primary display (the line `$DW start` prints ends with `status bar under the menu bar`), the bar stays under the menu bar and both `$DW stage` and `$DW layout` start windows below it down to the Dock (on another display, windows place as before and the bar stays there).

The user turns Default Layout off with settings → Layout → `解除（前の配置に戻す）`: the bar, the Explainer, the Mirror and a Prompt card they placed go back where they were before the layout was applied, the bar says `Default Layout を解除しました（設定 → Layout）`, and `$DW stage` and `$DW layout` use the whole screen again.
