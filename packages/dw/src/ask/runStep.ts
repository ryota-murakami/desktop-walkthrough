import path from 'node:path'

import { match } from 'ts-pattern'

import type { Dw } from '../dw.ts'
import { holdLock } from '../os/lock.ts'
import { savePending } from '../record/pending.ts'
import { type GivesWay, type PreparedWait, preparedStepStatus } from '../session/preparedStep.ts'
import { stepSource, type PreparedStep } from './step.ts'
import { startStep, type StepGroup } from './stepGroup.ts'

/** How often the wait looks whether its step has to give way. */
const LOOK_MS = 50

/** A prepared step on the Dialog that waits for 次へ. */
export interface ArmedStep {
  step: PreparedStep
  /** What the step gives way to */
  wait: PreparedWait
  /** The step while it runs: the clean-up of the call ends it */
  running: StepGroup | undefined
}

/**
 * Says why a prepared step gives way, and gives the status of the wait.
 *
 * @param what - `did not run`, or `was interrupted` for one that ran: it may have acted already.
 */
export function givesWay(dw: Dw, status: GivesWay, what = 'did not run'): GivesWay {
  const reason = match(status)
    .with(77, () => '⏭ superseded (newer dialog, another walkthrough or dw end)')
    .with(130, () => '⏹ stopped by the user')
    .with(75, () => '✍️ the user is typing in the HUD')
    .with(76, () => '✍️ a new HUD message arrived')
    .exhaustive()
  dw.err(`${reason}: the --then step ${what}.\n`)
  return status
}

const isGivesWay = (status: number): status is GivesWay => [75, 76, 77, 130].includes(status)

/**
 * Runs the step that 次へ was asked to run, and gives its status.
 *
 * It gives way to Stop, typing, a message, a newer Dialog and another walkthrough, right before it starts and while it runs.
 * 次へ has answered the Dialog by then: the agent is told to run the step itself, as one armed again would wait for a Dialog that
 * is gone (issue 182).
 *
 * @param atPress - What the look saw that found the press: typing can end before the look here, and the step must not run
 *   then either.
 */
export async function runStep(dw: Dw, armed: ArmedStep, atPress: GivesWay | undefined): Promise<number> {
  const { step, wait } = armed
  const before = preparedStepStatus(dw, wait) || atPress
  if (before) return keptFromRunning(dw, step, before)
  // Its words once more: a file gone since the Dialog opened is said, not shown as text
  if ((await stepSource(dw, step, { words: '', source: '' })) === undefined) {
    dw.err(
      '✗ it cannot run as given (above): the --then step did not run, and 次へ closed its Dialog.\n' +
        `Fix: correct the step, then run it yourself now (dw ${step.kind} …).\n`,
    )
    return 2
  }
  const running = startStep(dw, wait, step)
  armed.running = running
  const status = (await gaveWay(dw, armed, running)) ?? (await running.ended)
  await running.end()
  if (status === 0) return 0
  if (isGivesWay(status)) givesWay(dw, status, 'was interrupted')
  else {
    // The step's own status. Without a word it would read as an answer of the Dialog (1) or as a closed HUD (3)
    dw.err(
      `✗ the --then step ended with ${status} after 次へ: read its lines above, then check what the HUD shows.\n`,
    )
  }
  if (step.kind !== 'note') await savePageLeft(dw)
  return status
}

function keptFromRunning(dw: Dw, { kind }: PreparedStep, status: GivesWay): GivesWay {
  givesWay(dw, status)
  if (status === 76) {
    dw.err(
      `Fix: 次へ closed its Dialog: answer the message first, then run the step yourself (dw ${kind} …).\n`,
    )
  } else if (status === 75) {
    dw.err(
      `Fix: 次へ closed its Dialog: wait for the user (dw gate) and read their message, then run the step yourself (dw ${kind} …).\n`,
    )
  }
  return status
}

/** Waits until the step has ended by itself (undefined), or has to give way. */
async function gaveWay(dw: Dw, { wait }: ArmedStep, running: StepGroup): Promise<GivesWay | undefined> {
  while (!running.hasEnded()) {
    const status = preparedStepStatus(dw, wait)
    if (status !== 0) return status
    await Promise.race([running.ended, dw.sleep(LOOK_MS)])
  }
  // The clean-up of a signal ended the step: the command goes no further, as after `dw.run`
  return dw.call.ending ? new Promise<never>(() => {}) : undefined
}

/**
 * Saves the page that a step left between the panel and the Record when it was ended.
 *
 * Neither lock is waited for as long as usual: 10 s would read as a Stop that did nothing. While another dw holds the
 * explainer's lock the mark stays, and that command saves the page.
 */
async function savePageLeft(dw: Dw): Promise<void> {
  const lock = await holdLock(dw, path.join(dw.paths.explain, '.dw-lock'), { wait: 2, quiet: true })
  if (!lock) return
  try {
    await savePending(dw, { wait: 2 })
  } finally {
    lock.release()
  }
}
