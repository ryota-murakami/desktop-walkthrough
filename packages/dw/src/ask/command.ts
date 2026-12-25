import path from 'node:path'

import type { Dw } from '../dw.ts'
import { die, Exit } from '../exit.ts'
import { noPlaceNote } from '../note/shown.ts'
import { readBody } from '../os/files.ts'
import { readObject, textOf } from '../os/json.ts'
import { hiddenNote, hudAlive, inboxSize, stopOn } from '../session/state.ts'
import { STOPPED } from '../session/stop.ts'
import type { OpenCard } from './answer.ts'
import { cardArguments, type CardKind } from './arguments.ts'
import { type NewCard, openCard, refuseStepOfAnother, takeUpCard, type WaitedCard } from './card.ts'
import { checkPlace, checkReading, describeCard } from './newCard.ts'
import { type ArmedStep, givesWay } from './runStep.ts'
import { preparedStep, type PreparedStep } from './step.ts'
import { answeredAlready, waitForAnswer } from './wait.ts'

/** Seconds a wait lasts without --until-answered. */
const LIMIT = { ask: 90, 'wait-user': 100 }

function limitOf(dw: Dw, kind: CardKind): number {
  const asked = dw.env['DW_ASK_WAIT'] ?? ''
  return /^[0-9]+$/.test(asked) ? Number(asked) : LIMIT[kind]
}

/**
 * `dw ask "<question>"`: an approval that the user gives with one click on the HUD, 続ける or キャンセル.
 *
 * After a timeout (75) or a message (76) the card stays on the HUD, and `dw ask --wait` waits for it again.
 */
export const ask = (dw: Dw, args: string[]): Promise<number> => askUser(dw, 'ask', args)

/**
 * `dw wait-user "<what to do>"`: the user does a step themselves, or reads (--read), and says on the HUD when they are done.
 *
 * With --then, 次へ runs the next Note, page or Pause without a new turn of the agent. With --until-answered the wait has no
 * limit of its own: for a background task, which wakes the agent only when it ends.
 */
export const waitUser = (dw: Dw, args: string[]): Promise<number> => askUser(dw, 'wait-user', args)

async function askUser(dw: Dw, kind: CardKind, args: string[]): Promise<number> {
  const asked = cardArguments(args)
  const step = asked.stepWords && (await preparedStep(dw, kind, asked.stepWords))
  checkPlace(kind, asked)
  if (step) {
    // A step belongs to a reading card: a new one, or the one that a message left open
    if (!asked.read && !asked.again) {
      throw new Exit(
        2,
        'dw wait-user: --then needs a reading card. Fix: use --read before --then, or --wait for the card that is open.',
      )
    }
    // Before a card or a waiter is written: 次へ would run this session's step on another one's walkthrough (issue 185)
    refuseStepOfAnother(dw)
  }
  checkReading(kind, asked)
  const described = asked.again ? undefined : describeCard(dw, kind, asked)
  if (step && stopOn(dw)) return givesWay(dw, 130)
  if (described?.card.text === '') die(`usage: dw ${kind} "<text>" | dw ${kind} --wait`)
  const now = stateBefore(dw)
  const limit = asked.untilAnswered ? undefined : limitOf(dw, kind)
  if (described) {
    const waited = await openCard(dw, described.card, step)
    hiddenNote(dw, 'the question')
    if (described.missingPlace !== undefined) noPlaceNote(dw, 'this card', described.missingPlace)
    return waitForAnswer(dw, { ...waited, limit, inbox: now.inbox, step: armed(waited, now, step) })
  }
  const card = await cardOnHud(dw, kind)
  if (step && !card.read) {
    throw new Exit(
      2,
      'dw wait-user: --then needs a reading card, and the card that is open is none. Fix: run the step after the answer yourself.',
    )
  }
  // An answer that is there ends the command before a wait begins. A step runs for the waiter of its card alone
  const answered = step ? undefined : await answeredAlready(dw, card)
  if (answered !== undefined) return answered
  hiddenNote(dw, 'the question')
  const waited = await takeUpCard(dw, card, () => idOnHud(dw) === card.id, step)
  return waitForAnswer(dw, { ...waited, limit, inbox: now.inbox, step: armed(waited, now, step) })
}

/** A Prompt card with two answers, for a command of its own. */
export interface TwoAnswers extends Pick<NewCard, 'text' | 'ok' | 'no'> {
  /** Runs once the user has said yes, in the wait for the card, before the command ends with 0. Its Exit ends the command */
  onYes: (card: string) => Promise<void>
}

/**
 * Shows a Prompt card, waits for its answer and gives the exit status of the command that asked.
 *
 * With `dw.call.actContext` set it is the card of a demonstration: its request goes with the waiter. Called by dw act.
 */
export async function askWith(dw: Dw, { onYes, ...answers }: TwoAnswers): Promise<number> {
  const { inbox } = stateBefore(dw)
  const icon = dw.env['DW_ASK_ICON'] || '❓'
  const plain = { read: false, forPage: false, buttons: [], anchor: undefined, code: '' }
  const waited = await openCard(dw, { ...plain, ...answers, kind: 'ask', icon }, undefined)
  hiddenNote(dw, 'the question')
  return waitForAnswer(dw, { ...waited, limit: limitOf(dw, 'ask'), inbox, onYes })
}

/** What was there before the card: what comes after it is judged by this. */
interface StateBefore {
  /** The size of the Mirror's inbox. Read before the card shows: a button pressed as soon as it does counts */
  inbox: number
  /** Which walkthrough it is */
  generation: string
}

/** Looks at the walkthrough right before a card goes out. Ends the command after Stop, and without a HUD. */
function stateBefore(dw: Dw): StateBefore {
  if (stopOn(dw)) throw new Exit(130, STOPPED)
  if (!hudAlive(dw)) throw new Exit(3, '❓ the HUD is not running: ask in the chat instead')
  return { inbox: inboxSize(dw), generation: readBody(path.join(dw.paths.bridge, 'watch.gen')) }
}

function armed(
  { waiter = '' }: WaitedCard,
  { inbox, generation }: StateBefore,
  step: PreparedStep | undefined,
): ArmedStep | undefined {
  return step && { step, wait: { owner: waiter, generation, inbox }, running: undefined }
}

const idOnHud = (dw: Dw): string => textOf(readObject(path.join(dw.paths.home, 'ask.json'))?.['id'])

/**
 * The card that is open. Ends the command when there is none.
 *
 * The words on its answers, and whether it is a reading card, belong to it and not to this call. A press takes ask.json by
 * rename for the length of one call and puts back a card it did not answer: one that is not there now may be 50 ms later
 * (issue 71).
 */
async function cardOnHud(dw: Dw, kind: CardKind): Promise<OpenCard> {
  if (idOnHud(dw) === '') await dw.sleep(50)
  const card = readObject(path.join(dw.paths.home, 'ask.json')) ?? {}
  const id = textOf(card['id'])
  if (id === '') die('no pending question to wait for')
  const { ok, no, read } = card
  return { id, kind, ok: labelOf(ok, '続ける'), no: labelOf(no, 'キャンセル'), read: read === true }
}

/** The label of an answer. A reading card has '' for the second one. */
const labelOf = (value: unknown, usual: string): string => (typeof value === 'string' ? value : usual)
