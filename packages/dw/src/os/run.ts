import { spawn, type ChildProcess, type StdioOptions } from 'node:child_process'
import { constants } from 'node:os'

import { errorCode } from './files.ts'
import { existsInGroup, isAlive, signalAll, withDescendants } from './process.ts'

/** Where a stream of a program goes: into the result, to the same stream of `dw`, or nowhere. */
type Stream = 'pipe' | 'inherit' | 'ignore'

/** How `run` starts a program. */
export interface RunOptions {
  /** Its standard input; none when left out. */
  input?: string | Uint8Array
  /** `inherit`: it reads what `dw` was given. */
  stdin?: 'inherit'
  env?: Record<string, string | undefined>
  cwd?: string
  stdout?: Stream
  /**
   * `inherit` when left out: what the program complains about reaches the agent. A number is an open file: what the program
   * writes there is kept also when `dw` is ended.
   */
  stderr?: Stream | number
  /** How its output becomes text. `latin1` keeps every byte as one character: for a file's bytes. `utf8` when left out. */
  encoding?: 'utf8' | 'latin1'
  /** End the program and everything it started after this many ms: TERM, and KILL one second later. */
  limitMs?: number
  /** Asked every 50 ms while the program runs; true ends it as the limit does. */
  stopWhen?: () => boolean
  /**
   * A signal to `dw` does not end it: `dw` waits for its end. For a program that would leave a key down, as agent-desktop
   * in the middle of a press.
   */
  finishes?: boolean
  /**
   * Told the program's id right before the program is ended: at its limit, by `stopWhen`, or with `dw`. What it started
   * still runs then. For a program whose leftovers are known by the ids of its processes, as a session of agent-desktop.
   */
  beforeEnd?: (pid: number) => void
  /**
   * A signal to `dw` neither ends it nor is held up by it: `dw` goes, and the program goes on. For one that looks itself
   * whether `dw` is there and then stops in good order, as the Handout's renderer.
   */
  goesOn?: boolean
  /**
   * Told all of the standard output so far, whenever more comes: also after a signal to `dw`, when `run` gives nothing any
   * more. For a program that has said all and lives on for a while, as the Handout's renderer.
   */
  onStdout?: (soFar: string) => void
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

/** How long a program that got TERM has before KILL, or before `dw` ends without it. */
const KILL_AFTER_MS = 1000

/** Runs a clean-up however the call of `dw` ends (`Dw.onExit`). The function it gives takes that back. */
type OnExit = (cleanup: () => void | Promise<void>) => () => void

/**
 * Starts a program and waits for its end. Never throws for what the program does.
 *
 * The event loop runs meanwhile, so a signal to `dw` is heard at once. A program with a limit or a `stopWhen` goes with
 * everything it started: at its limit, and when `dw` itself is ended. However `dw` ends, the program is waited for first:
 * a clean-up that was set up before it finds its work done. Called through `dw.run`.
 *
 * What it started is its process group, which it leads. In a prepared step (`DW_WAIT_OWNER`) it stays in the step's group
 * instead: the step's end KILLs that group 100 ms after its TERM, `dw` among it, and a group of its own would leave the
 * program running (issue 193). What it started is then every process below it, as `ps` gives their parents.
 *
 * @param onExit - Takes the end of the program into the clean-up of the call.
 */
export function run(
  program: string,
  args: readonly string[],
  options: RunOptions = {},
  onExit?: OnExit,
): Promise<RunResult> {
  // A name without a program in scripts/tools. `spawn` would throw
  if (program === '') return Promise.resolve({ status: 127, stdout: '', stderr: '', ended: undefined })
  const bounded = options.limitMs !== undefined || options.stopWhen !== undefined
  const leads = bounded && !options.env?.['DW_WAIT_OWNER']
  const stdio: StdioOptions = [
    options.input === undefined ? (options.stdin ?? 'ignore') : 'pipe',
    options.stdout ?? 'pipe',
    options.stderr ?? 'inherit',
  ]
  let child: ChildProcess
  try {
    child = spawn(program, args, {
      env: options.env as NodeJS.ProcessEnv,
      cwd: options.cwd,
      stdio,
      // A group of its own, so that an end reaches what the program started
      detached: leads,
    })
  } catch (error) {
    // Node gives some errors through the event and throws the others: a program that is empty or damaged (ENOEXEC)
    return Promise.resolve({ status: 126, stdout: '', stderr: `${String(error)}\n`, ended: undefined })
  }
  return new Promise((resolve) => {
    const stdout: Buffer[] = []
    const stderr: Buffer[] = []
    // In a step: the program and what is below it. One that was found stays: once its parent ends, launchd is its parent
    const found = new Set<number>(child.pid === undefined ? [] : [child.pid])
    let ended: RunResult['ended']
    let kill: NodeJS.Timeout | undefined
    child.stdout?.on('data', (chunk: Buffer) => {
      stdout.push(chunk)
      options.onStdout?.(Buffer.concat(stdout).toString('utf8'))
    })
    child.stderr?.on('data', (chunk: Buffer) => stderr.push(chunk))
    // A program that ends before it has read its input is no error of dw's
    child.stdin?.on('error', () => {})
    child.stdin?.end(options.input)
    const signal = (name: NodeJS.Signals): void => {
      if (leads) return signalGroup(child.pid, name)
      withDescendants(found)
      signalAll(found, name)
    }
    const announceEnd = (): void => {
      if (child.pid !== undefined) options.beforeEnd?.(child.pid)
    }
    const end = (why: NonNullable<RunResult['ended']>): void => {
      if (ended) return
      ended = why
      announceEnd()
      signal('SIGTERM')
      kill = setTimeout(() => signal('SIGKILL'), KILL_AFTER_MS)
    }
    const limit = options.limitMs === undefined ? undefined : setTimeout(() => end('limit'), options.limitMs)
    const look =
      options.stopWhen === undefined
        ? undefined
        : setInterval(() => options.stopWhen?.() && end('stopped'), 50)
    /** Gives the program and what it started until the KILL is due to end by themselves. What is left then gets it. */
    const endRest = async (): Promise<void> => {
      const until = Date.now() + KILL_AFTER_MS
      while (Date.now() < until && (leads ? existsInGroup(child.pid) : [...found].some(isAlive))) {
        await new Promise((next) => setTimeout(next, 20))
      }
      signal('SIGKILL')
    }
    // The end of dw reaches no group but its own: it is passed on
    const passOn = (): Promise<void> => {
      if (!ended) announceEnd()
      signal('SIGTERM')
      return endRest()
    }
    const gone = new Promise<void>((resolveGone) => {
      child.on('error', () => resolveGone())
      child.on('exit', () => resolveGone())
    })
    // A program without a limit goes too: a compiler would go on without its lock
    const passOnToIt = async (): Promise<void> => {
      child.kill('SIGTERM')
      await Promise.race([gone, new Promise((next) => setTimeout(next, KILL_AFTER_MS))])
    }
    const takeBack = options.goesOn
      ? undefined
      : onExit?.(options.finishes ? () => gone : bounded ? passOn : passOnToIt)
    const finish = (status: number): void => {
      clearTimeout(limit)
      clearInterval(look)
      clearTimeout(kill)
      takeBack?.()
      const encoding = options.encoding ?? 'utf8'
      resolve({
        status,
        stdout: Buffer.concat(stdout).toString(encoding),
        stderr: Buffer.concat(stderr).toString(encoding),
        ended,
      })
    }
    child.on('error', (error) => finish(errorCode(error) === 'ENOENT' ? 127 : 126))
    let isRestEnding = false
    child.on('exit', (code, name) => {
      if (!ended) return
      // What it started may hold its pipes: once it was ended, its output is not waited for, but its processes are. One
      // that puts something in order at the TERM has the same second as the program
      isRestEnding = true
      void endRest().then(() => finish(statusOf(code, name)))
    })
    child.on('close', (code, name) => {
      if (!isRestEnding) finish(statusOf(code, name))
    })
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
