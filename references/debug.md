# dw debug: pause the IDE's debugger and explain each Pause

`dw debug` drives PhpStorm's own debugger. At each breakpoint it shows the Pause in the IDE, the browser and a Note with what the line does and the values it holds. With pages, `show` also adds an Explainer page and closes the panel if it still shows that Pause. Selecting another page or correcting the Pause keeps the panel open. `dw debug` needs Node 22 or newer. `dw doctor` says whether Node and the IDE's debugger answer.

Opening and placing the Debug browser or bringing the IDE forward are demonstrations. Start with `dw act "<what to show>"`. End with `dw act --end` after the last GUI action. Ending a session that closes a Debug browser needs a demonstration too.

For a prepared Pause, `dw pause <session> --at <file>:<line> --title "<title>" --meaning <file>` resumes that session, then waits for any watched session to pause. `--first` only waits. It checks the line again in `dw debug show`. It leaves focus alone. To bring the IDE forward, ask for a demonstration separately. Add `--no-page` for a Note alone. A different line shows nothing. A cut Note stays on screen. Both exit 4. A 60 s wait that finds only running sessions exits 3. Check the request and wait again with `--first`.

If the next Pause is ready when a page renders, run one background wait.

```sh
$DW wait-user --read "Read the introduction" --until-answered --then pause cart --at src/store.ts:42 --title "Save" --meaning save.md
```

## The rhythm of one Pause

1. `dw say` what you are about to do in the browser. Show it in a demonstration.
2. `dw debug wait` (60 s unless `--timeout`, 90 s at most). Exit 75 with a `running <names>` line: say so and wait again. Exit 130: the user pressed stop. Exit 75 without that line: the user is typing or sent a message. Do what the command's line says (`dw gate` waits for them), read the message if one came, then wait again.
3. Start a demonstration for `dw front <the IDE window of the paused session>` and end it once the IDE is in front.
4. Show the Pause according to the user's choice at the start.
   - **「Prompt card で補足しながら実演」** (no pages) — `dw debug show <name> --title "<what runs here>" --meaning <file.md> --no-page` keeps the Note and skips the Explainer page.
   - **With pages** — `dw debug show <name> --title "<what runs here>" --meaning <file.md>` shows the Note and adds the page.

   Explain in a few sentences what the line does, why it runs now and what changes on screen next. Each Pause is a step in the Note's Stepper. Leave the count out of the title. `--no-step` shows a Pause outside the run. Showing the same Pause again rewrites its step.
5. `dw say` where to look, then `dw wait-user --read --step`. After `--no-step`: `dw wait-user --read "<what to read>"`.
6. `dw debug resume <name>`, then step 2. The Note of that Pause goes with it (`--keep-note` leaves it).

`dw debug status` lists the sessions. `dw debug wait <name>` waits for one. `dw debug end` and `dw end` normally end every session so no program stays paused. If a session cannot end, `dw end` names it and exits 1.

If the user declines to close the Debug browser and wants to end the walkthrough, use `dw end --keep-debug` in the owning session. It leaves the browser, IDE sessions and their records intact. Check `dw debug status` and tell the user about any paused program so they can resume it in the IDE. To close the browser later, wait for a requested walkthrough and get approval with `dw act` before `dw debug end`.

## Preparing a session

The project is open in the IDE (File → Open in a demonstration). A session has a name you choose (`fe`, `be`).

### JavaScript in the browser

```bash
$DW front <ide w-ID>                            # the IDE asks the user in a dialog: it should be in front
$DW debug attach fe --ide phpstorm --project <dir> --config @chrome --url http://localhost:3000/ \
  --break src/CartForm.tsx:31 --break src/CartForm.tsx:40
$DW debug layout <browser w-ID> <ide w-ID>      # the browser's w-ID is in attach's last line
```

- **Name a page's breakpoints at `attach`**, one `--break <file>:<line>` each. One added later with `dw debug break` pauses only in code the page loads afterwards. When a Pause does not come: `dw debug end <name>`, then attach again with the point as `--break`.
- PhpStorm debugs a Chrome it opens itself, with a profile per origin (a login survives). One session per origin and per run configuration: a second is refused (`DEBUG_STATE`).
- Give `--url` an address without a credential in it: it is written into `.idea/runConfigurations/dw_debug_page.xml` while the session runs.
- **The IDE asks before it starts ("Confirm Command Execution"), and the user answers.** Never press it: `dw say` that PhpStorm asks, and let the user press Allow (`attach` waits up to 75 s). Brave mode (Settings | Tools | MCP Server) is theirs to choose.
- The IDE's MCP server must be on (Settings | Tools | MCP Server). `DEBUG_AUTH`: copy the HTTP Stream config from there, its url into `DW_DEBUG_MCP_URL`, its headers as one JSON object into a file of mode 0600 named by `DW_DEBUG_MCP_HEADERS_FILE`.
- WebStorm has no Debugger MCP Toolset: use PhpStorm.

