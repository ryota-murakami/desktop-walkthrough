# dw debug: pause the IDE's debugger and explain each Pause

`dw debug` drives PhpStorm's own debugger and shows each Pause in the IDE, in the browser and on what the user has ON: a Note, and with pages an Explainer page, which goes behind the Explainer button beside a Note and comes to the front without one. `dw doctor` says whether the IDE's debugger answers.

Opening and placing the Debug browser, bringing the IDE forward and ending a session that closes a Debug browser are demonstrations: `dw act "<what to show>"` first, with the screen it needs (`--full <ide w-ID>` before `attach`, `--as-is "閉じるだけ"` before an end that closes the browser), `dw act --end` after the last GUI action.

For a prepared Pause, `dw pause <session> --at <file>:<line> --title "<title>" --meaning <file>` resumes that session, waits for any watched session to pause (`--first` only waits) and shows it as `dw debug show` does (`--no-page`: no page), leaving focus alone. Exit 78: with neither surface ON it printed the Pause for you to write (The rhythm of one Pause, 4). If two watched projects hold the file, give `--at` its full path. Exit 4: another line (nothing shown) or a cut Note (it stays). Exit 3: still running after 60 s; check the request, then wait again with `--first`.

Once a page renders, a prepared Pause is one background wait:

```sh
$DW wait-user --next --until-answered --then pause cart --at src/store.ts:42 --title "Save" --meaning save.md
```

## The rhythm of one Pause

1. `dw say` what you are about to do in the browser. Show it in a demonstration.
2. `dw debug wait` (60 s unless `--timeout`, 90 s at most). Exit 75 with a `running <names>` line: say so and wait again; without it, the user is typing or sent a message: do what its line says (`dw gate` waits for them), read any message, then wait again. Exit 130: stop pressed.
3. `dw act "<what paused>" --as-is "dw debug layout の並びのまま"`, then `dw front <the IDE window of the paused session>`; end it once the IDE is in front. Any other screen in `dw act` takes the free strip that `dw debug layout` keeps for the Note.
4. Show the Pause with `dw debug show <name> --title "<what runs here>" --meaning <file.md>`. It uses what the user has ON.
   - Without pages add `--no-page`. With Note ON the Note beside the line says it all.
   - With pages and Note OFF the page comes to the front.
   - With neither it ends with 78 and prints `paused: <file>:<line>`, the meaning and the values: write them beside the line with `dw annotate`, with Annotation OFF as text of your reply, and go on.

   In a few sentences: what the line does, why it runs now, what changes on screen next. Each Pause is a step of the Note's Stepper: leave the count out of the title. `--no-step` shows a Pause outside the run; showing a Pause again rewrites its step.
5. `dw say` where to look. After a page `dw wait-user --next`; beside a Note `dw wait-user --next --step`. After `dw annotate` go on: it came back when the words were read.
6. `dw debug resume <name>`, then step 2. The Note of that Pause goes with it (`--keep-note` leaves it).

`dw debug status` lists the sessions; `dw debug wait <name>` waits for one. `dw debug end` and `dw end` end every session, so no program stays paused, and remove dw's breakpoints, its state in `~/.local/state/desktop-walkthrough/debug/` and `.idea/runConfigurations/dw_debug_page.xml` if unchanged. The Debug browser's profile and login stay. `dw end` names a session that cannot end and exits 1.

If the user ends the walkthrough but keeps the Debug browser, run `dw end --keep-debug` (the browser, IDE sessions and records stay) and tell them about any paused program in `dw debug status`, to resume it in the IDE. Close the browser later only in a requested walkthrough, in a demonstration (`dw act "デバッグ用のブラウザを閉じます" --as-is "閉じるだけ"`), with `dw debug end`.

## Preparing a session

Open the project in the IDE first (File → Open, in a demonstration). Name each session (`fe`, `be`).

### JavaScript in the browser

```bash
$DW act "<what starts>" --full <ide w-ID>       # the IDE asks the user in a dialog: it should be in front
$DW debug attach fe --ide phpstorm --project <dir> --config @chrome --url http://localhost:3000/ \
  --break src/CartForm.tsx:31 --break src/CartForm.tsx:40
$DW debug layout <browser w-ID> <ide w-ID>      # the browser's w-ID is in attach's last line
```

