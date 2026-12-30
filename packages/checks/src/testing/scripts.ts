import { spawn, spawnSync } from 'node:child_process'
import { closeSync, constants, existsSync, mkdirSync, openSync, readFileSync, statSync } from 'node:fs'
import path from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'

import { beforeEach, describe, onTestFinished } from 'vitest'

import { errorCode, readText } from '../../../dw/src/os/files.ts'
import { statusOf } from '../../../dw/src/os/run.ts'
import { cannotLook } from '../../../dw/src/testing/cannotLook.ts'
import { ROOT } from '../lib/root.ts'
import { tree } from './tree.ts'

/** What a program that a test started left. */
export interface Ended {
  status: number
  /** Both streams, in the order they were written. */
  output: string
}

/** A program that runs. */
export interface Started {
  pid: number
  output: () => string
  ended: Promise<Ended>
}

/** How a test starts a program. */
export interface StartOptions {
  /** Over the environment of the tests; undefined takes a variable away. */
  env?: Record<string, string | undefined>
  cwd?: string
}

/**
 * Starts a program with both streams in one file. What is left of it at the end of the test is killed, with its process
 * group.
 */
export function startProgram(program: string, args: readonly string[], options: StartOptions = {}): Started {
  const file = path.join(tree(), 'output')
  const log = openSync(file, 'w')
  const child = spawn(program, args, {
    cwd: options.cwd ?? ROOT,
    env: { ...process.env, ...options.env } as NodeJS.ProcessEnv,
    stdio: ['ignore', log, log],
    detached: true,
  })
  closeSync(log)
  onTestFinished(() => {
    try {
      process.kill(-child.pid!, 'SIGKILL')
    } catch {
      // Gone already
    }
  })
  const output = (): string => readText(file) ?? ''
  const ended = new Promise<Ended>((resolve, reject) => {
    child.on('error', reject)
    child.on('exit', (code, signal) => resolve({ status: statusOf(code, signal), output: output() }))
  })
  return { pid: child.pid!, output, ended }
}

/** Runs a program of scripts/ to its end. */
export function runScript(name: string, args: readonly string[], options: StartOptions = {}): Promise<Ended> {
  return startProgram(path.join(ROOT, 'scripts', name), args, options).ended
}

/** Waits until the look gives something, and gives it. Throws after `seconds`. */
export async function eventually<Found>(look: () => Found | undefined | false, seconds = 20): Promise<Found> {
  const end = Date.now() + seconds * 1000
  while (true) {
    const found = look()
    if (found !== undefined && found !== false) return found
    if (Date.now() >= end) throw new Error(`not within ${seconds} s: ${look}`)
    await sleep(20)
  }
}

/** Waits until a process is gone. */
export const gone = (pid: number): Promise<true> => eventually(() => !isThere(pid))

export function isThere(pid: number): boolean {
  // The signal 0 to the pid 0 asks this process's own group, which is always there
  if (!(pid > 0)) throw new Error(`no pid of a process: ${pid}`)
  try {
    process.kill(pid, 0)
    return true
  } catch {
    return false
  }
}

/**
 * Why a program that looks for the screen cannot run here, or undefined. Such a program also refuses beside a
 * walkthrough's HUD.
 */
export function noScreen(): string | undefined {
  if (statSync('/dev/console').uid !== process.getuid?.())
    return 'nobody is logged in at the screen as this user'
  const { stdout } = spawnSync('launchctl', ['managername'], { encoding: 'utf8' })
  if (stdout.trim() !== 'Aqua') return 'no screen session'
  return spawnSync('pgrep', ['-x', 'StatusHUD']).status === 0 ? 'a StatusHUD runs' : undefined
}

/** How long a test waits for the turns before its own. */
const TURN_SECONDS = 300

/**
 * Tests of programs that look for the screen: each takes its turn first, and is skipped where they cannot look.
 *
 * In CI, and under `scripts/check --strict`, it fails there: what such a test holds was not looked at, and a skipped test
 * is no failure of the run.
 *
 * The turn is waited for before the test begins: files of tests run side by side, so on a busy Mac the wait alone is
 * longer than the time limit of a test (issue 344).
 *
 * @param title - The title of the `describe`.
 * @param tests - Declares the tests, as in a `describe`.
 *
 * @example
 * describeAtTheScreen('scripts/handout-check', () => {
 *   test('...', async () => {})
 * })
 */
export function describeAtTheScreen(title: string, tests: () => void): void {
  describe.runIf(process.platform === 'darwin')(title, () => {
    beforeEach(
      async (context) => {
        await statusHudTurn()
        const why = noScreen()
        if (why) cannotLook(context, why)
      },
      (TURN_SECONDS + 10) * 1000,
    )
    tests()
  })
}

/**
 * Takes the turn of the tests that start a process named StatusHUD, or look whether one runs, until the end of the test:
 * files of tests run side by side, and so do two runs on one Mac, and such a test would see another's stand-in.
 */
async function statusHudTurn(): Promise<void> {
  await holdLock(`/tmp/desktop-walkthrough-tests-hud-${process.getuid?.()}.lock`, TURN_SECONDS)
}

/** Holds a lock file until the end of the test, or until the function it gives is called. */
export async function holdLock(file: string, seconds = 0): Promise<() => void> {
  mkdirSync(path.dirname(file), { recursive: true })
  const held = await eventually(() => tryLock(file), seconds)
  let open = true
  const release = (): void => {
    if (open) closeSync(held)
    open = false
  }
  onTestFinished(release)
  return release
}

function tryLock(file: string): number | undefined {
  const O_EXLOCK = 0x20
  try {
    return openSync(file, constants.O_RDWR | constants.O_CREAT | constants.O_NONBLOCK | O_EXLOCK, 0o666)
  } catch (error) {
    if (errorCode(error) === 'EAGAIN') return undefined
    throw error
  }
}

/** The lines of a file, none when it is not there. */
export function linesIn(file: string): string[] {
  return existsSync(file) ? readFileSync(file, 'utf8').split('\n').slice(0, -1) : []
}
