import type { Dw } from '../dw.ts'
import type { RunResult } from './run.ts'

/** A view of a call that can be made to stand still. */
export interface Stoppable {
  dw: Dw
  /** From here on no program and no wait of the view comes back. Waits for the program that runs. */
  stop: () => Promise<void>
}

/**
 * Gives a view of the call for a piece of work that a clean-up has to be able to stop.
 *
 * Why it exists: a signal ends the call while a command is in the middle of its work, and `runCall` then runs the
 * clean-up beside that work. dw code would send its next key while its clean-up moves the keyboard away. A shell's trap
 * waits for the program in front and never goes back to the work. Called by `markLines`.
 */
export function stoppable(dw: Dw): Stoppable {
  let stopped = false
  let running: Promise<unknown> = Promise.resolve()
  const never = new Promise<never>(() => {})
  const held = async <Result>(work: () => Promise<Result>): Promise<Result> => {
    if (stopped) return never
    const result = await work()
    return stopped ? never : result
  }
  const run = (...args: Parameters<Dw['run']>): Promise<RunResult> =>
    held(() => {
      const program = dw.run(...args)
      running = program
      return program
    })
  return {
    dw: { ...dw, run, sleep: (ms) => held(() => dw.sleep(ms)) },
    stop: async () => {
      stopped = true
      await running
    },
  }
}
