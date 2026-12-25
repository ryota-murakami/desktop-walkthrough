import { spawn, spawnSync } from 'node:child_process'
import { existsSync, mkdtempSync, realpathSync, rmSync } from 'node:fs'
import { availableParallelism, constants, tmpdir } from 'node:os'
import path from 'node:path'

import { screenClosed } from '../../dw/src/handout/webkit/screen.ts'
import { start, UsageError } from './lib/command.ts'
import { filesIn, readIn } from './lib/files.ts'
import { endTrees } from './lib/programs.ts'
import { ROOT } from './lib/root.ts'

const USAGE = `handout-check — the renderer-level checks of dw handout and the HUD golden (eng review Test Plan, eng D5). Every case
runs the real renderer (handout/main.swift) and builder (packages/handout/dist) on made-up Records in scratch folders;
nothing touches the user's walkthroughs, and nothing shows on the screen.

Why it exists: the specs of packages/handout run in a DOM without layout. Whether diagrams lay out in the concealed
window, whether a page script is stopped, whether a non-Handout file survives and whether the HUD still renders as before
can only be seen through WebKit itself. WebKit lays out only in the screen session of whoever is logged in.

The cases are the tests of packages/dw/src/handout/webkit, a section a file: the renderer is built once, and the sections
run several at the same time (DW_CHECK_JOBS=<n> says how many; one after another in a macOS VM). From a shell outside the
screen session it goes there by itself (scripts/in-aqua). The cases of dw handout that need no WebKit are in
packages/dw/src/handout: pnpm --filter @dw/dw test runs them.

Usage: scripts/handout-check [--only <text>]
         --only <text>   run the section whose heading is <text>, else those whose heading holds it: a
                         single one prints each case as it ends
       scripts/handout-check -h | --help  this text
       DW_HANDOUT_CHECK_KEEP=1 scripts/handout-check   keep the scratch folders to look at a failure
       DW_HANDOUT_PAGE_LIMIT_MS=90000 scripts/handout-check   override the per-page render limit (default 90000 ms)
       DW_IMPL=bash scripts/handout-check   the same cases on the bash dw

Exit: 0 every case passed
      1 at least one case failed, or setup failed
      2 an unknown argument, or no section whose heading holds the text of --only
      3 the renderer cannot run here now: nobody is logged in at the screen as this user, or the screen is locked
      7 from a shell outside the screen session: a walkthrough's HUD runs, or began to run (scripts/in-aqua)
`

const TESTS = 'packages/dw/src/handout/webkit'

await start({ name: 'handout-check', usage: USAGE, run })

async function run(args: string[]): Promise<number> {
  const asked = onlyOf(args)
  const sections = readSections()
  const exact = sections.filter(({ heading }) => heading === asked)
  const chosen = exact.length > 0 ? exact : sections.filter(({ heading }) => heading.includes(asked))
  if (chosen.length === 0) {
    const headings = sections.map(({ heading }) => `${heading}\n`).join('')
    process.stderr.write(`handout-check: no section's heading holds "${asked}". The headings:\n${headings}`)
    return 2
  }
  const vitest = path.join(ROOT, 'packages/dw/node_modules/vitest/vitest.mjs')
  if (!existsSync(vitest)) {
    process.stderr.write("handout-check: run 'pnpm install' in this folder first\n")
    return 1
  }
  const closed = screenClosed()
  if (closed !== undefined) {
    process.stderr.write(`handout-check: not checked: ${closed}\n`)
    return 3
  }
  return runTests(vitest, [
    'run',
    '--config',
    'vitest.webkit.config.ts',
    `--maxWorkers=${jobs()}`,
    ...(chosen.length === 1 ? ['--reporter=verbose'] : []),
    ...chosen.map(({ file }) => path.relative('packages/dw', file)),
  ])
}

/** The text of `--only`, '' for every section. */
function onlyOf(args: readonly string[]): string {
  let only = ''
  for (let at = 0; at < args.length; at++) {
    if (args[at] !== '--only') throw new UsageError(`unknown argument: ${args[at]} (it takes --only and -h)`)
    only = args[++at] ?? ''
    if (only === '') throw new UsageError("--only takes a part of a section's heading")
  }
  return only
}

/** The sections: each file of tests, by the text of its first `describe`. */
function readSections(): { file: string; heading: string }[] {
  return filesIn(ROOT, TESTS, '.spec.ts').map((file) => {
    const heading = /^describe\((['"])(.*)\1, /m.exec(readIn(ROOT, file) ?? '')?.[2]
    return { file, heading: heading ?? path.basename(file) }
  })
}

/**
 * How many sections run at the same time. In a macOS VM one after another, whatever the caller asks for: with four, the
 * VM's WindowServer hung after 66 cases, until the VM restarted (docs/development/pitfalls.md, "Things that bit").
 */
function jobs(): number {
  const { stdout } = spawnSync('sysctl', ['-n', 'kern.hv_vmm_present'], { encoding: 'utf8' })
  if (stdout?.trim() === '1') return 1
  const asked = process.env['DW_CHECK_JOBS'] ?? ''
  if (/^[1-9][0-9]?$/.test(asked)) return Number(asked)
  return Math.min(8, Math.max(2, Math.floor(availableParallelism() / 2)))
}

/**
 * Runs vitest in the screen session, with a folder of the run's own for everything that it and its tests make: however the
 * run ends, also in the middle of a test, no renderer, no mounted disk image and no folder stays.
 */
async function runTests(vitest: string, args: readonly string[]): Promise<number> {
  const folder = realpathSync(mkdtempSync(path.join(tmpdir(), 'handout-check-')))
  const child = spawn(path.join(ROOT, 'scripts/in-aqua'), [process.execPath, vitest, ...args], {
    cwd: path.join(ROOT, 'packages/dw'),
    // DW_STRICT: the screen was there a moment ago, so a test that cannot find it fails
    env: { ...process.env, TMPDIR: `${folder}/`, DW_STRICT: '1' },
    stdio: ['ignore', 'inherit', 'inherit'],
  })
  let isClean = false
  // Ctrl-C reaches vitest too: its end and the signal can come in either order
  const cleanUpOnce = (): void => {
    if (!isClean) cleanUp(folder)
    isClean = true
  }
  let ending: Promise<never> | undefined
  const endedBy = async (signal: NodeJS.Signals): Promise<never> => {
    await endTrees(child.pid === undefined ? [] : [child.pid])
    cleanUpOnce()
    process.exit(128 + constants.signals[signal])
  }
  // A second Ctrl-C leaves the clean-up alone
  for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP'] as const) {
    process.on(signal, () => void (ending ??= endedBy(signal)))
  }
  const status = await new Promise<number>((resolve) => {
    child.on('error', () => resolve(1))
    child.on('close', (code, signal) => resolve(code ?? 128 + (signal ? constants.signals[signal] : 0)))
  })
  if (ending) return ending
  cleanUpOnce()
  // in-aqua's own 2: the session went between the look at it and the start
  return status === 2 ? 3 : status
}

/** Takes away what the run made. A volume that a test had mounted goes first: its folder could not be removed. */
function cleanUp(folder: string): void {
  const { stdout } = spawnSync('mount', { encoding: 'utf8' })
  for (const line of (stdout ?? '').split('\n')) {
    const volume = / on (.+) \(/.exec(line)?.[1]
    if (volume?.startsWith(`${folder}/`)) spawnSync('hdiutil', ['detach', '-quiet', '-force', volume])
  }
  if (process.env['DW_HANDOUT_CHECK_KEEP']) return
  rmSync(folder, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 })
}
