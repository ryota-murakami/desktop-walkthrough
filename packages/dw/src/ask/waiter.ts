import path from 'node:path'

import type { Dw } from '../dw.ts'
import { firstLine, remove, replaceFile, works } from '../os/files.ts'
import { holdLock } from '../os/lock.ts'

/*
 * ask-waiter: `<pid> <Dialog id>`, the dw that waits for the Dialog's answer. The HUD gives an answer to a waiter that lives
 * and names the Dialog, and sends any other press as a message (DialogNotificationRule.waiter in hud/HIGRules.swift).
 */

const waiterFile = (dw: Dw): string => path.join(dw.paths.home, 'ask-waiter')

/**
 * Says that this process waits for the Dialog. Gives the line it wrote; undefined when it cannot.
 *
 * Called under .ask-lock, for a new Dialog before the Dialog itself goes out: a Dialog the HUD showed before its waiter was there
 * would find nobody waiting.
 */
export function publishWaiter(dw: Dw, dialog: string): string | undefined {
  const line = `${process.pid} ${dialog}`
  return works(() => replaceFile(waiterFile(dw), line)) ? line : undefined
}

/** Takes the line away again, for a Dialog that could not go out. Called under .ask-lock. */
export const withdrawWaiter = (dw: Dw): void => void works(() => remove(waiterFile(dw)))

/**
 * Takes this process's own line away: from here on the HUD sends a press as a message. The caller looks for the answer once
 * more after it, so a press that came while the line was there is never lost.
 *
 * Under the lock that a dw publishes its Dialog and its line under: without it, the line could be another dw's by the time it
 * is removed. A lock that is not had leaves the line: the HUD takes a line whose process is gone for nobody waiting.
 *
 * @param line - What `publishWaiter` gave; undefined for a wait whose Dialog was replaced before it began.
 */
export async function releaseWaiter(dw: Dw, line: string | undefined): Promise<void> {
  if (line === undefined) return
  const lock = await holdLock(dw, path.join(dw.paths.home, '.ask-lock'), { wait: 2, quiet: true })
  if (!lock) return
  try {
    // A dw that opened a Dialog since wrote a line of its own
    if (firstLine(waiterFile(dw)) === line) withdrawWaiter(dw)
  } finally {
    lock.release()
  }
}
