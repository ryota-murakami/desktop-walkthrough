import { spawnSync } from 'node:child_process'
import { accessSync, constants, existsSync } from 'node:fs'
import { availableParallelism } from 'node:os'
import path from 'node:path'

import { isFile, isFolder } from '../../dw/src/os/files.ts'
import { anyStatusHud, atTheScreen, liveHud, liveState, onPath } from './gui/check.ts'
import { Ended, ending } from './gui/ending.ts'
import { guiLockHolder, takeGuiLock } from './gui/lock.ts'
import { complain, print } from './gui/print.ts'
import { TypingBench, type Bench } from './gui/typingBench.ts'
import { start } from './lib/command.ts'
import { ROOT } from './lib/root.ts'
import { cleaningUp, endedBySignals } from './lib/signals.ts'

const USAGE = `hud-typing-bench — how long a key takes to show in the Mirror's Input box, on the real HUD, under real keys (issue 98).

Why it exists: on 2026-12-16 a Delete took about 3 s in the Mirror's Input box and the input method's conversion
took seconds, while the Mac ran many other jobs. No test said how long a key takes. This bench starts the real HUD
on a scratch state folder, posts keys at the HID event tap as a keyboard does, and times each key from the post
to the frame after the box showed what the key did. It measures the box idle and with the machine busy, each also
while the Mirror's Transcript is rewritten four times a second, as a Bridge does while the agent works. Busy means
what a Mac is that many apps keep busy: threads at the priority of an app in front that ask for twice the processor
cores there are, and a full-screen window behind all others whose picture changes on every frame.
The same bench measures two versions (--tree): a tree from before issue 98, whose box is in the Mirror's page, and a
tree with the HUD's own Input box (hud/InputBox.swift). In both the page is shown with the Transcript and takes the
rewrites, so the boxes are measured beside the same work.
It types into a scratch HUD and loads every core for some seconds: run it only in CI, in a macOS VM, or with hands
off a Mac nobody uses. It refuses while a walkthrough's HUD runs.

Usage: scripts/hud-typing-bench [--tree <checkout>] [--keys <n>] [--load <n>] [--box auto|page|native] [--rows <n>]
                                [--shape walkthrough|tables] [--typing plain|japanese] [--check] [--idle-only]
                                [--keep] [--notes]
         --tree <checkout>  build the HUD and take the Mirror's page from this checkout (default: this one), so
                            the same bench measures two versions
         --keys <n>         keys typed in each row (default 40)
         --load <n>         busy threads in the busy rows, each busy half of the time (default: four per core)
         --box <which>      auto (default): the HUD's own Input box when the tree has hud/InputBox.swift, else the box
                            of the Mirror's page; page or native: that box (native in a tree without hud/InputBox.swift
                            is the older message box, measured without the page, idle and busy)
         --rows <n>         Rows of the Transcript before the rewrites begin (default 560, about 600 KB, the
                            largest seen on 2026-12-16; the one read for the mix held 94 in 103 KB)
         --shape <name>     walkthrough (default): Rows in the mix of a real walkthrough, each rewrite a tool call
                            that begins or ends; tables: replies of 18 code blocks and 18 tables each, the last
                            one growing (what tables cost the page)
         --typing <kind>    plain (default): the keys a, b, c and Delete in turn; japanese: \`nihongo\`, Space, Return
                            through the system's Japanese input method (romaji), which the run selects and puts back
         --check            end with 1 when an idle row lost a key, shows a wrong text at the end, has a median over
                            50 ms or a 95th percentile over 100 ms; a row whose times alone are over is measured
                            again, up to three times in all, and passes with the first run within both limits;
                            busy rows are printed and never fail the run
         --idle-only        leave the busy rows out
         --keep             keep the scratch folders
         --notes            print each run's notes under its row: the HUD's windows as the window server counts them
       scripts/hud-typing-bench -h | --help   this text

Prints one row per condition: median, 95th percentile and worst, in milliseconds, the keys that never arrived
(lost=) and whether the box's text at the end is what the keys make (text=ok).
What a row does not include: the window server's own frame after the box has drawn.
Exit: 0 measured (with --check: and every idle row within its limits)
      1 a setup step failed (a live HUD, the build, the HUD or its box not coming up, a row with rewrites whose page
        took none), or with --check an idle row is over a limit
      2 an unknown argument, or an option without its value
      3 not measured: no screen session, Accessibility is not allowed for this terminal, or another GUI check held
        this desktop for DW_GUI_LOCK_WAIT seconds (600; packages/checks/src/gui/lock.ts)
`

/** Ends the bench with one line on standard error. */
function stop(status: number, why: string): never {
  complain(`hud-typing-bench: ${why}`)
  throw new Ended(status)
}

/** One of the words an option takes. */
function oneOf<Word extends string>(option: string, words: readonly Word[], asked: string): Word {
  const word = words.find((one) => one === asked)
  const list = words.join(', ').replace(/, ([^,]*)$/, ' or $1')
  return word ?? stop(2, `${option} takes ${list}`)
}

