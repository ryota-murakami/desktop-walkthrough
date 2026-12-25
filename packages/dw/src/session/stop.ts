import type { Dw } from '../dw.ts'
import { Exit } from '../exit.ts'
import { preparedStepGate } from './preparedStep.ts'
import { stopOn } from './state.ts'

/** What a command that Stop ends says. */
export const STOPPED = '⏹ stopped by the user: do not continue, wait for their message'

/**
 * The Stop check alone, for a command that only shows something: a line on the bar, a page, a Note.
 *
 * Such a command takes no keyboard and moves nothing, so a message the user types does not make it wait, and it never
 * ends without showing what it was given (issue 96). Stop still ends it, with 130. Called by dw say, step, explain and
 * by dw note without --code.
 */
export function stopGate(dw: Dw): void {
  preparedStepGate(dw)
  if (stopOn(dw)) throw new Exit(130, STOPPED)
}
