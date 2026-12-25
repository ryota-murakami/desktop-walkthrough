# dw is TypeScript in one committed Node bundle; its launcher decides nothing

`scripts/dw` was a bash script of 11,433 lines with 406 functions, and `scripts/dw-check` tested it in 26,753 more. We decided on 2026-12-26 to write `dw` in TypeScript (`packages/dw`), built into one committed file, `packages/dw/dist/dw.mjs`, that Node runs. `scripts/dw` is the shell that is left: it reads the path of Node from `scripts/tools`, starts the file, and has no `if`, no loop and no function.

Why TypeScript: the commands kept their state in global variables, in subshells that lose what they change, and in the output of `jq`, `perl` and `awk`. A test had to replace functions of the script to reach a case. Now every function takes the object of its call, the compiler reads every value, and a test starts `dw` itself with stand-ins for other programs alone.

The time from the start of `dw say` to its end, median of 60 runs on this Mac, in ms (issue 291; the last column has modules of the size of the whole `dw` beside it):

| How `dw` runs            | `dw say` alone | At the size of the whole `dw` |
| ------------------------ | -------------- | ----------------------------- |
| bash                     | 60             | 60                            |
| Node, the `.ts` files    | 67             | 107                           |
| Node, one bundle         | 33             | 35                            |
| Bun, one bundle          | 14             | 16                            |
| `bun compile`, a program | 11             | 12                            |

## Considered options

- **Node reads the `.ts` files as they are**: no build and nothing to commit twice, but slower than bash, and it cannot load `ts-pattern` without `node_modules`. The checks (`packages/checks`) run this way: nobody waits for them.
- **Bun, as a bundle or as a program**: 20 ms faster a command. In a walkthrough nearly all waiting is for the model, so the user would not notice, and `dw debug` and the tests run on Node: `dw` would run on another runtime than the one it is tested on. The sources import `node:` modules and `ts-pattern` alone, so a change to Bun is one line of `scripts/dw`.
- **A process that stays and answers each command**: faster than all of these, and one more thing that can hang, hold an old version or outlive the walkthrough.
- **One bundle for Node** (chosen): a walkthrough needs no `node_modules` and no install, as with `packages/debug`.

## Consequences

- Node starts in `/`. `NODE_BIN` is Vite+'s launcher, which reads the `package.json` of the folder it starts in, takes the Node version that one asks for and fetches its npm first: without a network `dw say` failed in such a project. A fixed `VP_NODE_VERSION` did not help, as the npm was still fetched. The bundle goes back to the caller's folder, and gives every program it starts the caller's `PATH` and variables (`backToCaller` in `packages/dw/src/cli.ts`).
- The bundle is committed and has to match its sources. CI and `scripts/check` fail when it does not.
- `source scripts/dw …` is no way to run a command any more: the launcher ends in `exec`, so what follows in that shell does not run.
- The Bridge (`hooks/`) shares no code with `dw`. What both have to do alike, such as the tag of a walkthrough's timing files, is written twice and held by the tests of both sides.
- A lock is `open` with macOS's `O_EXLOCK`, on the files that the bash `dw` locked with `flock`. The two wait for each other, so a session on an older version of the plugin and one on this version can run at the same time.
