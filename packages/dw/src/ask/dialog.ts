import { appendFileSync, renameSync, writeFileSync } from 'node:fs'
import path from 'node:path'

import type { Dw } from '../dw.ts'
import { die, Exit } from '../exit.ts'
import { clockTime } from '../os/clock.ts'
import { partOf, remove, works, writes } from '../os/files.ts'
import { holdLock, type Lock } from '../os/lock.ts'
import { journal } from '../record/store.ts'
import { anotherSessionRefused, ownerOfAnother } from '../session/owner.ts'
import type { OpenDialog } from './answer.ts'
import { keepSource, type PreparedStep } from './step.ts'
import { publishWaiter, withdrawWaiter } from './waiter.ts'

/** A Dialog to show. */
export interface NewDialog extends Omit<OpenDialog, 'id'> {
  text: string
  icon: string
  /** The labels of the feedback buttons: a press reaches the agent as a message, and the Dialog stays open */
  buttons: string[]
  /** The place on the screen of what the Dialog explains, which the HUD keeps lit: X, Y, width, height */
  anchor: number[] | undefined
  /** The Dialog is about the Explainer's page: the HUD brings that in front */
  forPage: boolean
}

/** How long a dw waits for another one that opens a Dialog. */
const LOCK_S = 5

/** The Dialog as the HUD reads it from ask.json. */
function askJson(id: string, dialog: NewDialog): string {
  const { text, ok, no, icon, buttons, anchor = null, next, forPage, grantsBanner } = dialog
  // The bar shows this while the Dialog is open, and returns to status.txt when it is gone (issue 124)
  const line =
    dialog.kind === 'ask'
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
    // The HUD's name for it, which one of an earlier version reads too
    ...(next && { read: true }),
    ...(forPage && { page: true }),
    ...(grantsBanner && { grants: 'note.on' }),
  }
  return `${JSON.stringify(shown, null, 2)}\n`
}

/** Ends the command for a Dialog of a step whose session does not own the walkthrough (issue 185). */
export function refuseStepOfAnother(dw: Dw): void {
  const owner = ownerOfAnother(dw)
  if (owner !== undefined)
    throw new Exit(2, anotherSessionRefused('wait-user', '--then', owner, { letGo: false }))
}

/** A Dialog that this process waits for. */
export interface WaitedDialog {
  dialog: OpenDialog
  /** The line of ask-waiter; undefined when another Dialog took this one's place before the wait began */
  waiter: string | undefined
}

/** Holds the lock of the Dialog's files, or ends the command: a dw opens its Dialog and its waiter at once. */
async function holdDialogFiles(dw: Dw): Promise<Lock> {
  const lock = await holdLock(dw, path.join(dw.paths.home, '.ask-lock'), { wait: LOCK_S })
  if (!lock) throw new Exit(1)
  return lock
}

/**
 * Puts a new Dialog on the HUD, with this process as its waiter.
 *
 * Its order is what the HUD relies on: the waiter before the Dialog, as the HUD reads both without the lock. A Dialog that cannot
 * go out leaves the open one its kept file (issue 185).
 */
export async function openDialog(
  dw: Dw,
  dialog: NewDialog,
  step: PreparedStep | undefined,
): Promise<WaitedDialog> {
  const { home } = dw.paths
  const id = `${Math.floor(dw.now() / 1000)}-${process.pid}`
  const part = partOf(path.join(home, 'ask.json'))
  const drop = (): void => void works(() => remove(part))
  const forget = dw.onExit(drop)
  let waiter: string
  try {
    // Written under a name of its own first: a press must never find half a Dialog, nor an empty one
    if (!works(() => writeFileSync(part, askJson(id, dialog))))
      die(`the question could not be written to ${home}/ask.json`)
    // One dw at a time: two that open a Dialog at once would leave one Dialog's answer with nobody waiting
    const lock = await holdDialogFiles(dw)
    try {
      // Again under the lock: a dw go of another session that finished meanwhile opens its Dialogs under it (issue 185)
      if (step) refuseStepOfAnother(dw)
      waiter = publish(dw, id, part, step)
    } finally {
      lock.release()
    }
  } finally {
    drop()
    forget()
  }
  logDialog(dw, dialog)
  const { kind, ok, no, next, grantsBanner } = dialog
  return { dialog: { id, kind, ok, no, next, ...(grantsBanner && { grantsBanner }) }, waiter }
}

