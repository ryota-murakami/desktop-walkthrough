import path from 'node:path'

import type { Dw } from '../dw.ts'
import { readJson, remove, replaceFile, works } from '../os/files.ts'
import { fieldsOf } from '../os/json.ts'
import { noteOwner } from '../session/owner.ts'
import { type GivesWay, preparedStepStatus, SUPERSEDED } from '../session/preparedStep.ts'
import { hudAlive, inboxSize, stopOn } from '../session/state.ts'
import { STOPPED } from '../session/stop.ts'
import { timingUserAway, timingUserBack } from '../session/timing.ts'
import { answerThere, type OpenDialog, sayNo, sayYes, takeAnswer } from './answer.ts'
import { type ArmedStep, givesWay, runStep } from './runStep.ts'
import { releaseWaiter } from './waiter.ts'

/** How often a wait looks for its answer. */
const LOOK_MS = 50
/** A HUD that a new build replaces is back within seconds, with the Dialog still open. One that stays away this long is gone. */
const HUD_GONE_MS = 15_000
/** How long a message has to reach the session. The wait then ends without that word. */
const DELIVERY_MS = 2_000
/** Looks for the Dialog, one a second, that miss it before it counts as gone: a press takes it away for one call. */
const LOST_LOOKS = 3

/** What a wait goes by. */
export interface Wait {
  dialog: OpenDialog
  /** This process's line of ask-waiter, undefined when another Dialog came first */
  waiter: string | undefined
  /** Seconds until the wait ends without an answer; undefined for one without a limit */
  limit: number | undefined
  /** The size of the Mirror's inbox before the Dialog went out: a message sent since ends the wait */
  inbox: number
  step?: ArmedStep | undefined
}

/** A wait that goes on. */
interface Waiting extends Wait {
  dw: Dw
  looks: Looks
}

/** The time that a wait has looked. */
interface Looks {
  /** In ms. A look adds one second at most: a Mac that slept, or a clock that was set, takes none of the user's time */
  passed: number
  /** Waits for the next look */
  next: () => Promise<void>
}

function looksOf(dw: Dw): Looks {
  let last = dw.now()
  const looks: Looks = {
    passed: 0,
    next: async () => {
      await dw.sleep(LOOK_MS)
      const now = dw.now()
      looks.passed += Math.min(Math.max(now - last, 0), 1000)
      last = now
    },
  }
  return looks
}

/**
 * Waits for the answer to a Dialog, does what follows it, and gives the status of the command: 0 for yes, 1 for no, 75 for no
 * answer yet, 76 for a message, 77 for a Dialog that is gone, 3 for a HUD that is gone, 130 for Stop.
 *
 * However the call ends, its line of ask-waiter goes and its prepared step ends. Called by dw ask and dw wait-user.
 */
export async function waitForAnswer(dw: Dw, wait: Wait): Promise<number> {
  dw.onExit(async () => {
    await wait.step?.running?.end()
    await releaseWaiter(dw, wait.waiter)
  })
  tellBridge(dw, wait)
  // Until the answer, Stop or the limit the user reads, and that time is not dw's
  timingUserAway(dw)
  return untilOver({ ...wait, dw, looks: looksOf(dw) })
}

/**
 * Does what follows an answer that is there already, and gives the status of the command; undefined while there is none.
 *
 * Called by `--wait`, before this process says that it waits: the Bridge then sees no wait begin.
 */
export function answeredAlready(dw: Dw, dialog: OpenDialog): Promise<number | undefined> {
  return afterAnswer({
    dialog,
    waiter: undefined,
    limit: undefined,
    inbox: 0,
    dw,
    looks: looksOf(dw),
  })
}

/**
 * Shows the Bridge that a wait began, in bridge/ask-started: a command that was refused must not end an Answer. Written also
 * for a reply that comes before the Bridge's next look.
 */
function tellBridge(dw: Dw, { waiter, limit }: Wait): void {
  if (dw.session === '' || waiter === undefined) return
  const file = path.join(dw.paths.bridge, 'ask-started')
  works(() => replaceFile(file, `${dw.session} ${waiter} ${limit === undefined ? 1 : 0}`))
}

async function untilOver(waiting: Waiting): Promise<number> {
  const { dw, dialog, limit, step, looks } = waiting
  let { inbox } = waiting
  let hudSeen = 0
  let missed = 0
  let nextSecond = 1000
  while (true) {
    const look = step ? preparedStepStatus(dw, step.wait, true) : 0
    // 次へ came before this look, with typing or a message: the Dialog is answered, and `runStep` says what became of it
    const atPress =
      (look === 75 || look === 76) && answerThere(dw, dialog.id) !== undefined ? look : undefined
    if (look === 130) return stopped(waiting)
    if (look !== 0 && !atPress) return over(waiting, () => givesWay(dw, look))
    const answered = await afterAnswer(waiting, atPress)
    if (answered !== undefined) return answered
    if (stopOn(dw)) return stopped(waiting)
    const size = inboxSize(dw)
    if (size < inbox) inbox = size
    // With a step, the look above speaks of the message
    if (size > inbox && !step) return messageCame(waiting, inbox, size)
    if (hudAlive(dw)) hudSeen = looks.passed
    else if (looks.passed - hudSeen >= HUD_GONE_MS) {
      return lastLook(waiting, () => {
        dw.err('❓ the HUD closed before an answer: ask in the chat instead\n')
        return 3
      })
    }
    if (looks.passed >= nextSecond) {
      nextSecond += 1000
      // The dispatcher leaves the pid of the owner's Claude Code to a later call while another dw holds bridge.lock, and a
      // wait can be the last call for minutes (issue 185)
      await noteOwner(dw)
      missed = askNames(dw, dialog.id) ? 0 : missed + 1
      // Another dw go, dw end, dw act or a newer Dialog took it: nobody can answer it any more
      if (limit === undefined && missed >= LOST_LOOKS) return lastLook(waiting, () => dialogIsGone(dw))
    }
    if (limit !== undefined && looks.passed >= limit * 1000) return noAnswer(waiting, limit)
    await looks.next()
  }
}

