import { spawn, spawnSync } from 'node:child_process'
import { closeSync, mkdtempSync, openSync, readFileSync, rmSync } from 'node:fs'
import { constants, tmpdir } from 'node:os'
import path from 'node:path'

import { linesOf } from './files.ts'

/** A program to start. */
export interface Program {
  /** What the lines about it call it. */
  name: string
  command: string
  args?: readonly string[]
  cwd?: string
  /** Its whole environment; that of this process when left out. */
  env?: Record<string, string | undefined>
  /** Told the lines it prints while it runs, the last ones before `run` gives what it left. */
  onLines?: (lines: string[]) => void
}

/** What a program left. */
export interface Ended {
  /** Its exit status; 128 and the signal's number when a signal ended it; 127 when it is not there, 126 not runnable. */
  status: number
  /** All it printed: both streams, in the order they were written. */
  output: string
}

/** Programs that run side by side. */
export interface Programs {
  /** Starts a program and gives what it left once it has ended. Never rejects. */
  run: (program: Program) => Promise<Ended>
  /** Ends what still runs and takes the logs away. Call it once the last program has ended. */
  close: () => Promise<void>
}

interface Running {
  name: string
  log: string
  pid: number
  /** How many lines of its log are printed: those `onLines` was told, or once this process was told to end. */
  printed?: number
}

/** How long a program that got TERM has before KILL. */
const KILL_AFTER_MS = 5000
/** How often a program with `onLines` is asked for new lines. */
const LOOK_MS = 100
/** After this long without an end, a line names what still runs. */
const QUIET_MS = 60_000

/**
 * Runs programs side by side and keeps each one's output whole (issue 234).
 *
 * Why: two programs that print at the same time would mix their lines, and a program that hangs is found by its name
 * alone. So each one writes into a log of its own, a line names what still runs whenever a minute passed and none ended,
 * and Ctrl-C or TERM names the programs that ran with their last lines, then ends them and all they started.
 * Each has a session of its own and no input.
 *
 * @param options.say - Prints one line; standard output when left out.
 * @param options.quietMs - How long nothing may end before that line comes; a minute when left out.
 */
export function programs(options: { say?: (line: string) => void; quietMs?: number } = {}): Programs {
  const say = options.say ?? ((line: string) => void process.stdout.write(`${line}\n`))
  const folder = mkdtempSync(path.join(tmpdir(), 'checks-'))
  const running = new Set<Running>()
  let count = 0
  let isInterrupted = false
  const nameRunning = (): void => {
    if (running.size > 0) say(`(still running: ${[...running].map((one) => one.name).join('; ')})`)
  }
  const quiet = setInterval(nameRunning, options.quietMs ?? QUIET_MS).unref()
  const close = async (): Promise<void> => {
    clearInterval(quiet)
    for (const [signal, listener] of listeners) process.off(signal, listener)
    await endTrees([...running].map((one) => one.pid))
    rmSync(folder, { recursive: true, force: true })
  }
  const interrupted = async (signal: NodeJS.Signals): Promise<void> => {
    if (isInterrupted) return
    isInterrupted = true
    clearInterval(quiet)
    sayLastLines(running, 'ended before it was done. Its last lines:', say)
    const ended = [...running]
    await endTrees(ended.map((one) => one.pid))
    // A program that runs others itself names them once it is ended
    sayLastLines(ended, 'its lines while it was ended:', say, { onlyNew: true })
    rmSync(folder, { recursive: true, force: true })
    process.exit(128 + constants.signals[signal])
  }
  const listeners = (['SIGINT', 'SIGTERM', 'SIGHUP'] as const).map(
    (signal) => [signal, () => void interrupted(signal)] as const,
  )
  for (const [signal, listener] of listeners) process.on(signal, listener)

  const run = (program: Program): Promise<Ended> => {
    const log = path.join(folder, `${count++}.log`)
    const output = openSync(log, 'w')
    return new Promise((resolve) => {
      const child = spawn(program.command, program.args ?? [], {
        cwd: program.cwd,
        env: (program.env ?? process.env) as NodeJS.ProcessEnv,
        stdio: ['ignore', output, output],
        detached: true,
      })
      closeSync(output)
      const one: Running = { name: program.name, log, pid: child.pid ?? 0 }
      if (child.pid !== undefined) running.add(one)
      const { onLines } = program
      if (onLines) one.printed = 0
      // The lines since the last look; `lines` holds what follows the last line break as its last one
      const tell = (lines: string[]): void => {
        const fresh = lines.slice(one.printed)
        if (fresh.length > 0) onLines?.(fresh)
        one.printed = lines.length
      }
      const looks =
        onLines &&
        setInterval(() => !isInterrupted && tell(readFileSync(log, 'utf8').split('\n').slice(0, -1)), LOOK_MS)
      child.on('error', (error: NodeJS.ErrnoException) => {
        clearInterval(looks)
        onLines?.([error.message])
        resolve({ status: error.code === 'ENOENT' ? 127 : 126, output: `${error.message}\n` })
      })
      child.on('exit', (code, signal) => {
        clearInterval(looks)
        // This process ends too: nobody waits for what the program left
        if (isInterrupted) return
        if (onLines) tell(linesOf(readFileSync(log, 'utf8')))
        // What it left running in its process group goes at once: a program that was killed ends nothing itself
        signalAll([-one.pid], 'SIGKILL')
        running.delete(one)
        quiet.refresh()
        resolve({
          status: code ?? 128 + (signal ? constants.signals[signal] : 0),
          output: readFileSync(log, 'utf8'),
        })
      })
    })
  }
  return { run, close }
}