- **Name a page's breakpoints at `attach`** (one `--break <file>:<line>` each): one added later with `dw debug break` pauses only in code loaded afterwards. No Pause: `dw debug end <name>`, then attach again with the point as `--break`.
- PhpStorm debugs a Chrome it opens itself, with a profile per origin.
- Give `--url` an address without a credential: it is written into `dw_debug_page.xml` while the session runs.
- **The IDE asks before it starts ("Confirm Command Execution"): the user answers.** Never press it: `dw say` that PhpStorm asks and let the user press Allow (`attach` waits up to 75 s). Brave mode is theirs to choose.
- The IDE's MCP server must be on (Settings | Tools | MCP Server). `DEBUG_AUTH`: copy the HTTP Stream config from there, its url into `DW_DEBUG_MCP_URL`, its headers as one JSON object into a mode 0600 file named by `DW_DEBUG_MCP_HEADERS_FILE`.

### PHP on the server

```bash
$DW debug attach be --ide phpstorm --project <dir> --config "<the PHP Remote Debug configuration's name>" --hold-limit 50 \
  --break app/Http/Controllers/CartController.php:42
$DW debug cookie XDEBUG_SESSION=<IDE key> --url http://localhost:8080
```

- The user makes the "PHP Remote Debug" run configuration once; dw does not set up Xdebug.
- The cookie's value is the configuration's IDE key (`PHPSTORM` by default), set in the Chrome the requests come from: attach the page session first. With page sessions on two origins and an address of neither, name the session: `--session <name>`.
- A cookie whose value is a credential: its name alone, the value on standard input (`printf '%s' "$value" | $DW debug cookie SID --url …`).
- After a `resume` the session stays `running` past the request's end: it listens for the next one.

## Values

`show` puts at most six values on the Note and the page: each `--values` entry (a name, a dotted path like `cart.items`, or an expression, comma-separated), then the names on the paused line. For a JavaScript frame PhpStorm lists none and dw evaluates the line's names: name what matters with `--values`.

A Handout shows secret-shaped values as `•••`. **The picture is not masked**: look at each one before a Handout is shared. A browser window off screen, and `show --no-page`, get no picture.

## The Hold limit

A paused server holds its request, and a proxy in front gives up after a while (nginx: 60 s). Give `attach` `--hold-limit SECONDS`: `show` prints the time left and a late `resume` warns with `DEBUG_HOLD`. Raise that timeout, or `dw debug resume <name> --keep-note` within the limit and let the user read after.

## The browser beside the IDE

`dw debug layout` gives the browser 42% of the screen's width (`--browser PERCENT`) and a strip under it to the Note (`--note PERCENT`). Zoom out (`⌘-`) an app that turns to its phone layout at that width. A window that did not take its frame is named (exit 1): try another `--browser` percent. A `dw ad click` by ref that does not return while its handler is paused: click with `dw click-xy`.

## Exit statuses and error codes

`0` done, `75` not yet (step 2), `130` stop pressed, `3` the HUD is closed, `1` failed: `dw: DEBUG_<CODE> <what and how to fix it>`, a usage error, or `stopped <name>` from a `wait` on an ended session.

- `DEBUG_NODE`: no Node 22 or newer, or no `packages/debug/dist/debug.mjs`
- `DEBUG_IDE`: the IDE's API does not answer, refused, or lacks a tool the command sends
- `DEBUG_AUTH`: the API answered 401 or 403, or the headers file is not mode 0600
- `DEBUG_CONFIG`: no such run configuration, no session started (its dialog was not answered), or `dw_debug_page.xml` changed
- `DEBUG_BREAKPOINT`: a missing file, a line past its end, or a refused breakpoint; at `dw debug end <name> --forget`: breakpoints that may be left in the IDE (remove them there)
- `DEBUG_STATE`: not paused, an unknown or taken name, a record with no debugger session (run `dw debug end <name>`), or a session already on that origin or configuration
- `DEBUG_BROWSER`: no Debug browser (or `--url`) for a command that needs one, or `dw debug cookie` cannot tell which session's Chrome (`--session <name>`)
- `DEBUG_HOLD`: a warning: paused past the Hold limit