function wholeNumber(option: string, asked: string): number {
  return /^[0-9]+$/.test(asked) ? Number(asked) : stop(2, `${option} takes a whole number`)
}

const VALUES = ['--tree', '--keys', '--load', '--box', '--rows', '--shape', '--typing'] as const
const FLAGS = ['--check', '--idle-only', '--keep', '--notes'] as const

function read(args: string[]): Bench {
  const values = new Map<string, string>()
  const flags = new Set<string>()
  for (let at = 0; at < args.length; at++) {
    const word = args[at]!
    if (VALUES.some((one) => one === word)) {
      values.set(word, args[++at] ?? stop(2, `${word} takes a value`))
    } else if (FLAGS.some((one) => one === word)) flags.add(word)
    else stop(2, `unknown argument: ${word}`)
  }
  const keys = wholeNumber('--keys', values.get('--keys') ?? '40')
  const asked = oneOf('--box', ['auto', 'page', 'native'], values.get('--box') ?? 'auto')
  const rows = wholeNumber('--rows', values.get('--rows') ?? '560')
  const shape = oneOf('--shape', ['walkthrough', 'tables'], values.get('--shape') ?? 'walkthrough')
  const typing = oneOf('--typing', ['plain', 'japanese'], values.get('--typing') ?? 'plain')
  const tree = treeOf(values.get('--tree') || undefined)
  // A tree with the HUD's own Input box: the program reads that box, and the page under it has none
  const ownBox = existsSync(path.join(tree, 'hud/InputBox.swift'))
  const cores = availableParallelism()
  return {
    tree,
    keys,
    rows,
    shape,
    typing,
    ownBox,
    box: asked === 'auto' ? (ownBox ? 'native' : 'page') : asked,
    cores,
    load: wholeNumber('--load', values.get('--load') || String(cores * 4)),
    check: flags.has('--check'),
    idleOnly: flags.has('--idle-only'),
    keep: flags.has('--keep'),
    notes: flags.has('--notes'),
  }
}

/** The checkout to measure. A relative one is the caller's, and one that is no folder there ends the run. */
function treeOf(asked: string | undefined): string {
  const tree = asked === undefined ? ROOT : entered(asked)
  if (!isFolder(path.join(tree, 'hud')) || !isFile(path.join(tree, 'packages/mirror/dist/index.html'))) {
    stop(1, `${tree} has no hud/ or no packages/mirror/dist/index.html`)
  }
  return tree
}

function entered(folder: string): string {
  if (!isFolder(folder)) stop(1, `--tree ${folder} is no folder`)
  try {
    accessSync(folder, constants.X_OK)
    return path.resolve(folder)
  } catch {
    // Without a word the run would measure this checkout in its place
    return stop(1, `--tree ${folder} cannot be entered`)
  }
}

async function typingBench(args: string[]): Promise<number> {
  const bench = read(args)
  // No walkthrough's HUD may run: the bench posts real keys
  if (liveHud(liveState()) !== undefined) {
    stop(
      1,
      `a walkthrough HUD is running on ${liveState()}: the bench posts real keys and does not run beside it`,
    )
  }
  if (!atTheScreen()) {
    stop(
      3,
      'not measured: WebKit lays out no page for this process (it does only for the user logged in at the screen)',
    )
  }
  const lock = await takeGuiLock('hud-typing-bench')
  if (!lock) {
    return stop(3, `not measured: another GUI check runs on this desktop: ${await guiLockHolder()}`)
  }
  // Only now: the HUD of a GUI check that holds the lock (dw-bench's) is a StatusHUD too, and the lock waited for it
  if (anyStatusHud() !== undefined) {
    stop(1, 'a StatusHUD process is running: the bench posts real keys and does not run beside it')
  }
  if (onPath('swiftc') === undefined) stop(1, 'swiftc not found: xcode-select --install')
  const run = new TypingBench(bench, lock)
  const measure = async (): Promise<number> => {
    if (!(await run.build())) return 1
    const { tree, cores, keys, rows, shape, typing, load, box } = bench
    print(
      `hud-typing-bench: tree ${commitOf(tree)}, macOS ${macOS()}, ${cores} cores, ${keys} keys a row, a Transcript of ${rows} Rows (${shape}), ${typing} typing, ${load} busy threads in the busy rows, box: ${box}`,
    )
    return run.everyRow()
  }
  // A bench that is ended leaves no load, no folder and the user's own input source
  return cleaningUp(() => run.end(), measure)
}

/** The commit of a checkout, or its folder. */
function commitOf(tree: string): string {
  const { stdout } = spawnSync('git', ['-C', tree, 'rev-parse', '--short', 'HEAD'], { encoding: 'utf8' })
  return stdout?.trim() || tree
}

const macOS = (): string => spawnSync('sw_vers', ['-productVersion'], { encoding: 'utf8' }).stdout.trim()

await start({ name: 'hud-typing-bench', usage: USAGE, run: ending(endedBySignals(typingBench)) })
