# Playground

The reading card has a button 「Playground」 while a Note or a page explains code. A press means: prepare something that runs this code, so that I can try it. The message names the file and lines when `dw` knows them (issue 238).

## What to prepare

The smallest thing that runs the code explained, with the project's own tools, in this order:

1. **A test that is there** and calls the code: the command that runs that one test.
2. **A new test** for the code, with two or three inputs that show what was explained.
3. **A short script**, or one line for the language's console.

It leaves the user's work alone: no tracked file, no branch, no service and no data of theirs changes, nothing is installed into the project, and nothing is sent to anyone. Code that needs a paid service, real data or a device gets a stand-in for that part, and the page says so.

## Where it goes

- `$DW playground new "<name>"` makes a folder in the Record and prints it. Scripts go there, and so do tests whose runner takes a path.
- When the runner finds tests only inside the project: `$DW playground file <path>` makes one new, empty file there, and you write into that one. `dw` refuses a path where something is. Make no file in the project any other way: `dw` removes only what it made.
- `$DW playground ready` once it runs: from then on a change is the user's.

## The steps

1. **Say that it is under way.** Beside a page: `$DW note "Playground を用意しています"`. While the user reads a Note, keep the Note and say it in the chat.
2. **Write it and run it once yourself**, in the shell, not on the screen. Read the result. When it fails, mend it, or say on the page what fails and why. Show no command you did not run.
3. **`$DW playground ready`**, then a page (`$DW explain <file.md> --title "Playground：<name>"`) with
   - what it runs, in one sentence;
   - the command and the folder to run it from, in one ` ```sh ` block that works when it is copied;
   - the code, in a block, with its path above it. For a file inside a checkout that is on GitHub, a code link with `--local "<blob URL>" "<file>"`: a click opens it in their editor;
   - two or three values worth changing, and what to expect from each;
   - that it goes away at the end of the walkthrough, but for what they change.
4. **Write the resume point** into the record's `README.md`, with the command.
5. **Arm the card again** (`$DW wait-user --wait …`, with its `--then …`) and end the turn with it open.

Leave a paused Debug session paused, press no key and bring no app forward: they are trying things out. A second press on the same card asks for nothing new: say how far you are, or show the page again. When 次へ comes before the page is ready, drop the preparation, run `$DW playground clear` and go on.

## When they come back

`↩ Playground since HH:MM` comes with 次へ, or in Japanese with a late answer or their next message. What the walkthrough set up may have changed: compare branch, `git status`, services, Debug sessions, data and window ids with what the next step needs, rebuild what is missing, and `$DW say` what changed once the card closes. A page prepared with `--then` shows at 次へ, before that check: check before a Note, a Pause, an action or a page about the setup, and correct the page with `$DW explain <file.md> --page N` if it is wrong now.

`$DW end` removes the files `dw` made in projects, names those the user changed, and leaves them. Tell the user about those. The folders in the Record stay.
