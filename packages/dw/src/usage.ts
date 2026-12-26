/**
 * What `dw` prints for no word and for a word that is no command: every command with its arguments.
 *
 * The agent reads it (SKILL.md: `$DW` alone lists the commands). A new command or option gets its line here.
 */
export const USAGE = `dw — helper for desktop walkthroughs (HUD lifecycle, narration, focus checks, non-blocking Terminal).

Why it exists: every command here encodes a failure seen in real runs (keys typed into the wrong
window, a session blocked on a slow command, a HUD nobody could dismiss). Called by the agent
following SKILL.md. The programs it runs are the fixed paths of scripts/tools; window ids, shells and owners
are read at run time.

Usage: dw <command> [args]
  doctor                         check agent-desktop install, permissions, tools
  rules [NAME]                   the rule files of a walkthrough (scripts/rules), which the plugin hands to the agent
                                 by itself: the list and the last hand-over, or with NAME the text of one file
  build [--background]           prepare the HUD and the Explainer libraries before the first request
  go NAME [--ask]                start a record or restore it and check the environment in the background
                                 --ask: a question in the chat comes next, and the bar says so until its answer
  start [--name NAME]            build + launch the HUD, start an agent-desktop session, report the environment;
                                 the walkthrough is recorded under ~/.config/desktop-walkthrough/walkthroughs/NAME
  resume NAME                    take up a paused walkthrough: start, keep recording into NAME, and put its pages
                                 back in the explainer under their numbers (new pages continue the count)
  record [NAME]                  name the record of the running walkthrough (no NAME: print its folder)
  records                        list the recorded walkthroughs
  handout [<record>] [--out <path>]
                                 write a record's explainer pages as one self-contained, checked HTML file to
                                 share (default record: the running walkthrough's, else the last one; default
                                 file: <record>/handout.html). A file that is not a Handout is never replaced
  end [--keep-debug]             quit the HUD, end the agent-desktop session, clear flags
                                 --keep-debug leaves the IDE sessions and Debug browser as they are, even if paused
  effort [low|medium|high|session]
                                 how hard the agent thinks during a walkthrough (default medium): the bridge sends
                                 each model step of the walkthrough's session at that level, never harder than the
                                 session's own; session leaves every step as the session sends it. No word: print it
  clear                          end and close idle walkthrough terminals with approval. After end or a HUD quit,
                                 remaining windows stay open for the user to close in Terminal
  step "<name>" [--flow "<flow>"]  set the section name and optional flow on the Status bar
  say "<what and why>"           show the current action on the Status bar (honors Stop, even while the user types)
  say --near X,Y,W,H "<line>"    in a demonstration, also show a Caption beside the target (screen points from
                                 top left). Wait for it before acting. Plain say or the end clears the Caption.
  annotate [--in <w-ID> | --shot <png>] [--no-wait] <file.md|->
                                 a few words beside each of several places, one after the other, with the Guide pointer
                                 on it: 1 to 12 Annotations of 1 to 4 lines, 28 full-width characters a line. Each is a
                                 line with its target and its words under it: @"<name>" (an element's accessibility
                                 name; [2] after it takes the second), @X,Y,W,H (screen points), @p2.b3 (block 3 of
                                 Explainer page 2), @xX,Y (a pixel of --shot's picture). No approval; only inside a
                                 demonstration it scrolls another app. Ends when the last words were read: 0, or 1 with
                                 the targets it could not show, 76 user message, 77 a newer one, 130 Stop.
                                 --no-wait: ends once the first one is written
  annotate --near X,Y,W,H "<words>" | annotate --clear
                                 one, beside a rectangle | takes them away (dw step and dw act do too)
  explain <file.md|-> [--title "<title>"] [--replace]
                                 show a long explanation (Markdown, \`\`\`mermaid diagrams, code) as a page in the
                                 HUD's Explainer; pages are kept, --replace rewrites the newest one. Its last lines
                                 say what the text misses: code links with no preview or past the end of their file,
                                 and names of the repository left as plain inline code, each as the link to write
  explain <file.md> --page N     rewrite page N in place (a correction), without moving the reader
  explain <file.md|-> --over <page>[.<selection>]
                                 add the page stacked over the one on screen: it explains one thing of page <page>. The
                                 message of the Explain button names the selection (4.2), which then stands over the
                                 text. No Note goes; closing it brings the reader back to where they were. The Record
                                 keeps it, a Handout leaves it out
  explain <file.md> --back       add the page behind the app's window (the app stays the thing to look at)
  explain --back | --show        put the panel behind the app's window (the app is the thing to watch) / in front again
  explain --hide                 close the panel (the book button on the bar, a new page or --show reopens it)
  explain --clear                remove every explainer page (the record keeps them in pages/cleared-<time>/)
  explain --clear-code           remove only the Code preview cache (explain/code/), keeping every page
  explain --progress             what the reader marked as read: blocks of each page, notes understood, achievements
  explain --rebuild              build every page again from its Markdown (after the page template changed)
  diff open <pull request URL> --map <file.json> [--exclude "<glob>"]... [--pace <seconds>]
                                 a Diff Walkthrough: read the pull request's files and check them against the actions of
                                 the map: {"steps": [{"title", "spec", "files": [{"path", "role", "at"}]}]} (at: a text
                                 of the line to show first, may be left out). Every file that no --exclude matches has to
                                 be in an action; one file may be in several. Files that do not fit are all named, and
                                 nothing changes. Kept in the record's diff.json. Shows nothing yet
  diff show <n> [--pace <seconds>]
                                 add the Diff page of action n to the explainer: its files come out one by one (2 s each,
                                 or --pace), each with its diff. Ends when the last one is out. A file counts once
  diff progress                  how many files were shown, and which are left in which action
  note "<markdown>"|<file.md>|- [--title "<title>"] [--anchor X,Y,W,H | --no-anchor] [--width N] [--keep]
                                 show a short explanation in a popup beside what it explains: the anchor is that
                                 thing's screen rectangle (points from the top-left corner, as element bounds and
                                 screenshots give them); the popup takes the side with room. --no-anchor: the text is
                                 about nothing on the screen (else dw says that nothing is dark). The next note without
                                 --keep replaces it. --keep: an answer to a question, which stays until the user closes
                                 it (five at most: a sixth closes the oldest and says which). Prints the note's id,
                                 and then what the text misses, as explain does
  note --clear [<id>]            remove every note, or the one with that id (a new explainer page and dw debug resume
                                 remove only the note without --keep; dw go and dw end remove all)
  note … --local <GitHub-blob-URL> <file>   open this copy of a dependency from a Code preview
                                 (also on explain, repeat per file). A relative path starts here.
  note … --code <file>[:<from>[-<to>]] --in <w-ID> [--match <text file>]
                                 mark the lines first (dw code) and anchor the note to them; the note's row shows
                                 the lines, with 未確認 when the IDE did not read them back
  note … --step "<name>" [--place "<File:line>"] [--planned <file>] [--first] [--replace <n>]
                                 the note is one step of a run: code explained in the order it runs (a Call Stack, a
                                 request's way through the layers). The note shows the steps so far above its text,
                                 the current one highlighted; the user presses an earlier step to read it again. A run
                                 is the steps of one section: dw step starts a new one, --first starts over within a
                                 section. The step's place is the lines of --code, else --place. --planned (first step
                                 only): a file with every step's name, one a line, so the count has a total and the
                                 steps to come show. --replace <n>: rewrite step n. Never type a count into a title
  act "<what to show>" --left <w-ID> --right <w-ID>|explainer[:PERCENT]
  act "<what to show>" --full <w-ID>
  act "<what to show>" --as-is "<reason>"
                                 ask once on the Prompt card, wait for the HUD to show who has the Mac, then bring the
                                 named windows to the front by themselves, place them (halves, or one window wide) and
                                 check that nothing covers them. No other command acts before that. Ends with 1 and the
                                 reason when they do not come. Nothing moves before the press. PERCENT: the Explainer's
                                 width (50). --as-is: move nothing (the demonstration opens the app, only closes a window)
  act --end                      give the Mac back (also at a wait, Stop or turn end)
  code <file>:<line> --in <w-ID> open the file at that line without selecting text
  code <file>:<from>-<to> --in <w-ID> | code <file> --match <text file> --in <w-ID>
                                 open the file in that JetBrains IDE window with those lines selected (--match: the
                                 lines that hold the pasted text), move the keyboard out of the editor, and print
                                 "marked: <file> L<from>-<to> at X,Y,W,H" for dw note --anchor. Fails when another
                                 file opened, the selection reads back otherwise, the keyboard stays in the editor,
                                 the rectangle moved, or the file changed
  gate                           only the stop / typing check
  pause SESSION --at FILE:LINE --title TEXT --meaning FILE [--first] [--no-page]
                                 resume unless --first, wait for a watched Pause there, show it without taking focus;
                                 FILE relative to its project, in full when two watched projects hold it
  wait-user --read TEXT --until-answered --then pause|note|explain ARGS
                                 run one prepared command on 次へ while this card still owns the wait. After Playground
                                 explain alone runs: check the setup, then run note or pause yourself
  wait-user --wait --until-answered --then pause|note|explain ARGS
                                 the same on the reading card that is still open, after a message ended its wait (76)
  ask … --until-answered | wait-user … --until-answered   the same wait without its time limit, for a background task
                                 (it ends with 77 when its card is gone: another dw go, dw end or a newer card)
  playground new "<name>"        a new folder in the record for something that runs the code explained; prints it
  playground file <path>         make one new, empty file inside a project, for a runner that finds tests only there. Never
                                 over anything that is there. dw moves it into the record at the end
  playground ready               take the files as they are now for the agent's: a later change is the user's
  playground list | clear        what was prepared | move the files that are not ready yet into the record (次へ came
                                 first). dw end moves the ready ones too, but for those the user changed
  ask "<question>" | ask --wait  one-click approval on the HUD: 続ける (exit 0) / キャンセル (1) / no answer yet (75) / user message (76)
  wait-user "<what to do>" | wait-user --wait   the user does a step themselves (login, approval):
                                 HUD shows 完了しました (exit 0) / できない・中断 (1) / no answer yet (75) / user message (76)
  wait-user --read "<what to read>"             the user reads: 次へ (exit 0), 質問 (focus the Mirror and keep waiting) and the
                                 feedback buttons 読んでいます and, while the Note or the page explains code, Playground
                                 (prepare something that runs that code: dw playground; the answer after it prints
                                 "↩ Playground since HH:MM", check the state first); a question comes from the mirror (76)
                                 --playground: the card itself explains code; --no-playground: no such button
  wait-user --read --step ["<text>"]            the reading card of the current step: it says
                                 ステップ 3/5「<name>」のメモを読んでください from the run (dw note --step)
    both take: --ok "<label>" --no "<label>"   rename the answers. Omit --no with --read
               --anchor X,Y,W,H                what the card explains on the screen (points from the top-left corner):
                                               the HUD keeps it and the card lit and the rest dark. Without it the
                                               place of the open note counts. A card to read (--read) needs none when
                                               the page is what you showed last: the HUD brings the explainer in front
                                               and lights it (after --back or a demonstration: explain --show first)
               --no-anchor (with --read)       the text is about nothing on the screen: nothing is dark, no page comes
               --button "<label>" (repeatable)  feedback buttons: a press reaches the agent as a message and
                                                the question stays open (e.g. --button "読んでいます")
  focus-chat                     bring Claude Code's Terminal tab to the front for a longer question
  ad <agent-desktop args>        agent-desktop bound to the walkthrough session, after the gate
  windows [App]                  list windows: id, app, focused, visible, title
  front <w-ID|App> [App]         bring a window/app to the front, also from another desktop, and verify
  press <combo> --in <w-ID|App>  press keys only if that window/app is focused; the HUD shows the keys large at the
                                 bottom-left of the screen (DW_KEYCAST=0 dw press … sends them unshown). Ends with 1
                                 and the reason when the key did not go out or may not have arrived
  keycast "<combo>"              show a combination on that key display without pressing anything (for keys sent
                                 by another route)
  shot <w-ID>                    print the path of a shadowless window PNG, at most 1300 px on its longer side
  click-xy X,Y --in <w-ID|App> [--expect <name>]  click a screen point after checking focus and any given AX name
  click-xy --shot <png> X,Y --in <w-ID> [--expect <name>]
                                 use the pixel in the PNG from shot, keeping its .json alongside it
  layout <left w-ID> <right w-ID>  tile two windows side by side
  stage <w-ID> [PERCENT]         app window left, explainer right (PERCENT of the screen, default 42)
                                 Default Layout keeps the Status bar in place. Otherwise it goes under the app.
  debug cookie <name>[=<value>] --url <url> [--session <name>]
                                 set one cookie in the Debug browser of the page it is for (Xdebug's trigger cookie):
                                 the Chrome of the session whose page has the origin of --url, or of --session.
                                 Without =<value> the value comes from standard input (the way for a credential)
  debug layout <browser w-ID> <ide w-ID> [<ide w-ID>...] [--browser PERCENT] [--note PERCENT]
                                 Debug browser left, IDE right, a free strip under the browser for the Note
  debug attach <name> --ide phpstorm|webstorm --project <dir> --config <name>|@chrome [--url <url>] [--break <file>:<line>]... [--hold-limit SECONDS]
                                 start a Debug session of the IDE's own debugger. @chrome debugs a page: the IDE
                                 opens a Chrome of its own on --url (the Debug browser).
                                 --break sets a breakpoint before the session starts (name a page's breakpoints here)
  debug break <name> <file>:<line> [<file>:<line>...]
                                 set breakpoints; one that is there already stays the user's
  debug break <name> --clear
                                 remove the breakpoints dw set
  debug wait [<name>...] [--timeout SECONDS]   (60 s unless given, 90 s at most)
                                 wait for a Pause: paused (exit 0) / still running (75) / the session ended (1)
  debug show <name> --title "<title>" --meaning <file.md> [--values a,b.c,expr] [--shot <w-ID>|--no-shot] [--no-page] [--no-note] [--no-step]
                                 show the Pause: a Note under the browser, and an explainer page (the line's meaning,
                                 the code with its run-time values, a picture of the browser) in the closed panel:
                                 the book button opens it
  debug resume <name> [--wait SECONDS] [--keep-note]
                                 let the session run on (--wait: then wait for the next Pause of any session)
  debug status
                                 the Debug browser and every Debug session
  debug end [<name>] [--forget]
                                 end one session, or all of them (dw end does that too; the IDE closes its Chrome);
                                 --forget drops the record of a session the IDE could not be told to end
  term open [-n NAME] [DIR]      dedicated Terminal window with an exit-status hook
  term run  [-n NAME] "<cmd>"    start a command and return at once
  term check [-n NAME] [SECONDS] [LINES]   RUNNING (exit 2) / OK (0) / FAILED (1) + output tail
  term text [-n NAME] [LINES]    tail of the terminal scrollback
  term close [-n NAME]           close that terminal window (refused while a command runs)
`
