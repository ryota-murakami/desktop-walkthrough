import { run as runOnce, type RunOptions, type RunResult } from '../../../dw/src/os/run.ts'
import { unlessEnded } from './signals.ts'

export type { RunResult }

/**
 * Starts a program and waits for its end, as `dw` does. A signal that ends this process ends the program first, with all
 * that it started (`endedBySignals`), and the caller stands still.
 *
 * Called by every program of scripts/ for what it runs one after the other.
 */
export function run(program: string, args: readonly string[], options: RunOptions = {}): Promise<RunResult> {
  return unlessEnded(() => runOnce(program, args, options))
}
