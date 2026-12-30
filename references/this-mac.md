# This Mac

The skill is used on one machine by one person, so what was learned about that machine is kept here instead of being rediscovered. An app update can make any of it wrong. This file comes with the plugin, and the next version replaces it: a walkthrough appends a new or corrected fact to `~/.config/desktop-walkthrough/notes.md`, which wins where the two differ. A pull request brings a checked fact with nothing private in it from there to here.

## Screen and shell

- macOS 27.3, in Dark Mode. Reduce motion and Increase contrast are off (System Settings → Accessibility → Display). The HUD draws for this alone and reads neither setting.
- One display, 1728 × 1117 points (Retina 2x). The Dock hides itself.
- The display has a notch (built-in Liquid Retina XDR, 3456 × 2234): x 771.5–956.5 points, 32 points high (`NSScreen.safeAreaInsets.top`, `auxiliaryTopLeftArea`, `auxiliaryTopRightArea`). The user keeps the status bar directly under the menu bar, across the whole screen (Default Layout); a screenshot does not show the notch, so judge by coordinates.
- Terminal.app opens `fish`. `dw term` installs its exit-status hook for it.
- The chat can run inside herdr (a terminal multiplexer) in a Terminal.app tab. The agent's tty is then herdr's, so `dw focus-chat` finds no tab with it and answers `the chat is not in Terminal.app`: say in the chat that a reply is wanted there, and keep everything a button can answer on the HUD.
- The Bash tool runs `zsh`: `local path=…` empties `PATH` inside a function (`path` is tied to it). Write helper scripts for `/bin/bash` and run them as files. `set -- $var` does not split (`SH_WORD_SPLIT` is off), and every expansion passed to `dw say` is quoted.
- macOS counts the HUD's microphone (`Spoken question`) to the terminal app that ran `dw`, not to StatusHUD: `dw doctor` names it and says whether it is allowed.
- `agent-desktop list-windows` does not list the HUD's own panels (Status bar, Mirror, Explainer, Dialog). Look at them with `screencapture -x -R x,y,w,h file.png`; their frames are in the state folder (`hud-position`, `explain-frame`, `ask-position`, bottom-left origin).

## PhpStorm (2026.3)

**Keymap `MySetting`** (parent: Mac OS X 10.5+), the user's own. Many defaults are removed. Source: `~/Library/Application Support/JetBrains/PhpStorm2026.3/keymaps/MySetting.xml`.

| Action | Shortcut here | The default it replaces |
| --- | --- | --- |
| Find Action | `cmd+p` | `shift+cmd+a` |
| Go to File | `cmd+o` | `shift+cmd+o` |
| Search Everywhere | `shift+cmd+p` | double Shift |
| Terminal tool window | `cmd+2` | `alt+f12` |
| Commit (`CheckinProject`) | `ctrl+g` then `ctrl+c` | `cmd+k` |
| Reformat Code | `ctrl+space` | `alt+cmd+l` |
| Highlight Usages in File | `shift+cmd+u` | `shift+cmd+f7` |
| Hide the active tool window | `ctrl+x` then `ctrl+c` | `shift+esc` |
| Line start / line end | `cmd+left` or `ctrl+a` / `cmd+right` or `ctrl+e` | |
| Extend selection one line down | `shift+down` or `ctrl+cmd+n` | |

