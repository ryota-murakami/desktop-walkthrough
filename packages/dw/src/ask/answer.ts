import { renameSync, statSync, utimesSync, writeFileSync } from 'node:fs'
import path from 'node:path'

import type { Dw } from '../dw.ts'
import { die } from '../exit.ts'
import { readingBrief } from '../explain/reading.ts'
import { firstLine, isFile, partOf, readWord, remove, works, writes } from '../os/files.ts'
import { journal } from '../record/store.ts'
import { ACT_FORM } from '../session/demonstration.ts'
import { timingUserBack } from '../session/timing.ts'
import type { CardKind } from './arguments.ts'

/** The card that a wait is for. */
export interface OpenCard {
  id: string
  kind: CardKind
  /** The labels of the two answers. A reading card has no second one: '' */
  ok: string
  no: string
  /** A reading card */
  read: boolean
}

/** The file that the HUD leaves the answer to a card in: `<id> ok` or `<id> no`. */
export const answerFile = (dw: Dw, card: string): string => path.join(dw.paths.home, `ask-answer.${card}`)

/**
 * Takes the answer to a card; undefined while there is none.
 *
 * By rename, as the HUD takes one back whose waiter looks gone: exactly one of the two has it, and an answer is never
 * delivered twice (issue 71). Ends the command for a demonstration that was withdrawn: dw act --end wakes the waiter though
 * the user pressed nothing. Called at every look of a wait, and once more after `releaseWaiter`.
 */
export function takeAnswer(dw: Dw, card: OpenCard): 'ok' | 'no' | undefined {
  const isAct = dw.call.actContext !== ''
  if (isAct && !isFile(path.join(dw.paths.bridge, `demonstration-pending.${card.id}`))) {
    timingUserBack(dw)
    die(`the demonstration is no longer current. For a new one run ${ACT_FORM}`)
  }
  const file = answerFile(dw, card.id)
  const taken = path.join(dw.paths.home, `.ask-answer.${card.id}.${process.pid}`)
  if (!isFile(file) || !works(() => renameSync(file, taken))) return undefined
  const words = firstLine(taken).split(' ')
  const isYes = words.at(-1) === 'ok'
  if (words[0] === card.id) writeReceipt(dw, card, isYes, taken)
  works(() => remove(taken))
  if (words[0] !== card.id) return undefined
  return isYes ? 'ok' : 'no'
}

/**
 * Has the bar say which answer was given, while it still shows this card: bridge/answered.json, dated as the press, so that
 * newer narration wins (`navigationReceipt` in hud/Pending.swift).
 */
function writeReceipt(dw: Dw, { id, ok, no, read }: OpenCard, isYes: boolean, taken: string): void {
  if (readWord(path.join(dw.paths.bridge, 'status-card')) !== id) return
  const receipt = { id, label: isYes ? ok : no, paused: !isYes && (read || dw.call.actContext !== '') }
  const file = path.join(dw.paths.bridge, 'answered.json')
  const part = partOf(file)
  const isWritten = works(() => {
    writeFileSync(part, `${JSON.stringify(receipt, null, 2)}\n`)
    const { atime, mtime } = statSync(taken)
    utimesSync(part, atime, mtime)
    renameSync(part, file)
  })
  if (!isWritten) works(() => remove(part))
}

/**
 * Prints a line about an answer. One that standard output does not take is said on standard error, and the command goes on:
 * the answer is used up by then, and an error's status 1 would read as the user's no.
 */
const say = (dw: Dw, text: string): void => void writes('standard output', dw.err, () => dw.out(text))

/** Tells the agent that the user said yes, or has finished. */
export function sayYes(dw: Dw, { kind, ok }: OpenCard): void {
  journal(dw, `  → 「${ok}」`)
  say(dw, `✅ ${ok}: the user answered yes / finished\n`)
  // After a hand-over the agent learns how much of the page was marked as read
  const brief = kind === 'wait-user' ? readingBrief(dw) : ''
  if (brief !== '') say(dw, `${brief}\n`)
}

/** Tells the agent that the user said no, and what that asks of it. */
export function sayNo(dw: Dw, { id, no, read }: OpenCard): void {
  journal(dw, `  → 「${no}」`)
  if (dw.call.actContext !== '') {
    works(() => remove(path.join(dw.paths.bridge, `demonstration-pending.${id}`)))
    say(dw, `⏸ ${no}: the user declined this demonstration. Leave the Mac with them\n`)
  } else if (read && no !== '') {
    // A reading card that an earlier HUD left has 中断
    say(
      dw,
      `⏸ ${no}: the user paused the reading: ask nothing. Say it on the bar and wait for their message\n`,
    )
  } else say(dw, `❌ ${no}: the user declined / could not do it: ask on the HUD what happened\n`)
}
