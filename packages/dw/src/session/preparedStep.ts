import path from 'node:path'

import type { Dw } from '../dw.ts'
import { Exit } from '../exit.ts'
import { firstLine, isFile, readText } from '../os/files.ts'
import { isAlive } from '../os/process.ts'
import { ownerOfAnother } from './owner.ts'
import { hudAlive, inboxSize, stopOn } from './state.ts'

/** The wait that a prepared step belongs to, as the waiter handed it over in the environment. */
export interface PreparedWait {
  /** `<pid of the waiter> <Dialog id>`, the line of ask-waiter */
  owner: string
  /** The walkthrough's generation as the Dialog was armed */
  generation: string
  /** The size of the Mirror's inbox as the Dialog was armed */
  inbox: number
}

/** The status of a wait whose Dialog, walkthrough or session was replaced, and of its step. */
export const SUPERSEDED = 77

/** Why a prepared step gives way. */
export type GivesWay = 75 | 76 | 130 | typeof SUPERSEDED

/**
 * Whether the waiter may still run its prepared step: 0, or the status that says why not.
 *
 * 77: another Dialog, walkthrough or session has taken over, or the waiter is gone. 130: Stop. 75: the user types. 76: a
 * new message. A press takes ask.json away, and the waiter's line survives it, but not a Dialog that replaced this one.
 * The owner is read at every look too: another session's dw go writes its generation a moment before its name (issue
 * 185). The waiter has to be alive: one that KILL ended leaves its line (issue 197). Called by `preparedStepGate` in the
 * step, and by the waiter at each look.
 *
 * @param waiting - The Dialog is still open: a draft in the HUD then ends nothing until the press.
 */
export function preparedStepStatus(dw: Dw, wait: PreparedWait, waiting = false): 0 | GivesWay {
  const { bridge, home } = dw.paths
  const owner = firstLine(path.join(home, 'ask-waiter'))
  const [waiter = '', card = ''] = splitOnce(owner)
  if (
    firstLine(path.join(bridge, 'watch.gen')) !== wait.generation ||
    owner !== wait.owner ||
    ownerOfAnother(dw) !== undefined ||
    !isAlive(waiter) ||
    holdsAnotherDialog(dw, card)
  ) {
    return SUPERSEDED
  }
  if (stopOn(dw)) return 130
  const typing = hudAlive(dw) && isFile(path.join(home, 'typing'))
  if (typing && (!waiting || isFile(path.join(home, `ask-answer.${card}`)))) return 75
  return inboxSize(dw) === wait.inbox ? 0 : 76
}

/** Ends a prepared step whose wait is over. An ordinary command has no waiter. Called at every gate. */
export function preparedStepGate(dw: Dw): void {
  const owner = dw.env['DW_WAIT_OWNER']
  if (!owner) return
  const wait = {
    owner,
    generation: dw.env['DW_WAIT_GENERATION'] ?? '',
    inbox: Number(dw.env['DW_INBOX_BASE'] ?? 0),
  }
  const status = preparedStepStatus(dw, wait)
  if (status !== 0) throw new Exit(status)
}

/** Whether ask.json holds another Dialog than this one. One read decides: a press takes the file away by rename. */
function holdsAnotherDialog(dw: Dw, card: string): boolean {
  const ask = readText(path.join(dw.paths.home, 'ask.json')) ?? ''
  return ask.trim() !== '' && !ask.includes(`"id": "${card}"`) && !ask.includes(`"id":"${card}"`)
}

function splitOnce(line: string): [string, string] {
  const at = line.indexOf(' ')
  return at === -1 ? [line, line] : [line.slice(0, at), line.slice(at + 1)]
}
