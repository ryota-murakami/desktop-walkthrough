# Records: resuming and repeating a walkthrough

Every walkthrough is recorded in a folder of its own under `~/.config/desktop-walkthrough/walkthroughs/` (this skill's folder; it is not committed anywhere).

| Command | What it does |
| --- | --- |
| `$DW go "<name>"` | starts a walkthrough or resumes the named record. Run it alone first |
| `$DW record <name>` | names or renames the record later and takes the pages already shown; a page it cannot save now (another dw is writing the record) is named and `dw record` fails: run it again, the pages saved are skipped. While another dw is changing the panel it names and renames nothing, and says to run it again. It also fails, and says which, for a page the panel has no source for any more and for an index entry without a page number. A name whose folder holds the pages of another walkthrough is refused: choose another name. After `dw end` nothing is being recorded, and every folder that holds pages is refused, the ended walkthrough's own too; a page an ended `dw explain` left unsaved is still saved into its record first (a save that fails is said, and the next `dw record` tries again). Once dw has kept a copy of that page (the `explainer:` line below), `dw record` no longer saves it: it names the copy, and the `dw explain` that brings it back, until a page of that record holds its text. `dw go` keeps a copy when the save fails; any command that would save the page keeps one when the record's folder is gone or the panel's files cannot be read |
| `$DW records` | lists the records |
| `$DW handout [<name>]` | writes the record's pages as one HTML file to share, `handout.html` (SKILL.md, Handout). Without a name: the running walkthrough's record, else the last one started, resumed or named (`dw end` keeps that), else the one whose journal changed last |

## What `$DW go` prints

One line each, in this order; a line that does not apply is left out.

| Line | What it says | What you do |
| --- | --- | --- |
| `explainer:` | the last page of the walkthrough before (its `dw explain` was ended) could not go into that walkthrough's record, for the reason in the line above it: a copy is kept in `explain/cleared/pages-<time>-<pid>/` of dw's state folder, where dw deletes nothing, and the new walkthrough starts all the same | nothing now. To bring the page back, run the `dw explain` the line names while that record is being recorded: it comes back as a new page. Never copy the file into `pages/`: the next page takes its number |
| `hud:` | the HUD runs, with its pid | nothing |
| `record:` | the record this walkthrough records into | nothing (`$DW record <name>` renames it) |
| `new:` | a new record: no pages came back | nothing |
| `owner:` | the session's pid and its chat window | never send input to that window |
| `session:` | the agent-desktop session did not start, or its start did not finish within 10 s (with its id when it gave one) | run `$DW doctor` |
| `rules:` | how the rules reach you: in your conversation already, with the plugin's next message, or not at all (then the `$DW rules <name>` calls to run) | start nothing that acts until you have them |
| `ime:` | an input method is active | enter text by ref (type, set-value) or the clipboard, never key by key |
| `checks:` | the doctor, window and IDE checks run on and write `go-report` | nothing: a problem comes back as `⚠ from dw go:` on a later command, with its fix |
| `resumed:` | a resume: how many pages came back, and the next page's number | take it up as below |
| `resume:` | a resume: the record's latest `## Resume` section, on one line (a record without one gets a line that names its `README.md`) | take it up as below |

## What a record holds

| In the record | Written by | For |
| --- | --- | --- |
| `journal.md` | `dw`, as you work: sections (`step`), narration (`say`), commands and their results (`term run` / `term check`), questions with their answers, feedback buttons | repeating the walkthrough step by step |
| `pages/NN-title.md`, `handbook.md` | `dw explain`: each page as written (both audiences' blocks), and all of them in reading order, a stacked page under a line that says what it explains. A title longer than 200 bytes is cut in the file name only; the page keeps its whole title. A new page gets the permissions any new file gets; a page shown again keeps the permission bits its earlier file had, so a page made private stays private. Bits name no group and hold no access control list: where the earlier file was a link, or its group or its list was not the one a new file gets in that folder, the new file is its owner's alone (the owner's bits, no list), and dw says so when that leaves something behind. `handbook.md` is rewritten in place, so its owner, permissions and ACL stay as you set them; one that is a second name of another file (a hard link) is replaced by a new file instead, which takes its permission bits, but not its owner or an ACL set on it. One dw cannot open for writing keeps what it held; a write that fails part way (a full disk) can leave it cut short until the next save rebuilds it. Either way dw says it was not rebuilt | reading again; `handbook.md` is the raw text, not the file to share |
| `pages/sections.tsv` | `dw explain`: per page its number, its section and the title given with `--title` (tab-separated); for a page stacked over another (`--over`) also the page it lies over and what was selected there. dw replaces it by a rename and keeps its permission bits; one that is a link, a pipe or a folder is not dw's: a save and an export stop and say so, and a resume brings the pages back without their sections | listing the pages the same way on resume and in a Handout |
| `pages/.dw-lock` | `dw explain` while it changes the record's pages, and `dw handout` while it copies them: the system's advisory lock on it, held by that dw | two writers at once never delete each other's page, and an export reads the pages as one moment held them; the lock ends with its holder, however dw ends. A page shown while another dw holds it is not recorded: dw says so and gives the command that records that page (`dw explain <its Markdown> --page N --record <name>`; it changes nothing once another record is the one being recorded) |
| `diff.json` | `dw diff open` and `dw diff show`: the pull request of a Diff Walkthrough as it was when opened (its head commit, each file's diff), the actions, what is excluded and the files shown so far | going on after a resume: `dw diff progress` lists what is left. New commits come in with `dw diff open` run again, which keeps the files already shown |
| `pages/cleared-<time>/` | `dw explain --clear`: the pages shown before the clear, with their sections (a second clear within the same second gets `cleared-<time>-1/`). Every page and sections.tsv is copied and compared before anything leaves the record: a clear that cannot archive them removes nothing, in the panel either. One that cannot empty `sections.tsv` afterwards says where the pages are and leaves the panel as it was; clearing again clears the panel. dw never deletes these folders, nor the panel's own copies of the cleared pages (`explain/cleared/` in dw's state folder): `dw doctor` says how many there are | keeping them; resume, the handbook and a Handout hold only the pages shown since |
| `handout.html` | `dw handout`: every page as one checked, self-contained file | sharing with people who did not watch |
| `notes/NNN-title.md` | `dw note`: each note, in the order shown | showing the same notes beside the same code in a repeat |
| `progress.json` | the HUD, as the reader marks blocks | what was marked as read on each page, the notes understood, the achievements. `dw go` gives it back to the HUD when it resumes the record, so the marks are there again; `dw explain --progress` prints it |
| `README.md` | you | starting a repeat or a resume without the old conversation |
| `images/` | you, and `dw debug show` | the pictures pages show (copied to `<state>/explain/images/` too), and each Pause's picture of the Debug browser (`pause-*.png`), which `dw go` copies back into the Explainer on resume |
| `timing/` | `dw`, when a walkthrough starts or ends | the timing log of each walkthrough, one folder each: where its waits went (`dw timing` reads it) |
| `tools/`, input files | you | the helper scripts and inputs a repeat needs. Nothing secret: tokens and env files stay out |

## The README you write

`dw go` creates it with a header (what the folder holds, how to repeat) that ends in a marker comment: append below the marker, never replace the file. Write it while the reasons are fresh, before finishing or pausing:

- the starting state (branch, data, running services) and how to get there
- the chapters in order, with what each one proves
- what the walkthrough changes and how to put it back
- when paused, append a `## Resume` heading and the resume point (the last step done, the next page, drafts not shown yet), the way it explains by its option's name, and the user's preferences learned in this run

## Resume a paused walkthrough

1. `$DW go "<name>"` with the existing record name. It starts the HUD, keeps recording into the same record and puts its pages back in the explainer under their numbers, so the next page continues the count and the user can page back to the earlier day. A stacked page comes back as one, over the page it explains; when that page is gone from the record it is a page of its own. After launching the HUD it also reads the code for restored pages' code links (unless `explain.codePreview` is off, within `DW_CODE_BUDGET`). The pages are not news: the panel comes back open or closed, as the user left it. A page whose audience markers broke keeps its number and shows a stand-in headed 「ページ N」 that says so: fix the record's page and show it again with `$DW explain <file> --page N`.
2. Use the `resume:` line. It shows the latest `## Resume` section of `README.md` on one line up to 2,000 bytes. Read the README for older records without that section or if you need more detail.
3. Keep the user's choice. With pages, show where the walkthrough stopped, today's order and what needs preparation on the first page. Without pages, show the section’s flow on the Status bar.
4. Redo the preparation (a pause puts the environment back). With pages, do this while the user reads.
5. Check each page or note drafted earlier against the code before showing it.

## Repeat a recorded walkthrough

1. `$DW go "<new name>"` with an unused name.
2. Read the old record's `README.md` and `journal.md`.
3. Compare each page with how things are now: code moves on, so correct a page before showing it.
4. Perform the journal's steps in order. The journal says what happened, including what failed: follow the path that worked.
