import { appendFileSync, renameSync, writeFileSync } from 'node:fs'
import path from 'node:path'

import type { Dw } from '../dw.ts'
import { die, Exit } from '../exit.ts'
import { clockTime } from '../os/clock.ts'
import { partOf, remove, works, writes } from '../os/files.ts'
import { holdLock } from '../os/lock.ts'
import { journal } from '../record/store.ts'
import { withdrawDemonstrationCard } from '../session/demonstration.ts'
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
  /** The code it explains, for the question of its Playground button; '' for code dw cannot name */
  code: string
}

/** How long a dw waits for another one that opens a card. */
const LOCK_S = 5

/** The card as the HUD reads it from ask.json. */
function askJson(id: string, card: NewCard): string {
  const { text, ok, no, icon, buttons, anchor = null, read, forPage, code } = card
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
    ...(code !== '' && { code }),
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

/** Holds the lock of the Prompt card's files, or ends the command: a dw opens its card, its waiter and their marks at once. */
async function holdCardFiles(dw: Dw): Promise<{ release: () => void }> {
  return (
    (await holdLock(dw, path.join(dw.paths.home, '.ask-lock'), { wait: LOCK_S })) ??
    Promise.reject(new Exit(1))
  )
}

/**
 * Puts a new card on the HUD, with this process as its waiter.
 *
 * Its order is what the HUD relies on: the waiter before the card, as the HUD reads both without the lock; the marks of the
 * card before it go before the card is there, as a press on it writes them anew. A card that cannot go out leaves the open
 * one its marks and its kept file (issue 185).
 */
export async function openCard(dw: Dw, card: NewCard, step: PreparedStep | undefined): Promise<WaitedCard> {
  const { home, bridge } = dw.paths
  const isAct = dw.call.actContext !== ''
  const id = `${isAct ? 'act-' : ''}${Math.floor(dw.now() / 1000)}-${process.pid}`
  const file = path.join(home, 'ask.json')
  const part = partOf(file)
  const notWritten = `the question could not be written to ${home}`
  // Written under a name of its own first: a press must never find half a card, nor an empty one
  const drop = (): void => void works(() => remove(part))
  const forget = dw.onExit(drop)
  if (!works(() => writeFileSync(part, askJson(id, card)))) die(`${notWritten}/ask.json`)
  let waiter: string | undefined
  try {
    // One dw at a time: two that open a card at once would leave one card's answer with nobody waiting
    const lock = await holdCardFiles(dw)
    try {
      // Again under the lock: a dw go of another session that finished meanwhile opens its cards under it (issue 185)
      if (step) refuseStepOfAnother(dw)
      const withdraw = (reason: string): never => {
        if (isAct) withdrawDemonstrationCard(dw, id)
        // Without a line of its own the one that is there is another dw's
        if (waiter !== undefined) withdrawWaiter(dw)
        return die(reason)
      }
      const pending = path.join(bridge, `demonstration-pending.${id}`)
      if (isAct && !works(() => writeFileSync(pending, `${dw.call.actContext}/${id}\n`)))
        die('cannot request a demonstration')
      waiter = publishWaiter(dw, id) ?? withdraw(`${notWritten}/ask-waiter`)
      if (keepSource(dw, { id, isNew: true }, step) === 'not kept')
        withdraw(`the step's file could not be kept with its card in ${home}/ask-step-file`)
      for (const mark of ['ask-playground', 'ask-playground-used']) works(() => remove(path.join(home, mark)))
      works(() => remove(path.join(bridge, 'answered.json')))
      const isOut = works(() => {
        writeFileSync(path.join(bridge, 'status-card'), id)
        renameSync(part, file)
      })
      if (!isOut) {
        works(() => remove(path.join(bridge, 'status-card')))
        withdraw(`the question could not be published to ${file}`)
      }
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

/** Writes the card into the narration's log and the Record's journal. */
function noteCard(dw: Dw, { kind, text, icon, ok, no, buttons }: NewCard): void {
  const log = path.join(dw.paths.home, 'narration.log')
  writes(log, dw.err, () => appendFileSync(log, `${clockTime(dw.now())} ${kind}: ${text}\n`))
  const feedback = buttons.map((label) => `／${label}`).join('')
  journal(dw, `${icon} ${text}（${ok}／${no || '質問'}${feedback}）`)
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
