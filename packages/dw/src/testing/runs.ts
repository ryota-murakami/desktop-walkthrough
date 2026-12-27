import type { Dw } from '../dw.ts'
import { Exit } from '../exit.ts'
import type { Scratch } from './scratch.ts'

/** A command that runs in the test's own process. */
export interface RunningHere {
  /** It has begun to wait for something: another `dw`, a lock, the user. */
  waits: Promise<void>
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
  let hears = (): void => {}
  const waits = new Promise<void>((resolve) => (hears = resolve))
  const sleep = (ms: number): Promise<void> => {
    hears()
    return new Promise((resolve) => setTimeout(resolve, ms))
  }
  const done = command(scratch.call({ sleep }).dw).then(
    (status) => ({ status, said: '' }),
    (error: unknown) => {
      if (error instanceof Exit) return { status: error.status, said: error.message }
      throw error
    },
  )
  return { waits, done }
}