- **Editor colours** (the user's dark theme): a selection is painted about `#214283`-like blue (blue channel well above red), the editor background near black. `magick` (ImageMagick) is installed for reading pixels from a `screencapture`.
- **No shortcut at all**: Hide All Tool Windows, Paste as Plain Text, Go to Line, Reload All from Disk, Run context configuration (`RunClass`), the Commit and Services tool windows. Reach them through the menu bar (`--surface menubar`, pressed by accessibility) or Find Action.
- **Unchanged defaults**: `cmd+v` paste, `cmd+s` save all, `cmd+w` close tab, `cmd+a` select all, `cmd+backspace` delete line.

**Driving it**

- The launcher, `phpstorm://` (even via `open -g`) and `dw front` bring PhpStorm forward. In a demonstration `dw code <path>:N --in <w-ID>` opens the file at the start of line N and checks the window title. It leaves the text unselected.
- The IDE's MCP tools `open_file_in_editor`, `execute_sql_query`, `xdebug_*` and `invoke_ide_action` stayed in the background. `open_file_in_editor` takes no line.
- A paste with `cmd+v` at column 1 kept PHP and plain text byte for byte in tests (no reformatting, no import dialog). Still save and diff every file against its source.
- Replacing lines: caret at the start of the first line, `shift+down` once per line, then paste.
- A file changed from outside did not refresh in the open editor within 3 seconds while the IDE had focus. After `git` or a script changed files, use File → Reload All from Disk, or switch away and back.
- The editor font is large (about 13 points per character): roughly 69 columns fit beside an explainer of 42%. The user prefers the window maximized with the explainer over its right side.
- The accessibility tree lists the tool window buttons (Project, Git, Services, Terminal, Database…) and the status bar widgets, including the branch name.
- Full-window snapshots and `find` fail while the Project tree is open (`RefMap exceeds 1MB`); `--skeleton` works. Clicking the Project stripe button by ref timed out once: cause unknown, look before relying on it.
- In the keymap file an action written as an empty element (`<action id="HideAllWindows" />`) has **no** shortcut; the `<keyboard-shortcut>` on the following lines belongs to the next action. Read the shortcut inside the action's own element. (`shift+cmd+u` was once taken for Hide All Tool Windows that way: with lines selected it opens the find bar instead. `escape` closes it.)
- To point at code: `dw code <path>:FROM-TO --in <w-ID>`, or `dw note … --code <path>:FROM-TO --in <w-ID>` for a note beside it. It opens the file with the IDE's launcher (`--line FROM --column 0`), waits for the title, sends `shift+down` once per line through `dw press`'s focus check, reads the selection back (`StatusHUD --editor-state`), moves the keyboard to the Project tool window (`ActivateProjectToolWindow` over the MCP server, else the focus of its tree set through accessibility: no click, which a Dialog over the IDE would take) and prints the rectangle. The selection stays highlighted (greyed) while the focus is elsewhere. Accessibility answers for the IDE's window only on the desktop that is active: on another one the lines are not read back and the rectangle comes from the selection's colour (`(not read back)`, 「未確認」 on the note).
- The IDE does not reopen the last project at startup (`reopenLastProject` is false in `options/ide.general.xml`): after a restart it shows `PhpStorm Home`, the project's window is gone and every window id is new. `dw ad launch PhpStorm --arg "<project folder>"` opens the project again in a window of its own, with its tabs, on the desktop that is active at that moment; the home window closes.
- With lines selected the IDE shows a floating toolbar (Ask AI, Extract, Surround) under the last selected line for a while: a note placed right under the selection has its title covered. Make the anchor about 46 points taller than the selection.

**HTTP Client** (`.http` files)

1. Open the file with `dw code <path>:N --in <w-ID>`. The environment is chosen in the editor's own toolbar: click `Run with: No Environment`, then the environment's name in the list that opens.
2. Run a request with the green triangle in the gutter beside its method line. A menu opens (`Run with '<env>' environment` / `PHP Debug with …`): click the first item. The response appears in the Services tool window at the bottom (status line, folded headers, body). Its `Request` tab shows the request headers, the token among them: show them as they are. An older note that says to keep Request headers closed because a token shows is out of date.
3. The list and the menu are windows of their own (layer 101), not part of the project window: `agent-desktop screenshot --window-id` does not show them, and while one is open `dw click-xy --in` refuses (`focused: none`). Find them with `CGWindowListCopyWindowInfo` (owner `PhpStorm`: id, layer, bounds), capture one with `screencapture -x -o -l <id>`, and click in it with `dw ad mouse-click --xy X,Y --headed` chained with `&&` to two checks: PhpStorm is the front app (`lsappinfo front`) and the popup's window is still there.
4. Use `dw shot` for the project window. The shadow in `agent-desktop screenshot --window-id` varies between captures.
5. A click on an item of the environment list or of the gutter menu may select nothing (the list stays, or closes with nothing chosen). The keyboard does: with the popup open, `dw ad press down` then `dw ad press return` (show them with `dw keycast`). Try the keys first.
6. After a restart the project window opened maximized with the Services tool window over the bottom half, leaving a few editor lines. Put it away with its `—` button before selecting code.

**Committing in the IDE**

1. Open the commit view with the toolbar button `Commit…` (click by ref). Here it is the `Local Changes` tab of the Git tool window at the bottom left.
2. New files sit under `Unversioned Files`, unticked. Tick the checkbox with a physical click at a place read from a screenshot (the rows have no bounds). Do not press Space: focus is in the message field.
3. Set the message with `set-value` on the text field `Commit Message` and read it back.
4. Click the button `Commit` by ref, then check `git log -1`.

## Debuggers an agent can call (`dw debug`)

`dw doctor` says what answers right now. Only PhpStorm (2026.3.1) has a debugger `dw debug` can call: its built-in MCP server with the Debugger MCP Toolset. WebStorm (2026.3.1) has the server without that toolset; Cursor, VS Code and Zed have none. The steps are in `references/debug.md`.

- Send no request to another port of the IDE: a POST to its embedded browser's port ended that browser until the IDE was restarted.
- A dialog "Another Browser Process Is Already Running" stops the start of a page session, and the IDE's MCP server answers nothing until it is closed: a Chrome the IDE opened earlier is still there. `dw debug attach` and `dw debug end` close that Chrome themselves; when the dialog shows all the same, close it and that Chrome.
- The "Confirm Command Execution" dialog shows on PhpStorm's own desktop, and is in the accessibility tree only while PhpStorm is on the current desktop and not hidden: `dw act "…" --full <its window>` before `attach`, so the user sees it. It is the user's to answer.
- `screencapture -x -o -l <n>` pictures the window whose agent-desktop id is `w-<n>`, whatever lies over it (the id is the window's CGWindowID); for an id that is no window it writes no file.
- For a project in a running PhpStorm, use File → Open in a demonstration.
- Right after a move, PhpStorm drops a resize: a second resize takes.
- agent-desktop lists, for Chrome and for PhpStorm, a 500 x 500 pt window that is not on screen before the real one (`visible: false`).

## Obsidian (1.15) and Grok Bot (1.2.3)

- Obsidian CLI is registered as `/usr/local/bin/obsidian -> /Applications/Obsidian.app/Contents/MacOS/obsidian-cli`. The toggle is Settings → General → Advanced → `Command line interface`; turning it on shows `Set up CLI to work in the terminal` → `Register`, then a macOS administrator password dialog that the user answers. `obsidian vault` is a read-only check that the running app answers.
- Obsidian's settings toggles are `checkbox` elements whose value reads `0` in either state: judge from a screenshot or from `"cli"` in `~/Library/Application Support/obsidian/obsidian.json`.
- Grok Bot (`com.anysphere.sand`, URL schemes `grokbot://`, `sand://`) is Electron. Its composer is `textfield 'Prompt'`: `type` by ref fails, `set-value` works (read it back), then the button `Send message`. A plugin link (`cursor.com/grok-bot/link/v1/plugin/add?id=…`) opens Chrome, asks `Open Grok Bot.app?`, then shows the plugin page in the app with `Connect` (it turns into `Uninstall` once added).
- While the HUD is the front app, `agent-desktop screenshot --window-id` can time out (`global_window_inventory_unstable`): `screencapture -x` works.

## How the user arranges a walkthrough

- With pages: PhpStorm maximized, the Explainer over its right side and widened to about two thirds of the screen while reading. The panel must not sit on top of the code: it stacks like a window. A walkthrough that chose no pages does not `$DW stage` and has no Explainer.
- When the user chose pages and code is the thing to read: PhpStorm in front at the line, and a few words written beside it (`$DW annotate`; with Note ON a Note beside the selected lines). The long page stays behind and comes forward with the Explainer button. When they chose no pages, the words on the screen are the explanation and there is no page.
- The bar must say what is going on: the stop button only while the walkthrough acts, a state label otherwise. With the blue border around the screen the user keeps their hands off; without it they check mail or chat, also in the middle of a walkthrough.
- Other apps are used between demonstrations, including Slack and the chat.
- The status bar directly under the menu bar, across the whole screen and about as high as the menu bar (Default Layout). The Dialog parked at the left edge.
- Wants every explanation as a few words written beside one thing after the other while the screen moves, replies too, and no stop between sections. Said so on 2026-12-26 after 20 minutes of Skydive, and on 2026-12-29 of whole walkthroughs: a card or a Note with sentences is a burden to read, and an answer in the Mirror alone goes unseen.
- Presses 読んでいます while reading. Writes questions, and feedback about the HUD, in the Mirror's Input box.
- Asks short questions and follow-ups while reading. One sentence of text first, then the answer on the screen (`$DW annotate`). If the user pastes code, answer before the demonstration that shows it in the editor. With Note ON, `dw note <answer.md> --keep --code <file> --match <file of the pasted lines> --in <w-ID>` marks the lines there even if the editor had another file open.
- Asks small things while something runs or a page is read, and wants the answer at once, beside what they look at, in a few words: a Side question (`右⇧右⌘`). A long explanation is a page.
- While an answer or a fix to the skill is being prepared, moves between desktops (the chat, Slack) and quits the HUD from its settings; asks for the walkthrough to go on in the chat, which takes `dw go <record>`.