/** Does what follows the answer, and gives the status of the command; undefined while there is none. */
async function afterAnswer(waiting: Waiting, atPress?: GivesWay): Promise<number | undefined> {
  const { dw, dialog, step } = waiting
  const answer = takeAnswer(dw, dialog)
  if (answer === undefined) return undefined
  if (answer === 'no') {
    sayNo(dw, dialog)
    return over(waiting, () => 1)
  }
  sayYes(dw, dialog)
  // The wait is over: what follows is dw's own time again
  timingUserBack(dw)
  if (!step) return 0
  return runStep(dw, step, atPress)
}

/** Ends the wait: the time from here on is dw's. */
function over({ dw }: Waiting, say: () => number): number {
  timingUserBack(dw)
  return say()
}

/**
 * Ends the wait without an answer. The line of ask-waiter goes first and the answer is looked for once more: a press that
 * came while the line was there is never lost.
 */
async function lastLook(waiting: Waiting, say: () => number): Promise<number> {
  await releaseWaiter(waiting.dw, waiting.waiter)
  return (await afterAnswer(waiting)) ?? over(waiting, say)
}

/** Stop wins over the Dialog, which goes. */
function stopped(waiting: Waiting): number {
  const { dw, dialog, step } = waiting
  // The Dialog of another dw stays when the look of a step finds it
  if (!step || askNames(dw, dialog.id)) works(() => remove(path.join(dw.paths.home, 'ask.json')))
  return over(waiting, () => {
    if (step) return givesWay(dw, 130)
    dw.err(`${STOPPED}\n`)
    return 130
  })
}

/** Whether ask.json is there and names the Dialog. A press takes the file away by rename for the length of one call. */
function askNames(dw: Dw, dialog: string): boolean {
  const ask = readJson(path.join(dw.paths.home, 'ask.json'))
  return typeof ask === 'object' && ask !== null && 'id' in ask && ask.id === dialog
}

function dialogIsGone(dw: Dw): number {
  dw.err(
    '⏭ the Dialog of this wait is gone (another dw go, dw end, dw act or a newer Dialog took its place): do not wait for it again\n',
  )
  return SUPERSEDED
}

/**
 * A message of the user ends the wait, so that the agent answers it right away; the Dialog stays open.
 *
 * It waits until the Bridge has handed the message to the session, 2 s at most: the agent is told to read it.
 */
async function messageCame(waiting: Waiting, before: number, size: number): Promise<number> {
  const { dw, looks } = waiting
  const end = looks.passed + DELIVERY_MS
  let isDelivered = isMessageDelivered(dw, before, size)
  while (!isDelivered && looks.passed < end) {
    const answered = await afterAnswer(waiting)
    if (answered !== undefined) return answered
    if (stopOn(dw)) return stopped(waiting)
    await looks.next()
    isDelivered = isMessageDelivered(dw, before, size)
  }
  return lastLook(waiting, () => {
    sayMessage(waiting, isDelivered)
    return 76
  })
}

/** Whether bridge/ack speaks of the message that made the inbox grow from BEFORE to SIZE, not of a later one alone. */
function isMessageDelivered(dw: Dw, before: number, size: number): boolean {
  const { kind, offset, startOffset } = fieldsOf(readJson(path.join(dw.paths.bridge, 'ack')))
  if (kind !== 'inbox' || typeof offset !== 'number' || offset < size) return false
  return typeof startOffset !== 'number' || startOffset <= before
}

function sayMessage({ dw, dialog }: Waiting, isDelivered: boolean): void {
  const said = isDelivered
    ? '✉️ the user sent a message from the HUD while the question was open: read it and answer it first.'
    : '✉️ a HUD message was queued while the question was open, but delivery was not confirmed within 2 s: check whether it arrived in the session (or inspect bridge/errors.txt).'
  dw.err(
    `${said} The question stays on the HUD: run 'dw ${dialog.kind} --wait' afterwards to wait for it again\n`,
  )
}

function noAnswer(waiting: Waiting, limit: number): Promise<number> {
  const { dw, dialog } = waiting
  return lastLook(waiting, () => {
    dw.err(
      `⏳ no answer after ${limit}s (the question stays on the HUD; a later click arrives as a chat message): run 'dw ${dialog.kind} --wait' to keep waiting, or end the turn\n`,
    )
    return 75
  })
}