### PHP on the server

```bash
$DW debug attach be --ide phpstorm --project <dir> --config "<the PHP Remote Debug configuration's name>" --hold-limit 50 \
  --break app/Http/Controllers/CartController.php:42
$DW debug cookie XDEBUG_SESSION=<IDE key> --url http://localhost:8080
```

- The user makes the "PHP Remote Debug" run configuration once. dw does not install or configure Xdebug.
- The cookie's value is the configuration's IDE key (`PHPSTORM` by default). It is set in the Chrome the requests come from, so attach the page session first. With page sessions on two origins and an address of neither, name the session: `--session <name>`.
- A cookie whose value is a credential: give its name alone and the value on standard input (`printf '%s' "$value" | $DW debug cookie SID --url …`).
- After a `resume` the session stays `running` when the request ends: it listens for the next request.

## Values

`show` puts at most six values on the Note and the page: first each `--values` entry (a name, a dotted path like `cart.items`, or an expression, separated by commas), then the names on the paused line. PhpStorm lists no values for a JavaScript frame, so dw evaluates the names on the line: name what matters with `--values`. A Pause in a file outside the session's project lists its values under its position.

The Note and the page show every value as it is. For a Handout, a value whose name sounds like a secret (`token`, `password`, `session` and the like), every secret-shaped text, and `$_ENV`, `$_SERVER`, `$_COOKIE` and `$_SESSION` are `•••`: the page then holds both forms, in a `hud-only` and a `handout-only` block. **The picture is not masked**: it shows what the page shows, so look at each one before a Handout is shared. A browser window that is not on screen, and a `show --no-page`, get no picture.

## The Hold limit

A paused server holds its request, and what stands in front of it gives up after a while (nginx: 60 s). Tell `attach` with `--hold-limit SECONDS`: `show` then prints how long is left, and a `resume` that comes too late warns with `DEBUG_HOLD`. Raise the timeout for the walkthrough, or `dw debug resume <name> --keep-note` within the limit and let the user read afterwards.

## The browser beside the IDE

`dw debug layout` gives the browser 42% of the screen's width (`--browser PERCENT`) and leaves a strip under it for the Note (`--note PERCENT`). An app that turns to its phone layout at that width keeps its desktop layout zoomed out (`⌘-`). A window that did not take its frame is named and the command exits 1: try another `--browser` percent. If a `dw ad click` by ref does not return while its handler is paused, send the click with `dw click-xy`.

## Exit statuses and error codes

`0` done, `75` not yet (see step 2), `130` the user pressed stop, `3` the HUD is closed, `1` failed: `dw: DEBUG_<CODE> <what and how to fix it>`, a usage error, or `stopped <name>` from a `wait` on a session that has ended.

| Code | Cause |
| --- | --- |
| `DEBUG_NODE` | no Node 22 or newer, or `packages/debug/dist/debug.mjs` is missing |
| `DEBUG_IDE` | the IDE's API does not answer, refused the request, or lacks a tool the command sends (the message names it) |
| `DEBUG_AUTH` | the IDE's API answered 401 or 403, or the headers file is not mode 0600 |
| `DEBUG_CONFIG` | the run configuration does not exist, the IDE started no session (its dialog was not answered), or `dw_debug_page.xml` is not as dw wrote it |
| `DEBUG_BREAKPOINT` | a file is missing, a line is past the end of its file, or the IDE refused a breakpoint; at `dw debug end <name> --forget`: the breakpoints that may be left in the IDE (remove them there) |
| `DEBUG_STATE` | the session is not paused, its name is unknown or taken, its record has no debugger session (run `dw debug end <name>`), or a session already debugs that origin or runs that configuration |
| `DEBUG_BROWSER` | the command needs a Debug browser (or `--url`) and has none, or `dw debug cookie` cannot tell which session's Chrome is meant (`--session <name>`) |
| `DEBUG_HOLD` | a warning, not a failure: the session stayed paused longer than its Hold limit |

## What it leaves behind

- `~/.local/state/desktop-walkthrough/debug/`: the sessions' state, removed by `dw debug end`. The Claude Code plugin and the Antigravity plugin share it: update them together.
- In a project where `dw debug end` did not run: `.idea/runConfigurations/dw_debug_page.xml`. Run `dw debug end`: it removes the file as dw wrote it and keeps one the user changed. dw removes only the breakpoints it set.
- The Pauses' pictures are in the record's `images/`.
