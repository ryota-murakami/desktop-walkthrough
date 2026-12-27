import { appendFileSync, renameSync, writeFileSync } from 'node:fs'
import path from 'node:path'

import type { Dw } from '../dw.ts'
import { die, Exit } from '../exit.ts'
import { clockTime } from '../os/clock.ts'
import { partOf, remove, works, writes } from '../os/files.ts'
import { holdLock, type Lock } from '../os/lock.ts'
import { journal } from '../record/store.ts'
import { anotherSessionRefused, ownerOfAnother } from '../session/owner.ts'
import type { OpenCard } from './answer.ts'
import { keepSource, type PreparedStep } from './step.ts'
import { publishWaiter, withdrawWaiter } from './waiter.ts'

/** A Prompt card to show. */
export interface NewCard extends Omit<OpenCard, 'id'> {
  text: string
  icon: string
  /** The labels of the feedback buttons: a press reaches the agent as a message, and the card stays open */
  buttons: string[]
  /** The place on the screen of what the card explains, which the HUD keeps lit: X, Y, width, height */
  anchor: number[] | undefined
  /** The card is about the Explainer's page: the HUD brings that in front */
  forPage: boolean
}

/** How long a dw waits for another one that opens a card. */
const LOCK_S = 5

/** The card as the HUD reads it from ask.json. */
function askJson(id: string, card: NewCard): string {
  const { text, ok, no, icon, buttons, anchor = null, read, forPage } = card
  // The bar shows this while the card is open, and returns to status.txt when it is gone (issue 124)
  const line =
    card.kind === 'ask'
      ? `${icon} 確認待ち：${text}（HUDの ${ok}／${no} で答えてください）`
      : `${icon} あなたの番：${text}（終わったらHUDの「${ok}」）`
  const shown = {
    id,
    text,
    ok,
    no,
    icon,
    buttons,
    line,
    anchor,
    ...(read && { read }),
    ...(forPage && { page: true }),
  }
  return `${JSON.stringify(shown, null, 2)}\n`
}

/** Ends the command for a card of a step whose session does not own the walkthrough (issue 185). */
export function refuseStepOfAnother(dw: Dw): void {
  const owner = ownerOfAnother(dw)
  if (owner !== undefined)
    throw new Exit(2, anotherSessionRefused('wait-user', '--then', owner, { letGo: false }))
}

/** A card that this process waits for. */
export interface WaitedCard {
  card: OpenCard
  /** The line of ask-waiter; undefined when another card took this one's place before the wait began */
  waiter: string | undefined
}

/** Holds the lock of the Prompt card's files, or ends the command: a dw opens its card and its waiter at once. */
async function holdCardFiles(dw: Dw): Promise<Lock> {
  const lock = await holdLock(dw, path.join(dw.paths.home, '.ask-lock'), { wait: LOCK_S })
  if (!lock) throw new Exit(1)
  return lock
}

/**
 * Puts a new card on the HUD, with this process as its waiter.
 *
 * Its order is what the HUD relies on: the waiter before the card, as the HUD reads both without the lock. A card that cannot
 * go out leaves the open one its kept file (issue 185).
 */
export async function openCard(dw: Dw, card: NewCard, step: PreparedStep | undefined): Promise<WaitedCard> {
  const { home } = dw.paths
  const id = `${Math.floor(dw.now() / 1000)}-${process.pid}`
  const part = partOf(path.join(home, 'ask.json'))
  const drop = (): void => void works(() => remove(part))
  const forget = dw.onExit(drop)
  let waiter: string
  try {
    // Written under a name of its own first: a press must never find half a card, nor an empty one
    if (!works(() => writeFileSync(part, askJson(id, card))))
      die(`the question could not be written to ${home}/ask.json`)
    // One dw at a time: two that open a card at once would leave one card's answer with nobody waiting
    const lock = await holdCardFiles(dw)
    try {
      // Again under the lock: a dw go of another session that finished meanwhile opens its cards under it (issue 185)
      if (step) refuseStepOfAnother(dw)
      waiter = publish(dw, id, part, step)
    } finally {
      lock.release()
    }
  } finally {
    drop()
    forget()
  }
  noteCard(dw, card)
  const { kind, ok, no, read } = card
  return { card: { id, kind, ok, no, read }, waiter }
}

