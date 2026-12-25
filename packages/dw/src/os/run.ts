import { spawn, type StdioOptions } from 'node:child_process'
import { constants } from 'node:os'

import { errorCode } from './files.ts'

/** Where a stream of a program goes: into the result, to the same stream of `dw`, or nowhere. */
type Stream = 'pipe' | 'inherit' | 'ignore'

/** How `run` starts a program. */
export interface RunOptions {
  /** Its standard input; none when left out. */
  input?: string | Uint8Array
  env?: Record<string, string | undefined>
  cwd?: string
  stdout?: Stream
  /** `inherit` when left out: what the program complains about reaches the agent. */
  stderr?: Stream
  /** End the program and everything it started after this many ms: TERM, and KILL one second later. */
  limitMs?: number
  /** Asked every 50 ms while the program runs; true ends it as the limit does. */
  stopWhen?: () => boolean
  /**
   * A signal to `dw` does not end it: `dw` waits for its end. For a program that would leave a key down, as agent-desktop
   * in the middle of a press.
   */
  finishes?: boolean
  /** Gets, as the program starts, the function that ends it. */
  onStart?: (end: () => void) => void
}

/** What a program left. */
export interface RunResult {
  /** Its exit status; 128 and the signal's number when a signal ended it; 127 when it is not there, 126 not runnable. */
  status: number
  stdout: string
  stderr: string
  /** The limit or `stopWhen` ended it. */
  ended: 'limit' | 'stopped' | undefined
}

/** How long a program that got TERM has before KILL. */
const KILL_AFTER_MS = 1000

/**
 * Starts a program and waits for its end. Never throws for what the program does.
 *
 * The event loop runs meanwhile, so a signal to `dw` is heard at once. Called through `dw.run`.
 */
export function run(program: string, args: readonly string[], options: RunOptions = {}): Promise<RunResult> {
  // A name of scripts/tools without a program: Node would throw
  if (program === '') return Promise.resolve({ status: 127, stdout: '', stderr: '', ended: undefined })
  const bounded = options.limitMs !== undefined || options.stopWhen !== undefined
  const stdio: StdioOptions = [
    options.input === undefined ? 'ignore' : 'pipe',
    options.stdout ?? 'pipe',
    options.stderr ?? 'inherit',
  ]
  return new Promise((resolve) => {
    const child = spawn(program, args, {
      env: options.env as NodeJS.ProcessEnv,
      cwd: options.cwd,
      stdio,
      // A group of its own, so that an end reaches what the program started
      detached: bounded,
    })
    const stdout: Buffer[] = []
    const stderr: Buffer[] = []
    let ended: RunResult['ended']
    let kill: NodeJS.Timeout | undefined
    child.stdout?.on('data', (chunk: Buffer) => stdout.push(chunk))
    child.stderr?.on('data', (chunk: Buffer) => stderr.push(chunk))
    // A program that ends before it has read its input is no error of dw's
    child.stdin?.on('error', () => {})
    child.stdin?.end(options.input)
    const end = (why: NonNullable<RunResult['ended']>): void => {
      if (ended) return
      ended = why
      signalGroup(child.pid, 'SIGTERM')
      kill = setTimeout(() => signalGroup(child.pid, 'SIGKILL'), KILL_AFTER_MS)
    }
    const limit = options.limitMs === undefined ? undefined : setTimeout(() => end('limit'), options.limitMs)
    const look =
      options.stopWhen === undefined
        ? undefined
        : setInterval(() => options.stopWhen?.() && end('stopped'), 50)
    const finish = (status: number): void => {
      clearTimeout(limit)
      clearInterval(look)
      clearTimeout(kill)
      resolve({
        status,
        stdout: Buffer.concat(stdout).toString('utf8'),
        stderr: Buffer.concat(stderr).toString('utf8'),
        ended,
      })
    }
    options.onStart?.(() => {
      if (bounded) signalGroup(child.pid, 'SIGTERM')
      else child.kill('SIGTERM')
    })
    child.on('error', (error) => finish(errorCode(error) === 'ENOENT' ? 127 : 126))
    child.on('exit', (code, signal) => {
      // What it started may hold its pipes: once it was ended, its output is not waited for
      if (ended) {
        signalGroup(child.pid, 'SIGKILL')
        finish(statusOf(code, signal))
      }
    })
    child.on('close', (code, signal) => finish(statusOf(code, signal)))
  })
}

/** The status a shell gives for how a program ended. */
export function statusOf(code: number | null, signal: NodeJS.Signals | null): number {
  return code ?? 128 + (signal ? constants.signals[signal] : 0)
}

/** Sends a signal to the process group that PID leads; to the process alone when it leads none. */
export function signalGroup(pid: number | undefined, signal: NodeJS.Signals): void {
  if (pid === undefined) return
  try {
    process.kill(-pid, signal)
  } catch {
    // Gone already
  }
}
