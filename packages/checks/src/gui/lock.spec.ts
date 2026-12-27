import { spawn } from 'node:child_process'
import { existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import path from 'node:path'

import { describe, expect, onTestFinished, test } from 'vitest'

import { cannotLook } from '../../../dw/src/testing/cannotLook.ts'
import { ROOT } from '../lib/root.ts'
import {
  describeAtTheScreen,
  type Ended,
  eventually,
  gone,
  holdLock,
  linesIn,
  runScript,
  startProgram,
} from '../testing/scripts.ts'
import { program, runIn, tree } from '../testing/tree.ts'

const BENCH_USAGE =
  'usage: scripts/dw-bench [--session|--pause] [--runs N] [--model MODEL] [--effort LEVEL] [--read SECONDS] [--out DIR] [--press click|file]'

/** What the acting check prints once it took the lock and built its program. */
const ACTING_BEGINS =
  'hud-acting-check: shows a second status bar for about five minutes, the screen border for part of that time, and towards the end thirty-four short launches of a HUD of its own; the Mac stays usable\n'

/** Until the test says end, with the file `end`, and no longer than the tests run. */
const UNTIL_END = `while [ ! -e end ] && kill -0 ${process.pid} 2> /dev/null; do sleep 0.05; done`

/**
 * A desktop of a test's own: a lock's file that no GUI check of this Mac takes, a state folder, and stand-ins first on
 * PATH: a swiftc that writes a line for each program it builds and leaves one that says it runs and, while the file `hold`
 * is there, waits for the file `end`; and an agent-desktop for dw-bench's own guard.
 */
function desktop() {
  const root = tree({ 'state/.kept': '', 'home/.kept': '' })
  const at = (name: string): string => path.join(root, name)
  program(root, 'program', [
    '#!/bin/bash',
    `pwd > "${root}/started-in"`,
    `cd "${root}" || exit 1`,
    `trap 'rm -rf "$1"' EXIT`,
    'echo "mute ${DW_HUD_MUTE:-}" > running',
    '[ ! -e hold ] || until [ -e end ]; do sleep 0.05; done',
  ])
  program(root, 'bin/swiftc', [
    '#!/bin/bash',
    'if [ "$1" = --version ]; then echo "a stand-in for swiftc"; exit 0; fi',
    'while [ "$1" != -o ]; do shift; done',
    `[[ "$2" = *.a ]] || echo program >> "${root}/builds"`,
    `cp "${root}/program" "$2"`,
  ])
  program(root, 'bin/agent-desktop', ['#!/bin/bash', 'exit 0'])
  const env = {
    PATH: `${root}/bin:${process.env['PATH']}`,
    HUD_LIBRARY: '',
    DW_TOOLS: path.join(ROOT, 'scripts/test-tools'),
    DW_HOME: at('state'),
    DW_GUI_LOCK_FILE: at('gui.lock'),
    DW_GUI_LOCK_WAIT: '0',
  }
  return {
    at,
    env,
    /** How many programs of a check were built. */
    builds: () => linesIn(at('builds')).length,
    /** Runs a script beside the lock, which it does not wait for unless asked to. */
    run: (script: string, args: readonly string[] = [], more: Record<string, string | undefined> = {}) =>
      runScript(script, args, { env: { ...env, ...more } }),
    /**
     * Another GUI check, as an older checkout runs it: a shell that takes the lock with flock on descriptor 19, writes its
     * line and goes on with CODE. Its children inherit the lock.
     */
    holder: async (script: string, code: string): Promise<number> => {
      rmSync(at('ready'), { force: true })
      rmSync(at('end'), { force: true })
      const shell = `cd "${root}" && exec 19>> gui.lock
perl -MFcntl=:flock -e 'open(my $held, ">>&=", 19) or exit 2; flock($held, LOCK_EX | LOCK_NB) or exit 1' || exit 1
printf '%s (pid %s, since %s, in %s)\\n' ${script} "$$" "$(date '+%H:%M:%S')" "${ROOT}" > gui.lock
: > ready
${code}`
      const { pid } = startProgram('/bin/bash', ['-c', shell], { env: { DW_GUI_LOCK_FILE: undefined } })
      await eventually(() => existsSync(at('ready')))
      return pid
    },
  }
}

const kill = (pid: number, signal: NodeJS.Signals = 'SIGTERM'): Promise<true> => {
  process.kill(pid, signal)
  return gone(pid)
}

const lines = (output: string): string[] => output.split('\n').slice(0, -1)

/** Waits until pgrep finds the process under the name StatusHUD. */
const named = (pid: number) =>
  eventually(() => runIn('/', 'pgrep', ['-x', 'StatusHUD']).stdout.split('\n').includes(String(pid)))

/** How each check says that another one holds the desktop. */
const REFUSALS = {
  'hud-acting-check': ['hud-acting-check: not checked: N5, ', 3],
  'hud-preview-check': ['hud-preview-check: not checked: N5, ', 3],
  'hud-preview-pointer-check': ['hud-preview-pointer-check: not checked: N5, ', 3],
  'hud-mirror-pointer-check': ['hud-mirror-pointer-check: not checked: N5, ', 3],
  'hud-typing-bench': ['hud-typing-bench: not measured: ', 3],
  'dw-bench': ['dw-bench: not run: ', 2],
} as const

describe.runIf(process.platform === 'darwin')('GUI checks: one at a time on a desktop (issue 205)', () => {
  // Value: protects=a run that cannot run stops at once beside a held lock: each of the six with an option it does not take,
  //   and beside a live walkthrough's hud.pid the four that look for one, each with no waiting line and no N5
  //   fails_when=the lock is taken before a quick guard: such a run waits up to DW_GUI_LOCK_WAIT seconds, or says N5, before
  //   its own refusal; why_new=the tests of a mistyped option run with the lock free, so they pass whichever comes first
  //   no_claim=N2 (not the console's user) and dw-bench's mark for --session and --pause
  test("a GUI check that cannot run (an option it does not take, a walkthrough's HUD) stops at once beside a held lock, with no wait and no N5, as before the lock existed", async () => {
    // Arrange
    const { at, run, holder, builds } = desktop()
    await holder('hud-preview-check', 'exec sleep 60')
    const quick = async (script: string, ...args: string[]) => {
      const { status, output } = await run(script, args, { DW_GUI_LOCK_WAIT: '30' })
      return `${lines(output)[0]} | ${status}`
    }
    // Act and assert
    const option = '--no-such-option'
    const takes = `unknown argument: ${option} (it takes --captures, --keep and -h) | 2`
    expect(await quick('hud-acting-check', option)).toBe(
      `hud-acting-check: unknown argument: ${option} (it takes --phase navigation, --phase side, --phase places, --part, --no-screen, --keep and -h) | 2`,
    )
    expect(await quick('hud-preview-check', option)).toBe(`hud-preview-check: ${takes}`)
    expect(await quick('hud-preview-pointer-check', option)).toBe(`hud-preview-pointer-check: ${takes}`)
    expect(await quick('hud-mirror-pointer-check', option)).toBe(`hud-mirror-pointer-check: ${takes}`)
    expect(await quick('hud-typing-bench', option)).toBe(`hud-typing-bench: unknown argument: ${option} | 2`)
    expect(await quick('dw-bench', option)).toBe(`${BENCH_USAGE} | 2`)
    const pid = process.pid
    writeFileSync(at('state/hud.pid'), `${pid}\n`)
    const s0 = `  ✗ S0 live-hud: a walkthrough HUD is running on ${at('state')} (process ${pid}), expected no live HUD before`
    expect(await quick('hud-preview-pointer-check')).toBe(`${s0} driving the real pointer | 1`)
    expect(await quick('hud-mirror-pointer-check')).toBe(`${s0} posting real clicks and keys | 1`)
    expect(await quick('hud-typing-bench')).toBe(
      `hud-typing-bench: a walkthrough HUD is running on ${at('state')}: the bench posts real keys and does not run beside it | 1`,
    )
    expect(await quick('dw-bench')).toBe(
      `dw-bench: not run: a walkthrough's HUD runs (pid ${pid}): end it first (scripts/dw end) | 2`,
    )
    expect(builds()).toBe(0)
  }, 60_000)

  // Value: protects=pull request 312's review: the acting check's program runs in the repository, wherever the check was
  //   called from: it reads files of the tree by relative paths (the block of CLAUDE.md that puts back the frames, W47)
  //   fails_when=the program gets the caller's folder: a check called from a home folder fails with files that are missing
  //   why_new=the shell script went to the repository in its first line; seam=a program that notes its folder
  test('a GUI check that is called from another folder runs its program in the repository', async () => {
    // Arrange
    const { at, env } = desktop()
    const check = `${ROOT}/scripts/hud-acting-check`
    // Act
    const { status } = await startProgram(check, ['--no-screen'], { env, cwd: at('home') }).ended
    // Assert
    expect(status).toBe(0)
    expect(linesIn(at('started-in'))).toEqual([ROOT])
  })

  // Value: protects=a lock never outlives its run: a holder killed with SIGKILL leaves the next run free to build; a run that
  //   waits says for whom, and builds once the holder ends; the program the acting check becomes holds the lock while it
  //   runs, muted, and frees it when it ends; a process the killed run left behind keeps the next run waiting, and the line
  //   says that the run's own pid is gone
  //   fails_when=a killed holder blocks, a waiting run never builds or waits without its line, the change into the program
  //   drops the lock, a child of a killed run does not hold it, or the line names a gone run as if it still ran
  //   no_claim=the real HUD, and a GUI check of another user's desktop session (each has its own lock)
  test("a killed GUI check leaves no lock, a waiting one says for whom and builds once it is free, the acting check's program holds the lock while it runs, and a process a killed run left keeps the next run waiting, named so", async () => {
    // Arrange
    const { at, run, env, holder, builds } = desktop()
    const acting = (more = {}) => run('hud-acting-check', ['--no-screen'], more)
    const begun: Ended = { status: 0, output: ACTING_BEGINS }
    // Act and assert: after a holder that was killed
    await kill(await holder('hud-acting-check', 'exec sleep 60'), 'SIGKILL')
    expect(await acting()).toEqual(begun)
    expect(builds()).toBe(1)

    // Act and assert: a run that waits for a holder
    const holding = await holder('hud-preview-check', UNTIL_END)
    const waiting = startProgram(`${ROOT}/scripts/hud-acting-check`, ['--no-screen'], {
      env: { ...env, DW_GUI_LOCK_WAIT: '30' },
    })
    await eventually(() => waiting.output().includes('\n'))
    expect(waiting.output()).toMatch(
      new RegExp(
        `^hud-acting-check: waiting up to 30 s for another GUI check on this desktop to end: hud-preview-check \\(pid ${holding}, since .*\\)\\n$`,
      ),
    )
    expect(builds()).toBe(1)
    writeFileSync(at('end'), '')
    const waited = await waiting.ended
    expect([waited.status, waited.output.split('\n').slice(1).join('\n')]).toEqual([0, ACTING_BEGINS])
    expect(builds()).toBe(2)

    // Act and assert: beside the acting check's own program, and after it
    rmSync(at('end'))
    rmSync(at('running'))
    writeFileSync(at('hold'), '')
    const first = startProgram(`${ROOT}/scripts/hud-acting-check`, ['--no-screen'], { env })
    await eventually(() => existsSync(at('running')) && readFileSync(at('running'), 'utf8') === 'mute 1\n')
    const besideIt = await acting()
    expect(besideIt.status).toBe(3)
    expect(besideIt.output).toContain(
      `not checked: N5, another GUI check runs on this desktop: hud-acting-check (pid ${first.pid}, since `,
    )
    writeFileSync(at('end'), '')
    expect(await first.ended).toEqual(begun)
    rmSync(at('hold'))
    expect(await acting()).toEqual(begun)

    // Act and assert: beside a process that a killed run left, and after it
    const parent = await holder('hud-mirror-pointer-check', `(: > child; ${UNTIL_END}) & exec sleep 60`)
    await eventually(() => existsSync(at('child')))
    await kill(parent, 'SIGKILL')
    const besideChild = await acting()
    expect(besideChild.status).toBe(3)
    expect(besideChild.output).toMatch(
      new RegExp(
        `N5, another GUI check runs on this desktop: hud-mirror-pointer-check \\(pid ${parent}, since .*\\), which ended: a process it started still runs\\n$`,
      ),
    )
    writeFileSync(at('end'), '')
    expect(await acting({ DW_GUI_LOCK_WAIT: '20' })).toMatchObject({ status: 0 })
  }, 90_000)

  // Value: protects=a GUI check that waits for a held lock gives up once DW_GUI_LOCK_WAIT seconds have passed, while the
  //   holder still runs
  //   fails_when=the end of the wait is lost or ignored: the check waits as long as the holder runs, however long, or builds
  //   once its wait ran out; why_new=the waits above end because their holder ends; no_claim=the default 600 s
  test('a GUI check whose wait for the lock runs out stops while the holder still runs, with N5 naming the holder and exit 3, and builds nothing', async () => {
    // Arrange
    const { run, holder, builds } = desktop()
    const pid = await holder('hud-preview-check', UNTIL_END)
    // Act
    const { status, output } = await run('hud-acting-check', ['--no-screen'], { DW_GUI_LOCK_WAIT: '1' })
    // Assert
    const holding = `hud-preview-check \\(pid ${pid}, since .*, in ${ROOT}\\)`
    expect(status).toBe(3)
    expect(lines(output)).toEqual([
      expect.stringMatching(
        new RegExp(
          `^hud-acting-check: waiting up to 1 s for another GUI check on this desktop to end: ${holding}$`,
        ),
      ),
      expect.stringMatching(/^hud-acting-check: 0 passed in [0-9]+\.0 s$/),
      expect.stringMatching(
        new RegExp(`^hud-acting-check: not checked: N5, another GUI check runs on this desktop: ${holding}$`),
      ),
    ])
    expect(process.kill(pid, 0)).toBe(true)
    expect(builds()).toBe(0)
  })

  // Value: protects=a GUI check that finds the lock taken a moment ago, before the run that took it wrote its line, names that
  //   run once the line comes, not the run before it, whose line the file still holds (as two checks started at once do: the
  //   loser read the line before 47 times of 50 in a race)
  //   fails_when=the check names the line it read first: the run before, as ended with a process it started still holding the
  //   lock, or a run that wrote no line
  //   seam=the test takes the lock and writes the line a second later; no_claim=a holder that never writes its line
  test('a GUI check that finds the lock taken a moment ago names the run that took it, not the run before', async () => {
    // Arrange
    const { at, run, builds } = desktop()
    const ended = spawn('/usr/bin/true')
    await gone(ended.pid!)
    writeFileSync(at('gui.lock'), `hud-acting-check (pid ${ended.pid}, since 00:00:00, in ${ROOT})\n`)
    await holdLock(at('gui.lock'))
    const line = `hud-preview-check (pid ${process.pid}, since 11:22:33, in ${ROOT})`
    const late = setTimeout(() => writeFileSync(at('gui.lock'), `${line}\n`), 1000)
    onTestFinished(() => clearTimeout(late))
    // Act
    const { status, output } = await run('hud-acting-check', ['--no-screen'])
    // Assert
    expect(status).toBe(3)
    expect(lines(output).at(-1)).toBe(
      `hud-acting-check: not checked: N5, another GUI check runs on this desktop: ${line}`,
    )
    expect(builds()).toBe(0)
  })

  // Value: protects=a GUI check whose lock file cannot be opened stops before it builds and names the file
  //   fails_when=the failed open is let through: the check reads the file for 2 s, says N5 "a run that wrote no line" and
  //   exits 3, or goes on to build; no_claim=a folder whose permissions refuse the file
  test('a GUI check whose lock file cannot be opened stops before it builds, with exit 1 and a line that names the file', async () => {
    // Arrange
    const { at, run, builds } = desktop()
    const file = at('no-such-folder/gui.lock')
    // Act
    const ended = await run('hud-acting-check', ['--no-screen'], { DW_GUI_LOCK_FILE: file })
    // Assert
    expect(ended).toEqual({
      status: 1,
      output: `hud-acting-check: the lock of this desktop's GUI checks, ${file}, cannot be opened: check that folder's permissions\n`,
    })
    expect([builds(), existsSync(at('no-such-folder'))]).toEqual([0, false])
  })

  // Value: protects=the shell version of a GUI check, which an older checkout still runs, waits for a check of this one
  //   fails_when=the two take different locks, and two checks draw on one desktop
  //   why_new=above the shell version holds the lock and this one waits; no_claim=when the older one gives up
  test('a GUI check of an older checkout finds the lock held while a check of this one runs, and reads its line', async () => {
    // Arrange
    const { at, env, holder } = desktop()
    writeFileSync(at('hold'), '')
    const check = startProgram(`${ROOT}/scripts/hud-acting-check`, ['--no-screen'], { env })
    await eventually(() => existsSync(at('running')))
    // Act
    const older = holder('hud-preview-check', 'exit 0').then(
      () => 'taken',
      () => 'held',
    )
    const line = readFileSync(at('gui.lock'), 'utf8')
    // Assert
    expect(await older).toBe('held')
    expect(line).toMatch(
      new RegExp(`^hud-acting-check \\(pid ${check.pid}, since [0-9:]{8}, in ${ROOT}\\)\\n$`),
    )
    writeFileSync(at('end'), '')
    expect((await check.ended).status).toBe(0)
  }, 60_000)
})

describeAtTheScreen('GUI checks at the screen: one at a time on a desktop (issue 205)', () => {
  // Value: protects=a GUI check started while another holds this desktop's lock stops at once (the wait at 0 s) before it
  //   builds or starts anything, with the line that names the run that holds it (script, pid, start, folder)
  //   fails_when=any of the six builds, starts its run, waits for nothing, or stops without naming the holder
  //   seam=a shell that takes the lock as a check of an older checkout does; no_claim=the real HUD (CI's HUD jobs, the VM)
  test("a GUI check started while another holds this desktop's lock stops before it builds, naming the run that holds it", async () => {
    // Arrange
    const { at, run, holder, builds } = desktop()
    const pid = await holder('hud-preview-check', 'exec sleep 60')
    const args: Record<string, string[]> = {
      'hud-acting-check': ['--no-screen'],
      'hud-typing-bench': ['--keys', '3', '--idle-only'],
      'dw-bench': ['--runs', '1', '--out', at('out')],
    }
    for (const [script, [says, status]] of Object.entries(REFUSALS)) {
      // Act
      const ended = await run(script, args[script])
      // Assert
      expect(ended.status, script).toBe(status)
      const last = lines(ended.output).at(-1)
      const line = `${says}another GUI check runs on this desktop: hud-preview-check (pid ${pid}, since `
      expect(last?.startsWith(line), ended.output).toBe(true)
      expect(last?.endsWith(`, in ${ROOT})`), ended.output).toBe(true)
    }
    const { output } = await run('hud-acting-check')
    expect(lines(output)[0]).toMatch(/^hud-acting-check: 0 passed in [0-9]+\.0 s$/)
    expect([builds(), existsSync(at('out'))]).toEqual([0, false])
  }, 60_000)

  // Value: protects=dw-bench's HUD (a process named StatusHUD) holds the bench's lock with it, and a GUI check started then
  //   stops for the lock as beside any holder; a StatusHUD that holds no lock (as a HUD a killed check left) still stops each
  //   of the four once it has the lock
  //   fails_when=the four look for a StatusHUD process before they take the lock (a run beside dw-bench ends at once, as if a
  //   walkthrough's HUD ran, instead of waiting for it), or no longer look for one
  //   seam=a shell that takes the lock as dw-bench would and goes on as a process named StatusHUD; no DW_HOME, as in a run by
  //   hand (only then do the two pointer checks look for such a process); no_claim=the real HUD
  test("a GUI check stops for the lock that dw-bench's HUD holds, naming dw-bench, and still stops beside a StatusHUD that holds no lock", async (context) => {
    // Arrange: a real GUI check of this desktop stops beside such a process too, and waits for this test instead
    await holdLock(`/tmp/desktop-walkthrough-gui-${process.getuid?.()}.lock`).catch(() => {
      cannotLook(context, 'another run holds the lock of the desktop')
    })
    const { at, run, holder, builds } = desktop()
    const byHand = async (script: string, ...args: string[]) => {
      const { status, output } = await run(script, args, {
        DW_HOME: undefined,
        DW_CONFIG: undefined,
        HOME: at('home'),
      })
      return `${output}exit ${status}`
    }
    const benchArgs = ['--runs', '1', '--out', at('out')]
    const held = await holder('dw-bench', 'exec -a StatusHUD sleep 60')
    await named(held)
    // Act: beside the HUD that holds the lock
    const beside = [
      await byHand('hud-preview-pointer-check'),
      await byHand('hud-mirror-pointer-check'),
      await byHand('hud-typing-bench', '--keys', '3', '--idle-only'),
      await byHand('dw-bench', ...benchArgs),
    ]
    await kill(held)
    // Act: beside one that holds none
    const stray = startProgram('/bin/bash', ['-c', 'exec -a StatusHUD sleep 60']).pid
    await named(stray)
    const alone = [
      await byHand('hud-preview-pointer-check'),
      await byHand('hud-mirror-pointer-check'),
      await byHand('hud-typing-bench', '--keys', '3', '--idle-only'),
      await byHand('dw-bench', ...benchArgs),
    ]
    await kill(stray)
    // Assert
    const line = `another GUI check runs on this desktop: dw-bench (pid ${held}, since `
    expect(beside).toEqual([
      expect.stringContaining(`hud-preview-pointer-check: not checked: N5, ${line}`),
      expect.stringContaining(`hud-mirror-pointer-check: not checked: N5, ${line}`),
      expect.stringContaining(`hud-typing-bench: not measured: ${line}`),
      expect.stringContaining(`dw-bench: not run: ${line}`),
    ])
    expect(beside.map((output) => output.split('exit ')[1])).toEqual(['3', '3', '3', '2'])
    const s0 = `✗ S0 live-hud: a StatusHUD process is running (process ${stray}), expected no live HUD before`
    expect(alone).toEqual([
      expect.stringContaining(`${s0} driving the real pointer`),
      expect.stringContaining(`${s0} posting real clicks and keys`),
      'hud-typing-bench: a StatusHUD process is running: the bench posts real keys and does not run beside it\nexit 1',
      'dw-bench: not run: a StatusHUD process runs: end it first\nexit 2',
    ])
    expect([builds(), existsSync(at('out'))]).toEqual([0, false])
  }, 90_000)
})
