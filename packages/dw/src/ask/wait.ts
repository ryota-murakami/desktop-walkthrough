import path from 'node:path'

import type { Dw } from '../dw.ts'
import { isFile, readJson, remove, replaceFile, works } from '../os/files.ts'
import { fieldsOf } from '../os/json.ts'
import { stoppable } from '../os/stoppable.ts'
import { ACT_FORM, askNames } from '../session/demonstration.ts'
import { noteOwner } from '../session/owner.ts'
import { type GivesWay, preparedStepStatus, SUPERSEDED } from '../session/preparedStep.ts'
import { hudAlive, inboxSize, stopOn } from '../session/state.ts'
import { STOPPED } from '../session/stop.ts'
import { timingUserAway, timingUserBack } from '../session/timing.ts'
import { answerFile, type OpenCard, playgroundUsed, sayNo, sayYes, takeAnswer } from './answer.ts'
import { type ArmedStep, givesWay, runStep } from './runStep.ts'
import { releaseWaiter } from './waiter.ts'

/** How often a wait looks for its answer. */
const LOOK_MS = 50
/** A HUD that a new build replaces is back within seconds, with the card still open. One that stays away this long is gone. */
const HUD_GONE_MS = 15_000
/** How long a message has to reach the session. The wait then ends without that word. */
const DELIVERY_MS = 2_000
/** Looks for the card, one a second, that miss it before it counts as gone: a press takes it away for one call. */
const LOST_LOOKS = 3

/** What a wait goes by. */
export interface Wait {
  card: OpenCard
  /** This process's line of ask-waiter, undefined when another card came first */
  waiter: string | undefined
  /** Seconds until the wait ends without an answer; undefined for one without a limit */
  limit: number | undefined
  /** The size of the Mirror's inbox before the card went out: a message sent since ends the wait */
  inbox: number
  step?: ArmedStep | undefined
  /** Runs once the user has said yes, before the command ends with 0. Its Exit ends the command */
  onYes?: ((dw: Dw, card: string) => Promise<void>) | undefined
}

