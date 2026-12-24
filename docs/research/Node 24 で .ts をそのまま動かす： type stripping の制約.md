# Node 24 で `.ts` をそのまま動かす: type stripping の制約

Research for issue [#287](https://github.com/ryota-murakami/desktop-walkthrough/issues/287), part of the map [#286](https://github.com/ryota-murakami/desktop-walkthrough/issues/286). Facts only: this file decides nothing.

- Date: 2026-12-24. Mac: Apple M4 Max, 16 cores, macOS 27.3.1.
- Node: `NODE_BIN` in `scripts/tools`, `~/.vite-plus/bin/node`, which ran v24.24.0 (amaro 1.1.11).
- "Observed" marks what a command printed on this Mac. `…` stands for the scratch folder.
- For Node 22 and 26, I ran the official builds v22.12.0, v22.24.0 and v26.15.1 from nodejs.org, checksums verified.

## Short answer

Yes. Node 24.24.0 runs `.ts` files with no flag, no warning and no build step, also from the installed plugin's folder. The code must keep to TypeScript that Node can erase, name every imported file with its `.ts` extension, and import no npm package.

With 10,402 lines (`scripts/dw` has 11,416), a start takes about 92 to 103 ms as 200 `.ts` modules and 32 to 36 ms as one bundled `.mjs`. A warm compile cache brings the `.ts` modules to 54 to 60 ms.

## 1. Status, warnings and flags

| Fact | Source |
| --- | --- |
| On by default: since v23.6.0, and since v22.18.0 on the 22 line | [typescript.html, v24.24.0](https://nodejs.org/docs/v24.24.0/api/typescript.html), [typescript.html, v26](https://nodejs.org/docs/latest-v26.x/api/typescript.html) |
| Stable ("Stability: 2") since v24.12.0 | [typescript.html, v24.24.0](https://nodejs.org/docs/v24.24.0/api/typescript.html) |
| No experimental warning since v24.3.0 | same page; observed: a run of a `.ts` file wrote 0 bytes to standard error |
| No type check: a file with a type error runs | same page ("no type checking is performed"); observed with `const n: number = 'not a number'` |

Flags in v24.24.0:

| Flag | What it does | Source |
| --- | --- | --- |
| `--no-strip-types` | Turns the feature off. A `.ts` file then fails with `ERR_UNKNOWN_FILE_EXTENSION`. Works in `NODE_OPTIONS` too. | [cli.html](https://nodejs.org/docs/v24.24.0/api/cli.html#--no-strip-types); observed |
| `--no-experimental-strip-types` | The old name, still accepted. | same; observed |
| `--strip-types`, `--experimental-strip-types` | Already on, so no change. The second is an alias of the first. | [node_options.cc, L1192-L1197](https://github.com/nodejs/node/blob/v24.24.0/src/node_options.cc#L1192-L1197) |
| `--experimental-transform-types` | Also runs `enum`, `namespace` with code and parameter properties. Turns on `--enable-source-maps`. "Release candidate" (1.2), and prints `ExperimentalWarning: Transform Types is an experimental feature`. | [cli.html](https://nodejs.org/docs/v24.24.0/api/cli.html#--experimental-transform-types), [node_options.cc, L1198-L1204](https://github.com/nodejs/node/blob/v24.24.0/src/node_options.cc#L1198-L1204); warning observed |

**Node 26 removed `--experimental-transform-types`** ([typescript.html, v26](https://nodejs.org/docs/latest-v26.x/api/typescript.html): "v26.0.0: Removed"). Observed on v26.15.1: `bad option: --experimental-transform-types`.

## 2. Syntax and imports

### Syntax

Observed, one small file per row, Node 24.24.0. The docs list the same limits under [TypeScript features](https://nodejs.org/docs/v24.24.0/api/typescript.html#typescript-features); [`erasableSyntaxOnly`](https://www.typescriptlang.org/tsconfig/#erasableSyntaxOnly) lists all but decorators.

| Syntax | Default | With `--experimental-transform-types` |
| --- | --- | --- |
| `enum`, `const enum` | `ERR_UNSUPPORTED_TYPESCRIPT_SYNTAX` | runs |
| `namespace` with code | `ERR_UNSUPPORTED_TYPESCRIPT_SYNTAX` | runs |
| `module A { … }` | `ERR_UNSUPPORTED_TYPESCRIPT_SYNTAX` ("Use `namespace` instead") | same error |
| Parameter properties, `constructor(readonly dir: string)` | `ERR_UNSUPPORTED_TYPESCRIPT_SYNTAX` | runs |
| `import fs = require('node:fs')` | `ERR_UNSUPPORTED_TYPESCRIPT_SYNTAX` | runs in `.cts`; in an ES module `require is not defined` |
| `import T = N.T` | `ERR_UNSUPPORTED_TYPESCRIPT_SYNTAX` | `ReferenceError` when `N` holds only types |
| `export =` | `ERR_UNSUPPORTED_TYPESCRIPT_SYNTAX` | runs in `.cts` |
| `<number>value` | `ERR_UNSUPPORTED_TYPESCRIPT_SYNTAX` ("use the 'as' syntax") | runs |
| Decorators | `SyntaxError: Invalid or unexpected token` | same error |
| `.tsx` file | `ERR_UNKNOWN_FILE_EXTENSION` | same error |

These run by default (observed): `interface`, `type`, `as`, `satisfies`, `!`, generics, overloads, `abstract`, `override`, `declare` fields, `declare enum`, a `namespace` that holds only types, `import type`, `import { fn, type T }`.

Such an error appears when Node loads that file, not before. `tsc` reports most of it earlier with `erasableSyntaxOnly`, which Node's docs recommend for TypeScript 5.8 or newer ([Type stripping](https://nodejs.org/docs/v24.24.0/api/typescript.html#type-stripping)).

### Imports

| Rule | Source |
| --- | --- |
| Node reads no `tsconfig.json`. `paths` therefore fails: observed `ERR_MODULE_NOT_FOUND: Cannot find package '@/types.ts'`. | [typescript.html](https://nodejs.org/docs/v24.24.0/api/typescript.html#type-stripping) |
| The nearest replacement is `imports` in `package.json`, with names that start with `#`. Observed: `"#types": "./types.ts"` works. | [Paths aliases](https://nodejs.org/docs/v24.24.0/api/typescript.html#paths-aliases), [Subpath imports](https://nodejs.org/docs/v24.24.0/api/packages.html#subpath-imports) |
| The extension is required and must be the real one. `./types.ts` works; `./types` and `./types.js` fail with `ERR_MODULE_NOT_FOUND`, a folder with `ERR_UNSUPPORTED_DIR_IMPORT` (observed). | [Determining module system](https://nodejs.org/docs/v24.24.0/api/typescript.html#determining-module-system) |
| A type needs the `type` keyword. Without it: `SyntaxError: The requested module './types.ts' does not provide an export named 'Cart'` (observed). `verbatimModuleSyntax` makes `tsc` report it. | [Importing types without `type` keyword](https://nodejs.org/docs/v24.24.0/api/typescript.html#importing-types-without-type-keyword) |
| `.ts` follows `"type"` of the nearest `package.json`, as `.js` does; `.mts` is always ESM, `.cts` always CommonJS. | [Determining module system](https://nodejs.org/docs/v24.24.0/api/typescript.html#determining-module-system) |
| With a `package.json` that has no `"type"`, an ESM `.ts` file runs but prints a `MODULE_TYPELESS_PACKAGE_JSON` warning (observed). | [get_format.js, L193-L213](https://github.com/nodejs/node/blob/v24.24.0/lib/internal/modules/esm/get_format.js#L193-L213) |
| `tsc` accepts `.ts` in a specifier with `allowImportingTsExtensions`, allowed only with `noEmit` or `emitDeclarationOnly`. | [tsconfig reference](https://www.typescriptlang.org/tsconfig/#allowImportingTsExtensions) |

### What this repository's TypeScript does today

I passed each `.ts` file of `git ls-files` (commit `f59d55db`) through `module.stripTypeScriptTypes()`:

- 199 of 205 pass. Six fail, all for parameter properties: `backend.ts`, `demonstration.ts`, `jetbrains.ts`, `mcp.ts` and `state.ts` in `packages/debug/src/`, and `packages/codepreview/src/explainSelection.spec.ts`.
- By a regular expression over the same files, 359 relative specifiers have no extension and 2 end in `.ts`. The rule above refuses all 359.
- `tsconfig.base.json` sets `noEmit` and `verbatimModuleSyntax`, and neither `erasableSyntaxOnly` nor `allowImportingTsExtensions`.

## 3. Folders Node refuses

| Case | Result | Source |
| --- | --- | --- |
| A `.ts` file under a `node_modules` folder | `ERR_UNSUPPORTED_NODE_MODULES_TYPE_STRIPPING` | [Type stripping in dependencies](https://nodejs.org/docs/v24.24.0/api/typescript.html#type-stripping-in-dependencies); observed |
| Any other folder | Runs. The check is one regular expression on the path, `/^(?:.*)[\\/]node_modules[\\/]/`. | [util.js, L541-L545](https://github.com/nodejs/node/blob/v24.24.0/lib/internal/util.js#L541-L545), [typescript.js, L188](https://github.com/nodejs/node/blob/v24.24.0/lib/internal/modules/typescript.js#L188) |
| A workspace package linked into `node_modules` (what pnpm does) | Runs, because Node takes the real path. With `--preserve-symlinks` it fails. | observed |

**The installed plugin's path is fine.** `~/.claude/plugins/cache/desktop-walkthrough/desktop-walkthrough/0.22.28/…` does not match that expression (observed: `false`). A `.ts` program ran from a scratch folder with the same path below `.claude/` (observed).

What does limit the installed copy:

- **No npm package.** The copy has no `node_modules`, so `import { z } from 'zod'` fails with `ERR_MODULE_NOT_FOUND` (observed in the copy's stand-in). `@dw/protocol` needs `zod` (`packages/protocol/package.json`). A bundle puts such code inside the file.
- **No workspace name.** `@dw/protocol` resolves through `node_modules`, so it fails there too (not run; same rule as `zod`). A relative path resolves. A `#` name comes from the nearest `package.json` and maps to files of that package or to npm packages.
- `"type": "module"` is in the copy's root `package.json` (observed), so its `.ts` files load as ESM.

## 4. Start-up time

### Method

A script made the same program in several forms: `main` imports every module, and each module imports one other. Each module has about 50 lines (types, four functions, comments). Sizes: 1 file with 53 lines; 50 modules with 2,602 lines; 200 modules with 10,402 lines (`scripts/dw` has 11,416). The `.js` modules are the stripped `.ts` modules. `rolldown` 1.2.19 made the bundle, not minified.

A Node script started each form with `spawnSync`, 40 times, all forms in turn, and timed the whole process. I ran it twice; the load average was 2.8 and then 6.0. Each cell gives both medians in ms, first run / second run.

### Results

| Program | 1 module | 50 modules | 200 modules |
| --- | --- | --- | --- |
| `.ts` modules | 52.9 / 58.6 | 70.4 / 77.6 | 92.0 / 102.6 |
| `.js` modules | 26.2 / 29.4 | 33.4 / 37.8 | 48.7 / 54.1 |
| One bundled `.mjs` | 25.7 / 29.2 | 27.1 / 31.4 | 31.8 / 35.7 |
| The same code in one `.ts` file | 52.1 / 57.4 | 69.1 / 76.1 | 74.9 / 81.6 |
| `.ts` modules, warm `NODE_COMPILE_CACHE` | 26.1 / 29.5 | 34.5 / 38.2 | 54.2 / 60.1 |
| `.js` modules, warm `NODE_COMPILE_CACHE` | 25.4 / 29.3 | 33.5 / 37.2 | 50.5 / 55.5 |
| Bundled `.mjs`, warm `NODE_COMPILE_CACHE` | 25.4 / 29.7 | 27.4 / 30.8 | 31.0 / 34.1 |
| One `.ts` file, warm `NODE_COMPILE_CACHE` | 25.8 / 29.4 | 27.0 / 30.4 | 31.3 / 35.1 |
| `.ts` modules, warm `enableCompileCache()` | 25.7 / 29.4 | 34.2 / 38.2 | 54.6 / 59.4 |

| Baseline | Median |
| --- | --- |
| `node -e 0` through `NODE_BIN` | 23.7 / 27.3 |
| `node -e 0`, the Node binary itself | 20.4 / 23.0 |
| Empty `.mjs` | 23.5 / 27.2 |
| Empty `.ts` | 46.1 / 51.9 |

What the numbers say:

- The first `.ts` file costs about 23 to 25 ms, even an empty one. Node loads its TypeScript parser only when it needs it ([typescript.js, L45-L49](https://github.com/nodejs/node/blob/v24.24.0/lib/internal/modules/typescript.js#L45-L49)); the parser is SWC as WebAssembly ([amaro README](https://github.com/nodejs/amaro#readme)).
- The number of files costs time by itself: 200 `.js` modules take about 17 to 18 ms more than the bundle.
- At 200 modules the `.ts` form takes about 60 to 67 ms more than the bundle on each start. With a warm cache for both, about 23 to 26 ms more.

### Compile cache

- It exists: `NODE_COMPILE_CACHE=<folder>` or `module.enableCompileCache()`, both for CommonJS, ESM and TypeScript modules ([Module compile cache](https://nodejs.org/docs/v24.24.0/api/module.html#module-compile-cache)). No longer experimental since v24.15.0 ([`enableCompileCache`](https://nodejs.org/docs/v24.24.0/api/module.html#moduleenablecompilecacheoptions)).
- **It helps `.ts` on Node 24**: it keeps the stripped text too, so a warm start skips the parser ([typescript.js, L195-L207](https://github.com/nodejs/node/blob/v24.24.0/lib/internal/modules/typescript.js#L195-L207)). Observed with `NODE_DEBUG_NATIVE=COMPILE_CACHE`: `retrieving transpile cache for StrippedTypeScript … success`.
- **Node 22.24.0 keeps only the V8 code** (observed: entries for `ESM`, none for `StrippedTypeScript`), so it strips the types on every start.
- The first start, which writes the cache, is slower: 174.0 / 167.7 ms for the 200 `.ts` modules.
- A changed absolute path starts cold by default ([Portability](https://nodejs.org/docs/v24.24.0/api/module.html#portability-of-the-compile-cache)). Observed: the same 200 modules copied to a second folder took 176 ms, then 58 ms, and the cache grew from 1.6 MB to 3.2 MB. The plugin's folder has the version in its path, so each new version starts cold and leaves the old entries.
- `enableCompileCache()` covers only modules loaded after the call. The measured entry was a small `.mjs` that calls it, then runs `await import('./ts/main.ts')`.
- Without a folder it uses `os.tmpdir()/node-compile-cache` (same page).

## 5. Other effects on a CLI

### `NODE_BIN` is a shim, and the current folder can change the Node version

`~/.vite-plus/bin/node` is a symlink to `vp` (Vite+), not to a Node binary (observed). In managed mode, the shim looks for `.node-version`, `devEngines.runtime`, `engines.node` and `.nvmrc` from the **current folder** upward, and downloads a version it does not have ([Vite+, Environment](https://viteplus.dev/guide/env)).

Observed with `vp env current --json`, without `VP_NODE_VERSION`:

| Current folder | Node it picks |
| --- | --- |
| No pin | 24.24.0 (the default) |
| `.node-version` with `22.24.0` | 22.24.0 |
| `package.json` with `"engines": { "node": "^20.0.0" }` | 20.20.2 |

This session had `VP_NODE_VERSION=24.24.0`, which overrides the folder. So a `dw` started in a project such as `acme/shop` runs on that project's Node when the variable is not set. Before v22.18.0 a `.ts` file does not load there without a flag; the bundled `.mjs` of section 4 runs on v22.12.0 (observed).

### Node 22 (the stated minimum) and Node 24

`dw debug` accepts Node `>=22`; the root `package.json` says `>=22.12`.

| | v22.12.0 | v22.24.0 | v24.24.0 |
| --- | --- | --- | --- |
| `.ts` with no flag | `ERR_UNKNOWN_FILE_EXTENSION` | runs | runs |
| With `--experimental-strip-types` | runs, prints an `ExperimentalWarning` | runs | runs |
| `namespace` with types only | fails with the flag | runs | runs |
| `import.meta.main` | `undefined` | `true` | `true` |
| `using` | `SyntaxError` with the flag | `SyntaxError` | runs |
| Stripped text in the compile cache | no | no | yes |

All observed. Type stripping is a "Release candidate" (1.2) on the 22 line ([typescript.html, v22](https://nodejs.org/docs/latest-v22.x/api/typescript.html)). Node adds no polyfill and does not lower newer JavaScript ([typescript.html](https://nodejs.org/docs/v24.24.0/api/typescript.html#typescript-features)); a bundler with a `target` can.

### Stack traces and source maps

- Stripping puts spaces where the types were, so line and column stay right with no source map ([Source maps](https://nodejs.org/docs/v24.24.0/api/typescript.html#source-maps)). Observed: `at fail (…/cli/fail.ts:6:52)`, the true place.
- The bundle without a source map names its own lines: `at fail (…/cli/out.mjs:7:8)`. With an inline source map and `--enable-source-maps`: `…/cli/fail.ts:6:52` (both observed). `packages/debug/vite.config.ts` sets `sourcemap: false`.

### `import.meta`

- `import.meta.dirname`, `.filename`, `.url`, `.resolve()` and `.main` work in `.ts` (observed). `.main` is new in v24.2.0 and at "Early development" (1.0) ([esm.html](https://nodejs.org/docs/v24.24.0/api/esm.html#importmetamain)).
- In a bundle, `dirname` and `filename` are the bundle's, not the source file's (observed). Code that finds other files from `import.meta.dirname` gives another path in each form.

### JSON imports

`import shop from './shop.json' with { type: 'json' }` works in `.ts`. The attribute is required: without it, `ERR_IMPORT_ATTRIBUTE_MISSING` (observed; [JSON modules](https://nodejs.org/docs/v24.24.0/api/esm.html#json-modules)). JSON modules are no longer experimental since v22.12.0 (same section).

### Shebang and file name

- `#!/usr/bin/env node` on an executable `.ts` file works (observed). It takes `node` from `PATH`, not `NODE_BIN`.
- **A file with no extension is not TypeScript.** The same code in a file without an extension fails with a `SyntaxError` (observed). A command named `dw` must be a wrapper, or a symlink to a `.ts` file: `node <symlink>` works (observed). The installed copy keeps the repository's symlinks (observed: `skills/desktop-walkthrough/SKILL.md`).

### Tools of Node

- **`node --check` gives wrong answers for `.ts`.** The docs call it unsupported, with the REPL and `inspect` ([Non-file forms of input](https://nodejs.org/docs/v24.24.0/api/typescript.html#non-file-forms-of-input)). Observed: exit 1 for the valid `const a: number = 1`, exit 0 for an ESM file with a real syntax error.
- `node -e` and standard input accept types (observed; same section).
- `node --test` finds `*.test.ts` by itself ([test.html](https://nodejs.org/docs/v24.24.0/api/test.html#running-tests-from-the-command-line)).
- `module.stripTypeScriptTypes()` still prints an `ExperimentalWarning` in v24.24.0 (observed). Loading a `.ts` file does not use it.

## Could not verify

- What sets `VP_NODE_VERSION` in this session, and whether every session of Claude Code has it. I checked which version the shim picks with `vp env current`; I did not start a program through the shim in a pinned folder, because it would download that Node.
- The real program: the numbers come from generated modules. The start time of a TypeScript `dw` depends on its own modules and on what it does at start.
- Times on a Mac under heavy load, or with a cold disk cache.
- The installed plugin's folder itself: I wrote nothing into it. The run used a stand-in folder, and the path test used Node's own expression.
