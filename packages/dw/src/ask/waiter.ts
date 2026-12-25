import path from 'node:path'

import type { Dw } from '../dw.ts'
import { firstLine, remove, replaceFile, works } from '../os/files.ts'
import { holdLock } from '../os/lock.ts'
import { withdrawDemonstrationCard } from '../session/demonstration.ts'

/*
 * ask-waiter: `<pid> <card id>`, the dw that waits for the card's answer. The HUD gives an answer to a waiter that lives
 * and names the card, and sends any other press as a message (AskNotificationRule.waiter in hud/HIGRules.swift).
 */

const waiterFile = (dw: Dw): string => path.join(dw.paths.home, 'ask-waiter')

/**
 * Says that this process waits for the card. Gives the line it wrote; undefined when it cannot.
 *
 * Called under .ask-lock, for a new card before the card itself goes out: a card the HUD showed before its waiter was there
 * would find nobody waiting.
 */
export function publishWaiter(dw: Dw, card: string): string | undefined {
  const line = `${process.pid} ${card}`
  return works(() => replaceFile(waiterFile(dw), line)) ? line : undefined
}

/** Takes the line away again, for a card that could not go out. Called under .ask-lock. */
export const withdrawWaiter = (dw: Dw): void => void works(() => remove(waiterFile(dw)))

/**
 * Takes this process's own line away: from here on the HUD sends a press as a message. The caller looks for the answer once
 * more after it, so a press that came while the line was there is never lost.
 *
 * Under the lock that a dw publishes its card and its line under: without it, the line could be another dw's by the time it
 * is removed. A lock that is not had leaves the line: the HUD takes a line whose process is gone for nobody waiting.
 *
 * @param line - What `publishWaiter` gave; undefined for a wait whose card was replaced before it began.
 * @param isOver - The call of dw ends: the request of a demonstration goes too, as no waiter can take it up. Until then it
 *   stays for the last look for the answer.
 */
export async function releaseWaiter(dw: Dw, line: string | undefined, isOver = false): Promise<void> {
  if (line === undefined) return
  const lock = await holdLock(dw, path.join(dw.paths.home, '.ask-lock'), { wait: 2, quiet: true })
  if (!lock) return
  try {
    if (isOver && dw.call.actContext !== '') withdrawDemonstrationCard(dw, line.slice(line.indexOf(' ') + 1))
    // A dw that opened a card since wrote a line of its own
    else if (firstLine(waiterFile(dw)) === line) withdrawWaiter(dw)
  } finally {
    lock.release()
  }
}