/**
 * Prints, under WHAT, the lines of each program that are not printed yet, the last ten of one that has none printed.
 *
 * @param options.onlyNew - Leaves out a program without such a line.
 */
function sayLastLines(
  ones: Iterable<Running>,
  what: string,
  say: (line: string) => void,
  options: { onlyNew?: boolean } = {},
): void {
  for (const one of ones) {
    const lines = linesOf(readFileSync(one.log, 'utf8'))
    const fresh = lines.slice(one.printed ?? -10)
    one.printed = lines.length
    if (options.onlyNew && fresh.length === 0) continue
    say(`== ${one.name}: ${what}`)
    for (const line of fresh) say(line)
  }
}

/**
 * Ends programs that this process started, and all that they started: TERM, then KILL for what still runs 5 s later.
 *
 * What they started is what stands below them, and every process in a process group of one of those: dw gives a program a
 * group of its own to end it by, and some programs ignore TERM. Looked up once, before the first signal: a process whose
 * parent has ended is found below nobody.
 */
export async function endTrees(pids: readonly number[]): Promise<void> {
  if (pids.length > 0) await endBelow((pid) => pids.includes(pid))
}

/** Ends every program that this process started, and all that they started, and waits for their end: as `endTrees`. */
export async function endChildren(): Promise<void> {
  await endBelow(() => true)
}

/** @param isAsked - Which of this process's children are ended. */
async function endBelow(isAsked: (pid: number) => boolean): Promise<void> {
  const rows = spawnSync('/bin/ps', ['-Ao', 'pid=,ppid=,pgid='], { encoding: 'utf8' })
    .stdout.split('\n')
    .map((line) => line.trim().split(/\s+/).map(Number))
    .flatMap(([pid, parent, group]) => (pid && parent !== undefined && group ? [{ pid, parent, group }] : []))
  const own = rows.find((row) => row.pid === process.pid)?.group
  // A process that is no child of this one is another program by now, and is left alone
  const found = new Set(
    rows.filter((row) => row.parent === process.pid && isAsked(row.pid)).map((row) => row.pid),
  )
  for (let known = -1; known !== found.size;) {
    known = found.size
    const groups = new Set(
      rows.filter((row) => found.has(row.pid) && row.group !== own).map((row) => row.group),
    )
    for (const row of rows) if (found.has(row.parent) || groups.has(row.group)) found.add(row.pid)
  }
  let left = [...found]
  signalAll(left, 'SIGTERM')
  for (const end = Date.now() + KILL_AFTER_MS; Date.now() < end;) {
    left = left.filter((pid) => signalAll([pid], 0))
    if (left.length === 0) return
    await new Promise((resolve) => setTimeout(resolve, 50))
  }
  signalAll(left, 'SIGKILL')
}

/** Sends a signal to each process (a negative id: its group); 0 only asks. Whether the last one is there. */
function signalAll(pids: readonly number[], signal: NodeJS.Signals | 0): boolean {
  let there = false
  for (const pid of pids) {
    try {
      process.kill(pid, signal)
      there = true
    } catch {
      there = false
    }
  }
  return there
}
