import type { Dw } from '../dw.ts'

/** A Prompt card with two answers. */
export interface TwoAnswers {
  text: string
  /** The button that says yes */
  ok: string
  /** The button that says no */
  no: string
  /** Runs once the user has said yes, in the waiter of the card, before the command ends with 0. Its Exit ends the command */
  onYes: (card: string) => Promise<void>
}

/**
 * Shows a Prompt card, waits for its answer and gives the exit status of the command that asked: `cmd_ask` of scripts/dw
 * with `--ok` and `--no`.
 *
 * With `dw.call.actContext` set it is the card of a demonstration: its request goes with the waiter. Called by `act`, which
 * joins `COMMANDS` and the list in scripts/dw once this shows a card.
 */
export function openCard(_dw: Dw, _card: TwoAnswers): Promise<number> {
  throw new Error('comes with the card lane')
}
