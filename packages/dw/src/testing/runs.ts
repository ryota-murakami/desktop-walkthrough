import type { Dw } from '../dw.ts'
import { Exit } from '../exit.ts'
import type { Scratch } from './scratch.ts'

/** A command that runs in the test's own process. */
export interface RunningHere {
  /** Resolves with true as it begins to wait (for another `dw`, a lock, the user), with false when it ended without a wait. */
  waits: Promise<boolean>
  done: Promise<{ status: number; said: string }>
}

/**
 * Runs a command of `dw` in the test's own process, and says when it begins to wait.
 *
 * Why it exists: a `dw` of its own takes a second to start on a busy Mac, so what the test does meanwhile would be over
 * before it looks. Called by a test that has to act while a command waits.
 *
 * @param command - Calls the function of the command with the `dw` it gets.
 * @returns `done` holds the status, also of a command that ended with {@link Exit}, whose words are in `said`.
 *
 * @example
 * const naming = runs(scratch, (dw) => record(dw, ['demo']))
 * await naming.waits
 */
export function runs(scratch: Scratch, command: (dw: Dw) => Promise<number>): RunningHere {
  let hears = (_didWait: boolean): void => {}
  const waits = new Promise<boolean>((resolve) => (hears = resolve))
  const sleep = (ms: number): Promise<void> => {
    hears(true)
    return new Promise((resolve) => setTimeout(resolve, ms))
  }
  const done = command(scratch.call({ sleep }).dw).then(
    (status) => ({ status, said: '' }),
    (error: unknown) => {
      if (error instanceof Exit) return { status: error.status, said: error.message }
      throw error
    },
  )
  // Also after a wait, where it changes nothing. How it failed is told by `done`
  void done.then(
    () => hears(false),
    () => hears(false),
  )
  return { waits, done }
}