/** Puts the written card PART, its waiter and what goes with them in place. Gives the waiter's line. Under the lock. */
function publish(dw: Dw, id: string, part: string, step: PreparedStep | undefined): string {
  const { home, bridge } = dw.paths
  const waiter = publishWaiter(dw, id)
  const giveUp = (reason: string): never => {
    // Without a line of its own the one that is there is another dw's
    if (waiter !== undefined) withdrawWaiter(dw)
    return die(reason)
  }
  if (waiter === undefined) return giveUp(`the question could not be written to ${home}/ask-waiter`)
  if (keepSource(dw, { id, isNew: true }, step) === 'not kept')
    giveUp(`the step's file could not be kept with its card in ${home}/ask-step-file`)
  works(() => remove(path.join(bridge, 'answered.json')))
  const statusCard = path.join(bridge, 'status-card')
  // Without it the bar shows no receipt of the press, and the card is there all the same
  works(() => writeFileSync(statusCard, id))
  if (!works(() => renameSync(part, path.join(home, 'ask.json')))) {
    works(() => remove(statusCard))
    giveUp(`the question could not be published to ${home}/ask.json`)
  }
  return waiter
}

/**
 * Takes the Prompt card that is open away, whichever it is, with all that goes with it.
 *
 * A dw that waits for it ends by itself: 77 for a wait without a limit or with a step, 75 at its limit for another one.
 * Called by dw act: the HUD shows no demonstration beside a card, and another screen comes now.
 *
 * @throws Exit with 1 when another session has the walkthrough by now, or a file stays. Nothing is taken away for the first.
 */
export async function withdrawCard(dw: Dw): Promise<void> {
  const { home, bridge } = dw.paths
  const lock = await holdCardFiles(dw)
  try {
    // Under the lock: a dw go of another session that finished meanwhile opens its cards under it (issue 185)
    if (ownerOfAnother(dw) !== undefined) die('another session has the walkthrough now: its card stays')
    const files = [
      path.join(home, 'ask.json'),
      path.join(home, 'ask-waiter'),
      path.join(home, 'ask-step-file'),
      path.join(bridge, 'answered.json'),
      path.join(bridge, 'status-card'),
    ]
    if (!works(() => remove(...files))) die('the open Prompt card could not be taken away')
  } finally {
    lock.release()
  }
}

/** Writes the card into the narration's log and the Record's journal. */
function noteCard(dw: Dw, { kind, text, icon, ok, no, buttons }: NewCard): void {
  const log = path.join(dw.paths.home, 'narration.log')
  writes(log, dw.err, () => appendFileSync(log, `${clockTime(dw.now())} ${kind}: ${text}\n`))
  // A reading card has no second answer
  const labels = [ok, no, ...buttons].filter((label) => label !== '')
  journal(dw, `${icon} ${text}（${labels.join('／')}）`)
}

/**
 * Makes this process the waiter of the card that is open (--wait).
 *
 * Another dw may have opened its own card since this one was read: that one keeps its waiter and its kept file. What the
 * open card kept of a prepared Note's file is read back into STEP.
 */
export async function takeUpCard(
  dw: Dw,
  card: OpenCard,
  isOpen: () => boolean,
  step: PreparedStep | undefined,
): Promise<WaitedCard> {
  const { home } = dw.paths
  const lock = await holdCardFiles(dw)
  try {
    if (step) refuseStepOfAnother(dw)
    if (!isOpen()) return { card, waiter: undefined }
    const kept = keepSource(dw, { id: card.id, isNew: false }, step)
    if (kept === 'not kept') die(`the step's file could not be kept with its card in ${home}/ask-step-file`)
    if (step) step.wasFile = kept.wasFile
    const waiter =
      publishWaiter(dw, card.id) ?? die(`the question could not be written to ${home}/ask-waiter`)
    return { card, waiter }
  } finally {
    lock.release()
  }
}
