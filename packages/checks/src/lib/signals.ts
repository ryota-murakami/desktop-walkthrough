import { constants } from 'node:os'

import { complain } from '../gui/print.ts'
import { endChildren } from './programs.ts'

type CleanUp = () => void | Promise<void>

/** What a signal does in this process. One for the process, as its signals are. */
const state: { ends: boolean; cleanUps: CleanUp[] } = { ends: false, cleanUps: [] }

/**
 * Gives MAIN as a function that Ctrl-C, TERM and HUP end together with every program it started. Wraps the `run` of a
 * command.
 *
 * Why: Node ends at once and leaves its programs behind. After a Ctrl-C the push of scripts/plugin-version went on, and the
 * version was raised 4 s later. So the programs are ended first, with all that they started, and waited for; then what
 * `onSignal` holds runs, the last one first; then this process ends with 128 and the signal's number. MAIN stands still
 * meanwhile where it waits through `unlessEnded`.
 */
export function endedBySignals(
  main: (args: string[]) => Promise<number> | number,
): (args: string[]) => Promise<number> {
  return async (args) => {
    const listeners = (['SIGINT', 'SIGTERM', 'SIGHUP'] as const).map(
      (signal) => [signal, () => void endThisProcess(signal)] as const,
    )
    for (const [signal, listener] of listeners) process.on(signal, listener)
    try {
      return await main(args)
    } finally {
      for (const [signal, listener] of listeners) process.off(signal, listener)
    }
  }
}

async function endThisProcess(signal: NodeJS.Signals): Promise<void> {
  // A second Ctrl-C changes nothing: what the first one began has to come to its end
  if (state.ends) return
  state.ends = true
  await endChildren()
  for (const cleanUp of state.cleanUps.toReversed()) {
    try {
      await cleanUp()
    } catch (error) {
      // The others still have to run, and this process has to end with the status of the signal
      complain(String(error))
    }
  }
  process.exit(128 + constants.signals[signal])
}

/** Has a signal run CLEAN_UP before it ends this process. The function it gives takes that back. */
export function onSignal(cleanUp: CleanUp): () => void {
  state.cleanUps.push(cleanUp)
  return () => {
    const at = state.cleanUps.indexOf(cleanUp)
    if (at !== -1) state.cleanUps.splice(at, 1)
  }
}

/** Runs WORK and then CLEAN_UP, however WORK ends: a signal ends this process only after CLEAN_UP too. */
export async function cleaningUp<Result>(cleanUp: CleanUp, work: () => Promise<Result>): Promise<Result> {
  const takeBack = onSignal(cleanUp)
  try {
    return await work()
  } finally {
    takeBack()
    await cleanUp()
  }
}

/**
 * Waits for what BEGIN starts, a program or a pause. Once a signal ends this process it never comes back, and nothing new
 * begins: the code behind it would take a program that was ended for one that failed, and start the next.
 */
export async function unlessEnded<Result>(begin: () => Promise<Result>): Promise<Result> {
  const never = new Promise<Result>(() => {})
  if (state.ends) return never
  try {
    const result = await begin()
    return state.ends ? await never : result
  } catch (error) {
    if (state.ends) return never
    throw error
  }
}
