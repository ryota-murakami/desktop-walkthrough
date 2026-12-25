import type { Dw } from '../dw.ts'
import { die } from '../exit.ts'
import { yieldToUser } from '../session/gate.ts'
import { runDebug } from './program.ts'

/** The longest a wait runs, in seconds, as packages/debug's WAIT_MAX_SECONDS. */
export const LONGEST_WAIT = 90

/** How long a wait runs, in seconds. A test gives shorter ones. */
export interface WaitTimes {
  /** Without --timeout, as packages/debug's WAIT_DEFAULT_SECONDS */
  usual: number
  /** The longest stretch that the IDE is asked to wait in one go */
  slice: number
}

export const WAIT_TIMES: WaitTimes = { usual: 60, slice: 10 }

/** How a wait ended. */
export interface Waited {
  /** 0: a session has paused. 75: all of them run on. 1: one that was named has ended, or its IDE does not answer */
  status: number
  /** What packages/debug printed: `paused <name> <file>:<line> <frame>`, `running <name>`; JSON with --json */
  lines: string
}

/**
 * Waits for a Pause: `[<name>…] [--timeout SECONDS]`.
 *
 * In slices, and gives way to the user between them: a Stop, or a message that was sent, ends the command within one
 * slice, as the IDE's own wait cannot be interrupted. Only the last slice's lines count. Called by dw debug wait, dw debug
 * resume --wait and dw pause.
 */
export async function waitForPause(dw: Dw, args: readonly string[], times = WAIT_TIMES): Promise<Waited> {
  const { names, total } = waitAsk(dw, args, times)
  const now = (): number => Math.floor(dw.now() / 1000)
  // By the clock: a slice can take longer than its seconds, as each one asks every IDE anew
  const deadline = now() + total
  while (true) {
    const slice = Math.min(Math.max(deadline - now(), 0), times.slice)
    const { status, stdout, stderr } = await runDebug(dw, ['wait', ...names, '--timeout', String(slice)], {
      stderr: 'pipe',
    })
    // After the last slice too: what the user did meanwhile comes before the result
    yieldToUser(dw)
    if (status === 75 && now() < deadline) continue
    if (stderr !== '') dw.err(stderr)
    return { status, lines: stdout.replace(/\n+$/, '') }
  }
}

function waitAsk(dw: Dw, args: readonly string[], times: WaitTimes): { names: string[]; total: number } {
  const names: string[] = []
  let timeout = ''
  for (let at = 0; at < args.length; at++) {
    if (args[at] === '--timeout') timeout = args[++at] || die('--timeout needs a number of seconds')
    else names.push(args[at]!)
  }
  if (!/^[0-9]*$/.test(timeout)) die(`dw debug wait: --timeout takes whole seconds, not "${timeout}"`)
  const total = timeout === '' ? times.usual : Number(timeout)
  if (total <= LONGEST_WAIT) return { names, total }
  dw.err(`debug wait: --timeout is ${LONGEST_WAIT} s at most: waiting ${LONGEST_WAIT} s\n`)
  return { names, total: LONGEST_WAIT }
}

/** Waits as `waitForPause` does and prints what came. Called by dw debug wait and dw debug resume --wait. */
export async function wait(dw: Dw, args: readonly string[]): Promise<number> {
  const { status, lines } = await waitForPause(dw, args)
  if (lines !== '') dw.out(`${lines}\n`)
  return status
}
