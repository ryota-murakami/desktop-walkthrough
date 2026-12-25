# TS の dw say の起動時間を測る： bundle と .ts 直接

Throwaway code for issue [#291](https://github.com/ryota-murakami/desktop-walkthrough/issues/291) of the map [#286](https://github.com/ryota-murakami/desktop-walkthrough/issues/286). It is never merged.

- `src/`: `dw say` in TypeScript, without `--near`. It reads and writes the same files as `cmd_say` and the dispatcher of `scripts/dw` (commit `f59d55db`). Paths a usual call does not take (starting the HUD again, writing `owner.pid`, copying the Mirror page) end with status 70.
- `tools/prepare.ts`: a copy of the plugin with no `node_modules`, as Claude Code installs it, and every form built into it. "whole dw" adds 200 generated modules (12,399 lines, 640 KB; `scripts/dw` has 11,416 lines, 671 KB).
- `tools/same.ts`: 16 cases, each form against bash: exit status, output, and every file of the state folder and the Record.
- `tools/measure.ts`: times the whole process, all forms in turn, in a new order each round.
- `tools/first.ts`: the first run of files that were just copied.

A `sleep` stands for the HUD: `dw say` only asks whether its pid lives. Nothing is drawn.

## Run it

```sh
node tools/measure.ts <absolute scratch folder> --prepare
node tools/same.ts <the same folder>
node tools/measure.ts <the same folder> 60
node tools/first.ts <the same folder>
```

It needs Node 24.24.0, Bun 1.5.0, and the root `node_modules` of the checkout this worktree belongs to (rolldown 1.2.19).

## Results (2026-12-26, Apple M4 Max, macOS 27.3.1)

`same.ts`: 272 comparisons with bash, 0 different.

`measure.ts`, 60 runs each, in ms. The load average was 17 before and 12 after: other programs ran on the Mac.

| Size | Way | Fastest | Median | p95 | `dw.in` to `dw.out`, median |
| --- | --- | --- | --- | --- | --- |
| today | bash `scripts/dw` | 55.2 | 59.6 | 67.7 | 28 |
| say alone | Node, `.ts` | 64.0 | 66.7 | 71.1 | 2 |
| say alone | Node, bundle | 31.0 | 33.2 | 40.3 | 2 |
| say alone | Node without the Vite+ shim, bundle | 26.5 | 28.3 | 32.5 | 1 |
| say alone | Bun, `.ts` | 12.9 | 14.0 | 22.5 | 3 |
| say alone | Bun, bundle | 12.8 | 13.6 | 17.7 | 3 |
| say alone | `bun compile`, executable | 10.2 | 10.9 | 16.6 | 3 |
| say alone | `bun compile --no-compile-runtime` | 10.3 | 11.2 | 16.8 | 3 |
| whole dw | Node, `.ts` | 102.2 | 106.7 | 116.2 | 2 |
| whole dw | Node, bundle | 33.3 | 35.3 | 41.6 | 2 |
| whole dw | Node without the Vite+ shim, bundle | 28.4 | 30.6 | 37.4 | 1 |
| whole dw | Bun, `.ts` | 16.5 | 17.8 | 25.2 | 3 |
| whole dw | Bun, bundle | 14.3 | 15.6 | 22.0 | 3 |
| whole dw | `bun compile`, executable | 10.6 | 11.5 | 17.1 | 3 |
| whole dw | `bun compile --no-compile-runtime` | 10.3 | 11.2 | 16.5 | 3 |
| whole dw | bash launcher, then Node, bundle | 35.7 | 38.0 | 44.3 | 2 |
| whole dw | bash launcher, then Bun, bundle | 17.1 | 18.4 | 21.7 | 3 |
| whole dw | bash launcher, then the `bun compile` executable | 13.4 | 14.6 | 19.7 | 3 |
| baseline | `/usr/bin/true` | 1.0 | 1.2 | 1.4 | |

Two earlier runs (100 and 50 each) gave medians within 3.5 ms of these. They passed `DW_SKILL_DIR` to bash too, which saves it the search for its own folder: 57.4 and 57.0 ms.

`first.ts`, whole dw, 8 rounds, in ms (bash gets `DW_SKILL_DIR` here, as its copy lies outside the plugin's folder):

| Way | First run of a new file, median | Slowest | Second run, median |
| --- | --- | --- | --- |
| bash `scripts/dw` | 53 | 60 | 53 |
| Node, bundle | 34 | 37 | 35 |
| Bun, bundle | 15 | 16 | 15 |
| `bun compile`, executable | 16 | 20 | 11 |
| `bun compile --no-compile-runtime` | 11 | 13 | 11 |

## Not measured

- A walkthrough on the real HUD. `scripts/dw-bench` never calls `dw say`.
- A command that starts other programs (`git`, `agent-desktop`): that time stays in every form.
- `ts-pattern` and `zod` in the bundle. The source here imports no package, or Node could not run the `.ts` form in the copy.
- Files that are not in the disk cache.