/** Puts the written Dialog PART, its waiter and what goes with them in place. Gives the waiter's line. Under the lock. */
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
    giveUp(`the step's file could not be kept with its Dialog in ${home}/ask-step-file`)
  works(() => remove(path.join(bridge, 'answered.json')))
  const statusDialog = path.join(bridge, 'status-card')
  // Without it the bar shows no receipt of the press, and the Dialog is there all the same
  works(() => writeFileSync(statusDialog, id))
  if (!works(() => renameSync(part, path.join(home, 'ask.json')))) {
    works(() => remove(statusDialog))
    giveUp(`the question could not be published to ${home}/ask.json`)
  }
  return waiter
}

/**
 * Takes the Dialog that is open away, whichever it is, with all that goes with it.
 *
 * A dw that waits for it ends by itself: 77 for a wait without a limit or with a step, 75 at its limit for another one.
 * Called by dw act: the HUD shows no demonstration beside a Dialog, and another screen comes now.
 *
 * @throws Exit with 1 when another session has the walkthrough by now, or a file stays. Nothing is taken away for the first.
 */
export async function withdrawDialog(dw: Dw): Promise<void> {
  const { home, bridge } = dw.paths
  const lock = await holdDialogFiles(dw)
  try {
    // Under the lock: a dw go of another session that finished meanwhile opens its Dialogs under it (issue 185)
    if (ownerOfAnother(dw) !== undefined) die('another session has the walkthrough now: its Dialog stays')
    const files = [
      path.join(home, 'ask.json'),
      path.join(home, 'ask-waiter'),
      path.join(home, 'ask-step-file'),
      path.join(bridge, 'answered.json'),
      path.join(bridge, 'status-card'),
    ]
    if (!works(() => remove(...files))) die('the open Dialog could not be taken away')
  } finally {
    lock.release()
  }
}

/** Writes the Dialog into the narration's log and the Record's journal. */
function logDialog(dw: Dw, { kind, text, icon, ok, no, buttons }: NewDialog): void {
  const log = path.join(dw.paths.home, 'narration.log')
  writes(log, dw.err, () => appendFileSync(log, `${clockTime(dw.now())} ${kind}: ${text}\n`))
  // A Next dialog has no second answer
  const labels = [ok, no, ...buttons].filter((label) => label !== '')
  journal(dw, `${icon} ${text}（${labels.join('／')}）`)
}

/**
 * Makes this process the waiter of the Dialog that is open (--wait).
 *
 * Another dw may have opened its own Dialog since this one was read: that one keeps its waiter and its kept file. What the
 * open Dialog kept of a prepared Note's file is read back into STEP.
 */
export async function takeUpDialog(
  dw: Dw,
  dialog: OpenDialog,
  isOpen: () => boolean,
  step: PreparedStep | undefined,
): Promise<WaitedDialog> {
  const { home } = dw.paths
  const lock = await holdDialogFiles(dw)
  try {
    if (step) refuseStepOfAnother(dw)
    if (!isOpen()) return { dialog, waiter: undefined }
    const kept = keepSource(dw, { id: dialog.id, isNew: false }, step)
    if (kept === 'not kept') die(`the step's file could not be kept with its Dialog in ${home}/ask-step-file`)
    if (step) step.wasFile = kept.wasFile
    const waiter =
      publishWaiter(dw, dialog.id) ?? die(`the question could not be written to ${home}/ask-waiter`)
    return { dialog, waiter }
  } finally {
    lock.release()
  }
}
