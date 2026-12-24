# Claude Code が hooks module を読み込む仕組み: Node の `dw` と source を共有できるか

Research for issue #288 (map: #286). Facts only, no decision. Checked on 2026-12-24 with Claude Code 2.1.358, Node v24.24.0 (`NODE_BIN` in `scripts/tools`) and this repository at `f59d55db`. File and line numbers are of that commit.

## Answer

Yes. One `.ts` file can be imported by both the hooks module and a `dw` that Node runs, with no build step. An experiment did it and tested the file from both sides ([The same file on both sides](#the-same-file-on-both-sides)).

The file, and every file it imports, must keep to what both loaders accept:

- It lies inside the plugin's folder, and is imported by relative path with the `.ts` extension.
- It uses only TypeScript syntax that Node can strip: no `enum`, no `namespace` with code, no parameter properties, no `<T>x` cast. Types are imported with `import type` or `type`.
- It imports no npm package and no Node built-in (`node:fs`). That rules out importing a value from `packages/protocol/src/index.ts`, which imports `zod`.
- It has no `import()`, no top-level `await`, no `using` and no decorator.
- It reaches files and processes only through what the caller hands it.

Bash cannot import it. As long as a `dw` command is bash, its copy of a rule stays.

## Sources

- **Docs**: `https://code.claude.com/docs/en/<page>.md`, read on 2026-12-24.
- **Types**: `claude-code.d.ts`, "Written by Claude Code 2.1.358", which Claude Code lays in `/private/tmp/claude-<uid>/bundled-skills/2.1.358/<hash>/plugin-authoring/types/`.
- **Guide**: `reference.md` of the `plugin-authoring` skill, same folder.
- **Node docs**: <https://github.com/nodejs/node/blob/v24.24.0/doc/api/typescript.md>.
- **Experiment**: a scratch plugin, run with `claude plugin validate <folder>` and `claude plugin test <folder>`. The output is quoted.

`claude plugin test` loads the plugin "by the engine's own host", in "an environment like the one a plugin's hooks run in" (Types, lines 33 to 36). `claude plugin validate` "runs the same static analysis on the hooks module's source that Claude Code runs when it loads a mod" (Docs, `plugins/mods/create`, "Check what Claude Code reads from your mod"). No experiment ran in a live session.

## 1. Runtime and TypeScript

### Runtime

- A hooks module runs in "an environment of its own: no DOM, no Node" (Types, lines 24 and 25). Installed mods share one worker thread (Docs, `plugins/mods/troubleshoot`, "it crashed the hooks worker").
- Claude Code's binary is built with Bun: `grep -a -o -E "Bun v[0-9]+\.[0-9]+\.[0-9]+"` on it prints `Bun v1.5.0`. The docs name no runtime.
- The module sees neither Bun nor Node. Experiment, printed from inside a hook:

  ```text
  process=undefined Bun=undefined require=undefined module=undefined Buffer=undefined setTimeout=function ... fetch=undefined WebAssembly=undefined URL=function TextEncoder=function AbortController=function crypto=object structuredClone=function ... console=object
  new Function: EvalError: Code generation from strings disallowed for this context
  ```

### TypeScript

- "You don't need Node.js, a bundler, or a build step, because Claude Code loads `.js` and `.ts` files directly" (Docs, `plugins/mods/create`).
- Claude Code transpiles each file. It does more than remove types: `enum` works. It rewrites the text: an error quotes `compiled line 1` with the types gone and `'` turned into `"`.
- The transpiler is Bun's. The docs do not say so; the error for a decorator shows it: `cannot import "bun:wrap" (from packages/shared/src/index.ts)`. `bun:wrap` is not in the source: the transpiler adds it for its helpers, and the loader then refuses it.
- The files are linked as separate ES modules, not bundled: `SyntaxError: Export named 'Word' not found in module '.../inner.ts'`, and "the environment links the entry alone as an async module".
- Node strips only. It replaces types with whitespace, ignores `tsconfig.json`, and needs `--experimental-transform-types` for `enum` and parameter properties (Node docs, "Type stripping"). Type stripping is stable since v24.12.0.
- Node "refuses to handle TypeScript files inside folders under a `node_modules` path" (Node docs, "Type stripping in dependencies"). The installed copy's path, `~/.claude/plugins/cache/desktop-walkthrough/desktop-walkthrough/<version>/`, has no `node_modules` in it.

### Syntax both sides accept

Experiment: the code stood in `packages/shared/src/index.ts`. A hooks module and a `dw.ts` run by Node both imported it.

| Syntax | Hooks module | Node v24.24.0 |
| --- | --- | --- |
| Types, `as const`, `satisfies` | works | works |
| `import { x, type T } from './inner.ts'` | works | works |
| `import.meta.url` | works (`file:///…`) | works (`file:///…`) |
| `enum`, `const enum` | works | `ERR_UNSUPPORTED_TYPESCRIPT_SYNTAX` |
| `namespace` with code | works | `ERR_UNSUPPORTED_TYPESCRIPT_SYNTAX` |
| Parameter property | works | `ERR_UNSUPPORTED_TYPESCRIPT_SYNTAX` |
| `<string>'x'` cast | works | `ERR_UNSUPPORTED_TYPESCRIPT_SYNTAX` |
| `import './inner'` without `.ts` | works | `ERR_MODULE_NOT_FOUND` |
| `import { x, T }`, where `T` is a type | refused: `Export named 'T' not found` | refused: `does not provide an export named` |
| `import x = require('./inner.ts')` | refused: `require is not defined` | `ERR_UNSUPPORTED_TYPESCRIPT_SYNTAX` |
| Decorator | refused: `cannot import "bun:wrap"` | `SyntaxError: Invalid or unexpected token` |
| `using` | refused: `cannot import "bun:wrap"` | works |
| Top-level `await` in an imported file | refused: `a top-level await in a file the entry imports` | works |
| `import()` | refused: `a dynamic import()` | not run |

`tsc` option `erasableSyntaxOnly` reports the syntax Node cannot strip (the Node docs recommend it). `tsconfig.base.json` has `verbatimModuleSyntax`, but neither `erasableSyntaxOnly` nor `allowImportingTsExtensions`.

### The `.ts` in an import

- Node needs it: "file extensions are mandatory in `import` statements" (Node docs, "Determining module system").
- Claude Code takes all four forms: `index.ts`, `index`, the folder, and `index.js` for a file named `index.ts` (experiment).
- `tsc` needs `allowImportingTsExtensions` for it. Without it, with the options of `scripts/typecheck-hooks` (TypeScript 7.0.2): `error TS5097: An import path can only end with a '.ts' extension when 'allowImportingTsExtensions' is enabled.` With it: exit 0.
- The files in `hooks/` import each other without the extension (`from './answers'`, `hooks/register.ts:3`). Node loads the files that import nothing at run time, and fails on the others:

  ```text
  answers: loaded 10 exports        mirror: ERR_MODULE_NOT_FOUND Cannot find module '/hooks/answers'
  commands: loaded 7 exports        register: ERR_MODULE_NOT_FOUND Cannot find module '/hooks/answers'
  rules: loaded 12 exports          rulesRecord: ERR_MODULE_NOT_FOUND Cannot find module '/hooks/rules'
  secrets: loaded 2 exports         timing: loaded 15 exports
  ```

  So Node can import `hooks/commands.ts` as it is today.

## 2. What a hooks module may import

Docs (`plugins/mods/create`): "Import only from files inside the plugin directory, by relative path. The one bare import allowed is `claude-code`, for types and a few helpers."

| Import | Result (experiment) |
| --- | --- |
| `../packages/shared/src/index.ts` | works |
| `../../outside.ts` | `it is outside the plugin's folder` |
| `./linked.ts`, a symlink to a file outside | `no such file under <plugin folder>` |
| `node:fs` | `a hooks module imports its own files by relative path and "claude-code", nothing else` |
| `tiny`, a package in the plugin's `node_modules` | same refusal |
| `@acme/shared`, a `paths` alias in `tsconfig.json` | same refusal |
| `#shared`, an `imports` entry in `package.json` | same refusal |
| `../node_modules/tiny/index.js`, by relative path | works |
| `./data.json` | `is not named like code and was not loaded` |
| `import type … from 'tiny'` or `'node:fs'` | works: the line is erased |

The refusal holds for every file in the import graph, not only for `register.ts`: `cannot import "zod" (from packages/protocol/src/index.ts)`.

Size: each file at most 1 MiB, the entry with all its imports at most 8 MiB (Types, lines 8027 to 8029).

### `packages/protocol` today

- The one import from `packages/` in `hooks/` is `hooks/mirror.ts:3`: `import type { LiveDocument, Row, Text, ToolCall, TranscriptDocument } from '../packages/protocol/src/index'`.
- It is erased, so it proves nothing about run-time imports from `packages/` in the installed copy. It only lets `scripts/typecheck-hooks` check the types.
- A value import from the same file fails, because `packages/protocol/src/index.ts:14` imports `zod`. Experiment, on a copy of `packages/protocol/src`: `cannot import "zod" (from packages/protocol/src/index.ts): a hooks module imports its own files by relative path and "claude-code", nothing else`.

### The installed copy

- `.claude-plugin/marketplace.json` has `"source": "./"`: the plugin's folder is the whole repository. `0.22.28` in `~/.claude/plugins/cache/desktop-walkthrough/desktop-walkthrough/` holds `packages/protocol/src/index.ts` and the other `packages/`, so a relative import from `hooks/` to `packages/*/src` stays inside the plugin's folder.
- It holds no `node_modules`. Claude Code installs npm packages into the copy only for a `bun.lock`, `npm-shrinkwrap.json` or `package-lock.json`, and skips `pnpm-lock.yaml` (Docs, `plugins/loading`, "When the dependency install runs").
- With such a lockfile the hooks module still could not import a package by its name.
- `zod` 4.6.7 itself runs in a hooks module when its files lie in the plugin's folder and the import is relative (`'../vendor/zod/index.js'`). Experiment: `zod true` from `safeParse`.

## 3. What code in a hooks module may do

- **No access of its own.** "The hooks module itself has no Node.js APIs, no timer globals such as `setTimeout`, and no network or file access of its own" (Docs, `plugins/mods/api`, "Reach files, processes, and the network"). It uses `$.fs`, `$.process`, `$.http`, `$.clock`, `$.env`.
- **`setTimeout`**: the docs and the experiment differ. Under `claude plugin test`, `setTimeout` exists in the module and fires. No code should count on it.
- **No sandbox.** "Mods aren't sandboxed", and "a process that a mod starts runs outside" the Bash sandbox (Docs, `plugins/mods/overview`). `{ sandbox: true }` on a `$.process` call asks for it (Guide, line 332).
- **Other mods can refuse a call.** `$.fs.read` and the like are events too, which a mod earlier in the chain can rewrite or refuse (Docs, `plugins/mods/api`).
- **Child processes.** `$.process.run` takes an argument list and no shell. Its timeout is 30 s by default and 10 minutes at most; it keeps 4 MiB each of stdout and stderr (Docs, `plugins/mods/reference`, "Limits"). `$.process.spawn` streams; `$.process.open` holds a child open. The Bridge uses `open` at `hooks/register.ts:943`.
- **Files.** `$.fs.read` and `$.fs.write` take 4 MiB at most (same table).
- **Time for a hook.** 40 s of its own time for one event since v2.1.339, 10 s before; time in `next` and in `$` calls does not count, `$.clock.sleep` does (same table). `docs/development/pitfalls.md:9` still says ten seconds.
- **Long work.** Start it in `session.start` and keep it going with `$.clock.every` or `$.clock.after` (Guide, "Work that outlives a dispatch"). A loop that never awaits can get the module unloaded (Docs, `plugins/mods/troubleshoot`, "it crashed the hooks worker").
- **How `$` is written.** Each call in full, `$.fs.read(…)`. `$` cannot be stored in a variable, taken apart or indexed by a computed name (Docs, `plugins/mods/create`). `$` can go to an imported function if that is declared with `function`; an imported arrow function is refused (v2.1.299 or later, same page).

### Files and shared code

Shared code can read files in two ways. Both passed in the experiment, in the hook and under Node:

```ts
// The caller hands over the one function that is needed
ownerWith({ read: async (file) => String(await $.fs.read(file)) }, home)
// The hook hands over $; Node hands over an object with the same shape
ownerOf($, home)
```

`import type { EngineInterface } from 'claude-code'` is erased by both loaders. For `tsc`, the declarations of `claude-code` are not in the repository (`scripts/typecheck-hooks:4`).

## 4. What `hooks/commands.ts` mirrors from `scripts/dw`

No piece needs a file, a process or an npm package: each is a list or a function over words. So each could stand in one shared module under points 1 and 2.

| In `hooks/commands.ts` | In `scripts/dw` | One shared module? |
| --- | --- | --- |
| `NOTE_VALUE_OPTIONS` (1533 to 1536, "Keep in sync with scripts/dw") and the walk over `note`'s words (1555 to 1561) | the option loop of `cmd_note` (7349 to 7376). Two more copies inside bash: `note_opens_code` (2589 to 2601) and `prepared_step_check` (3106 on) | Yes: the option names and how many values each takes |
| `ACT_SCREENS` (1185), `actOpensACard` (1194 to 1210), `actMovesWindows` (1213 to 1215) | `act_arguments` (2497 to 2525) | Yes: a function over the words. `act_arguments` ends the command with `die`; the hook needs only true or false |
| `wait-user`: `--button`, `--ok`, `--no` take a value, `--then` starts a step (1544 to 1551) | the option loop of `cmd_ask` (3376 to 3424) | Yes, as for `cmd_note` |
| `waitsForUser`: `ask`, `wait-user`, `act` open a card (1221 to 1233) | the dispatcher's `ask`, `wait-user` (11395, 11396) and `act` (11369) | Yes: these are names only |
| `HELD_SUBCOMMANDS` (890 to 908) | no list: each function that calls `gate` (`cmd_front` 3858, `cmd_press` 4002, …). `check_demonstration` (2616 on) has a list of its own for approval | Partly: the names can be shared. The two sides do not hold the same set (below) |
| `LIFECYCLE_SUBCOMMANDS` (1235), `startsAWalkthrough` (1662), `STARTING_TEXT` (1531) | the dispatcher (11374 on) and its `start\|resume\|go\|build` (11364) | Yes: these are names only |

The rest of `hooks/commands.ts` reads a Bash command line (quotes, here-documents, wrappers). `scripts/dw` has no counterpart: the shell does that before `dw` starts.

### Where the two sides differ today

Both sides read the same arguments. `waitsForUser` ran under Node, `act_arguments` was cut out of `scripts/dw` and ran in bash:

| Arguments | `waitsForUser` | `act_arguments` |
| --- | --- | --- |
| `"Orders" --full w-42` | `true` | `ok: full` |
| `"Orders" --full 42` | `true` | `42 is no window id` |
| `"Orders" --left w-1 --right w-1` | `true` | `--left and --right name the same window` |
| `"Orders"` | `false` | `name the screen the demonstration starts from` |

So the Bridge expects a card for two calls that end before a card. From reading the code:

- `dw note a.md --code=a.ts:3`: the Bridge takes `--code=` as the option (`hooks/commands.ts:1560`). `cmd_note` has no such form: its `*)` takes the word as the Note's text (7374).
- `dw diff show` calls `gate` (8422), so it waits while the user types. `diff` is not in `HELD_SUBCOMMANDS`.
- `HELD_SUBCOMMANDS` holds a command by its first word, so also forms for which `dw` calls no `gate`, such as `dw debug status` (9408).

### Mirrored pieces in the other files of `hooks/`

| In `hooks/` | In `scripts/dw` | One shared module? |
| --- | --- | --- |
| `timingTag` (`timing.ts:156`) | `timing_tag` in Perl (397 to 400) | Yes. Both give `4ae12bf2` for `sess-15`, `gen-1` |
| the closed list of events (`timing.ts:35`) | the list in the Perl reader (539) | Yes |
| `parseRulesList`, `rulePath` (`rules.ts:97`, `rules.ts:120`) | `rules_list` (11031 to 11044) | Yes |
| `EFFORT_SETTINGS`, `DEFAULT_EFFORT_SETTING` (`mirror.ts:680`, `mirror.ts:682`) | `effort_setting` (9597), `cmd_effort` (9610) | Yes |
| the state folder and its file names: `stateHome` (`timing.ts:167`), `paths` (`register.ts:245`) | `DW_HOME`, `BRIDGE` (204, 205) | The names yes. Reading `DW_HOME` differs: `$.env.get` there, `process.env` in Node |
| is a HUD running: `isHudAlive` by the age of `hud.alive` (`register.ts:276`) | `hud_alive` by the pid in `hud.pid` (354 to 360) | Not the same rule: a hooks module has no `kill -0` of its own |

### What would stop a shared module

- **Bash.** A command that is still bash cannot import it. It can start Node for the answer; this note did not measure that.
- **`zod`**, or any other npm package or Node built-in, anywhere in the shared file's import graph.
- **A missing `.ts`** in one import of that graph: the hooks module loads, Node does not.
- **`tsc`**: `scripts/typecheck-hooks` and `tsconfig.base.json` need `allowImportingTsExtensions`.

### A module that is shared already

`hooks/secrets.ts` imports nothing. `packages/debug` (`src/values.ts:8`, `src/pausePage.ts:10`) and `packages/handout` (`src/builder/main.ts:6` and six more files) import it by relative path, and Vite builds it into their `dist/`. `hooks/secrets.test.ts` tests it with `claude plugin test`. No file that `hooks/register.ts` reaches imports it.

## 5. How the hooks tests run

- `claude plugin test [directory]` runs every file under the folder whose name ends in `.test.ts` or `.test.tsx`, with no session, sign-in or network (Docs, `plugins/cli-reference`, "plugin test").
- A test file runs under the same loader and limits as a hooks module: no Node, no npm package. It may import `claude-code/testing` and the plugin's own files, "so you can unit test plain functions … without the kit" (Docs, `plugins/mods/test`).
- Here: `claude plugin test .` → `312 pass, 0 fail, Ran 312 tests across 4 files. [8.71s]`. The 70 `*.spec.ts` files were not run.
- **Names matter.** A test for Node named `*.test.ts`, anywhere under the plugin, fails that run. Experiment: `packages/dw/src/owner.test.ts: cannot import "node:assert/strict"`. `packages/debug/vitest.config.ts:5` already says so and takes `*.spec.ts`. In the experiment, files in `node_modules/` and in a folder that starts with `.` were left alone.
- **CI does not run the hooks tests.** `scripts/check:887` and the `test` script in `hooks/package.json` skip them without the `claude` CLI, and `.github/workflows/` installs none. CI runs `pnpm exec turbo run typecheck test build` (`desktop-walkthrough.yml:47`), which includes the vitest specs. So CI tests a shared module only through a `*.spec.ts`.

### The same file on both sides

Experiment: `packages/shared/src/owner.ts` and a table of cases, `packages/shared/src/cases.ts`. `hooks/owner.test.ts` (kit) and `packages/dw/src/owner.spec.ts` (`node:test`) import both with `.ts` in the path.

```text
$ claude plugin test <folder>
(pass) the shared module answers through the hook [7.97ms]
(pass) the shared module answers by itself, on the shared cases [0.29ms]
 2 pass
 0 fail
$ node --test packages/dw/src/owner.spec.ts
✔ the shared module under Node, on the shared cases (0.297209ms)
```

A table of cases is plain data, so both sides can read one table.

## Could not verify

- **A live session.** Every experiment ran under `claude plugin validate` and `claude plugin test`. The docs and the types say both use the loader of a session. No session here loaded a module that imports a value from outside `hooks/`.
- **The transpiler.** No doc names Bun or promises that `enum` keeps working. The evidence is the binary's text and the `bun:wrap` error. An update of Claude Code can change it.
- **`setTimeout` in a session.** The docs say it is absent. It is there under `claude plugin test`.
- **Vitest on the experiment's files.** The Node side ran with `node:test`. The workspace's specs run with vitest, which was not tried on a shared module that uses `.ts` in its imports.
- **One test file for both sides.** Not tried: `claude-code/testing` does not exist for Node.
