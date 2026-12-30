import path from 'node:path'

import type { Dw } from '../dw.ts'
import { die, Exit } from '../exit.ts'
import { readBody } from '../os/files.ts'
import { readObject, textOf } from '../os/json.ts'
import { SUPERSEDED } from '../session/preparedStep.ts'
import { hiddenNote, hudAlive, inboxSize, stopOn } from '../session/state.ts'
import { STOPPED } from '../session/stop.ts'
import { surfaceOn } from '../session/surfaces.ts'
import type { OpenDialog } from './answer.ts'
import { dialogArguments, type DialogKind } from './arguments.ts'
import { openDialog, refuseStepOfAnother, takeUpDialog, type WaitedDialog } from './dialog.ts'
import { checkNoteQuestion, checkNext, checkPlace, checkText, describeDialog } from './newDialog.ts'
import { type ArmedStep, givesWay } from './runStep.ts'
import { preparedStep, type PreparedStep } from './step.ts'
import { answeredAlready, waitForAnswer } from './wait.ts'

/** Seconds a wait lasts without --until-answered. */
const LIMIT = { ask: 90, 'wait-user': 100 }

function limitOf(dw: Dw, kind: DialogKind): number {
  const asked = dw.env['DW_ASK_WAIT'] ?? ''
  return /^[0-9]+$/.test(asked) ? Number(asked) : LIMIT[kind]
}

/**
 * `dw ask "<question>"`: an approval that the user gives with one click on the HUD, 続ける or キャンセル.
 *
 * After a timeout (75) or a message (76) the Dialog stays on the HUD, and `dw ask --wait` waits for it again.
 *
 * `dw ask --note` is the one question about the Note, for a walkthrough about code: 出す switches it on until the
 * walkthrough ends. The press is the user's, so the agent cannot switch it on by itself (issue 354).
 */
export const ask = (dw: Dw, args: string[]): Promise<number> => askUser(dw, 'ask', args)

/**
 * `dw wait-user "<what to do>"`: the user does a step themselves, or presses 次へ when they are ready (--next).
 *
 * With --then, 次へ runs the next Note, page or Pause without a new turn of the agent. With --until-answered the wait has no
 * limit of its own: for a background task, which wakes the agent only when it ends.
 */
export const waitUser = (dw: Dw, args: string[]): Promise<number> => askUser(dw, 'wait-user', args)

async function askUser(dw: Dw, kind: DialogKind, args: string[]): Promise<number> {
  const asked = dialogArguments(dw, args)
  const step = asked.stepWords && (await preparedStep(dw, kind, asked.stepWords))
  checkPlace(kind, asked)
  if (step) {
    // A step belongs to a Next dialog: a new one, or the one that a message left open
    if (!asked.next && !asked.again) {
      throw new Exit(
        2,
        'dw wait-user: --then needs a Next dialog. Fix: use --next before --then, or --wait for the Dialog that is open.',
      )
    }
    // Before a Dialog or a waiter is written: 次へ would run this session's step on another one's walkthrough (issue 185)
    refuseStepOfAnother(dw)
  }
  checkNext(dw, kind, asked)
  if (asked.note) {
    checkNoteQuestion(kind, asked)
    if (surfaceOn(dw, 'note')) {
      dw.out(
        'Note is ON already: nobody was asked. Put a Note beside the lines you explain (dw note … --code)\n',
      )
      return 0
    }
  }
  if (!asked.again && !asked.next && !asked.note) checkText(dw, kind, asked.text)
  const described = asked.again ? undefined : describeDialog(dw, kind, asked)
  if (step && stopOn(dw)) return givesWay(dw, 130)
  if (described?.text === '') die(`usage: dw ${kind} "<text>" | dw ${kind} --wait`)
  const now = stateBefore(dw)
  const limit = asked.untilAnswered ? undefined : limitOf(dw, kind)
  if (described) {
    const waited = await openDialog(dw, described, step)
    hiddenNote(dw, 'the question')
    return waitForAnswer(dw, { ...waited, limit, inbox: now.inbox, step: armed(waited, now, step) })
  }
  const dialog = await dialogOnHud(dw, kind)
  if (step && !dialog.next) {
    throw new Exit(
      2,
      'dw wait-user: --then needs a Next dialog, and the Dialog that is open is none. Fix: run the step after the answer yourself.',
    )
  }
  // An answer that is there ends the command before a wait begins. A step runs for the waiter of its Dialog alone
  const answered = step ? undefined : await answeredAlready(dw, dialog)
  if (answered !== undefined) return answered
  hiddenNote(dw, 'the question')
  const waited = await takeUpDialog(dw, dialog, () => idOnHud(dw) === dialog.id, step)
  return waitForAnswer(dw, { ...waited, limit, inbox: now.inbox, step: armed(waited, now, step) })
}

/** What was there before the Dialog: what comes after it is judged by this. */
interface StateBefore {
  /** The size of the Mirror's inbox. Read before the Dialog shows: a button pressed as soon as it does counts */
  inbox: number
  /** Which walkthrough it is */
  generation: string
}

/** Looks at the walkthrough right before a Dialog goes out. Ends the command after Stop, and without a HUD. */
function stateBefore(dw: Dw): StateBefore {
  if (stopOn(dw)) throw new Exit(130, STOPPED)
  if (!hudAlive(dw)) throw new Exit(3, '❓ the HUD is not running: ask in the chat instead')
  return { inbox: inboxSize(dw), generation: readBody(path.join(dw.paths.bridge, 'watch.gen')) }
}

function armed(
  { waiter = '' }: WaitedDialog,
  { inbox, generation }: StateBefore,
  step: PreparedStep | undefined,
): ArmedStep | undefined {
  return step && { step, wait: { owner: waiter, generation, inbox }, running: undefined }
}

const idOnHud = (dw: Dw): string => textOf(readObject(path.join(dw.paths.home, 'ask.json'))?.['id'])

/**
 * The Dialog that is open. Ends the command when there is none.
 *
 * The words on its answers, and whether it is a Next dialog, belong to it and not to this call. A press takes ask.json by
 * rename for the length of one call and puts back a Dialog it did not answer: one that is not there now may be 50 ms later
 * (issue 71).
 */
async function dialogOnHud(dw: Dw, kind: DialogKind): Promise<OpenDialog> {
  if (idOnHud(dw) === '') await dw.sleep(50)
  const dialog = readObject(path.join(dw.paths.home, 'ask.json')) ?? {}
  const id = textOf(dialog['id'])
  if (id === '') {
    throw new Exit(
      SUPERSEDED,
      'dw: no pending question to wait for. A press while nobody waited comes as a message of the HUD: read it, or go on from what the HUD shows now',
    )
  }
  const { ok, no, read, grants } = dialog
  return {
    id,
    kind,
    ok: labelOf(ok, '続ける'),
    no: labelOf(no, 'キャンセル'),
    next: read === true,
    ...(grants === 'note.on' && { grantsNote: true }),
  }
}

/** The label of an answer. A Next dialog has '' for the second one. */
const labelOf = (value: unknown, usual: string): string => (typeof value === 'string' ? value : usual)