/** A wait that goes on. */
interface Waiting extends Wait {
  /** The call as the wait uses it: it stands still once a clean-up runs */
  dw: Dw
  /** The call itself, for what still has to go on then */
  call: Dw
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
 * Waits for the answer to a card, does what follows it, and gives the status of the command: 0 for yes, 1 for no, 75 for no
 * answer yet, 76 for a message, 77 for a card that is gone, 3 for a HUD that is gone, 130 for Stop.
 *
 * However the call ends, its line of ask-waiter goes and its prepared step ends. Called by dw ask, dw wait-user and dw act.
 */
export async function waitForAnswer(call: Dw, wait: Wait): Promise<number> {
  const { dw, stop } = stoppable(call)
  call.onExit(async () => {
    // A signal's clean-up runs beside this work, which would start a step after its end
    await stop()
    await wait.step?.running?.end()
    await releaseWaiter(call, wait.waiter, true)
  })
  tellBridge(dw, wait)
  // Until the answer, Stop or the limit the user reads, and that time is not dw's
  timingUserAway(dw)
  return untilOver({ ...wait, dw, call, looks: looksOf(dw) })
}

/**
 * Does what follows an answer that is there already, and gives the status of the command; undefined while there is none.
 *
 * Called by `--wait`, before this process says that it waits: the Bridge then sees no wait begin.
 */
export function answeredAlready(dw: Dw, card: OpenCard): Promise<number | undefined> {
  return afterAnswer({
    card,
    waiter: undefined,
    limit: undefined,
    inbox: 0,
    dw,
    call: dw,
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
  const { dw, card, limit, step, looks } = waiting
  let { inbox } = waiting
  let hudSeen = 0
  let missed = 0
  let nextSecond = 1000
  while (true) {
    const look = step ? preparedStepStatus(dw, step.wait, true) : 0
    // 次へ came before this look, with typing or a message: the card is answered, and `runStep` says what became of it
    const atPress = (look === 75 || look === 76) && isFile(answerFile(dw, card.id)) ? look : undefined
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
      missed = askNames(dw, card.id) ? 0 : missed + 1
      // Another dw go, dw end or a newer card took it: nobody can answer it any more
      if (limit === undefined && missed >= LOST_LOOKS) return lastLook(waiting, () => cardIsGone(dw))
    }
    if (limit !== undefined && looks.passed >= limit * 1000) return noAnswer(waiting, limit)
    await looks.next()
  }
}

/** Does what follows the answer, and gives the status of the command; undefined while there is none. */
async function afterAnswer(waiting: Waiting, atPress?: GivesWay): Promise<number | undefined> {
  const { dw, call, card, step, onYes } = waiting
  const answer = takeAnswer(dw, card)
  if (answer === undefined) return undefined
  if (answer === 'no') {
    sayNo(dw, card)
    return over(waiting, () => 1)
  }
  const isReminded = sayYes(dw, card)
  // The wait is over: what follows is dw's own time again
  timingUserBack(dw)
  await onYes?.(dw, card.id)
  if (!step) return 0
  const cameBack = isReminded || playgroundUsed(dw, card.id)
  // The agent checks the setup first: a Pause would resume the Debug session before it, and a Note's place may be gone. A
  // page acts on nothing and stands beside nothing: it runs at once (issue 80)
  if (cameBack && step.step.kind !== 'explain') {
    dw.err(
      '↩ Playground came first: the --then step did not run. Check what the walkthrough set up, then run the step yourself.\n',
    )
    return 0
  }
  const status = await runStep(call, dw, step, atPress)
  if (status === 0 && cameBack) {
    dw.out(
      '↩ Playground came first: the --then step ran. Check what the walkthrough set up before a Note, a Pause, an action or a page about it, and correct the page with --page <n> if it is wrong now.\n',
    )
  }
  return status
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

/** Stop wins over the card, which goes. */
function stopped(waiting: Waiting): number {
  const { dw, card, step } = waiting
  // The card of another dw stays when the look of a step finds it
  if (!step || askNames(dw, card.id)) works(() => remove(path.join(dw.paths.home, 'ask.json')))
  return over(waiting, () => {
    if (step) return givesWay(dw, 130)
    dw.err(`${STOPPED}\n`)
    return 130
  })
}

function cardIsGone(dw: Dw): number {
  dw.err(
    '⏭ the card of this wait is gone (another dw go, dw end or a newer card took its place): do not wait for it again\n',
  )
  return SUPERSEDED
}

/**
 * A message of the user ends the wait, so that the agent answers it right away; the card stays open.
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

function sayMessage({ dw, card }: Waiting, isDelivered: boolean): void {
  if (dw.call.actContext !== '') {
    dw.err(
      isDelivered
        ? '✉️ the user sent a message from the HUD. Read and answer it first.\n'
        : '✉️ a HUD message was queued. Check whether it arrived in the session before continuing.\n',
    )
    dw.err(`The demonstration request ended. For a new one run ${ACT_FORM}\n`)
    return
  }
  const said = isDelivered
    ? '✉️ the user sent a message from the HUD while the question was open: read it and answer it first.'
    : '✉️ a HUD message was queued while the question was open, but delivery was not confirmed within 2 s: check whether it arrived in the session (or inspect bridge/errors.txt).'
  dw.err(
    `${said} The question stays on the HUD: run 'dw ${card.kind} --wait' afterwards to wait for it again\n`,
  )
}

function noAnswer(waiting: Waiting, limit: number): Promise<number> {
  const { dw, card } = waiting
  return lastLook(waiting, () => {
    dw.err(
      dw.call.actContext === ''
        ? `⏳ no answer after ${limit}s (the question stays on the HUD; a later click arrives as a chat message): run 'dw ${card.kind} --wait' to keep waiting, or end the turn\n`
        : `⏳ no answer after ${limit}s. The demonstration request ended. For a new one run ${ACT_FORM}\n`,
    )
    return 75
  })
}
