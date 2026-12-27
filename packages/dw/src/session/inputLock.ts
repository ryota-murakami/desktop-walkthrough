import path from 'node:path'

import type { Dw } from '../dw.ts'
import { Exit } from '../exit.ts'
import { isFile, isFolder } from '../os/files.ts'
import { holdLock } from '../os/lock.ts'
import { yieldToUser } from './gate.ts'
import { hudAlive } from './state.ts'
import { stopGate } from './stop.ts'

/** How long a command waits for a question to be written. As long as `gate` waits for the Input box. */
const LONGEST_QUESTION_MS = 100_000
/** How often it is looked again whether the field is closed. */
const LOOK_MS = 50

/** Whether the user writes a question in the Question field. Only a live HUD says so. */
export function userAsks(dw: Dw): boolean {
  return isFile(path.join(dw.paths.home, 'side-typing')) && hudAlive(dw)
}

/**
 * Whether the Bridge held this command back while the user wrote a question, before `dw` began (`tool.call` in
 * hooks/register.ts). The question is over by now: nothing else tells of it. The mark is there as long as that call runs.
 */
export function wasHeldForQuestion(dw: Dw): boolean {
  return isFile(path.join(dw.paths.bridge, 'held-for-question')) && hudAlive(dw)
}

/**
 * Waits while the user writes a Side question (issue 320). It ends no demonstration: the HUD keeps that alive meanwhile.
 *
 * Called by `gate` before a command, and by `withInput` before each act.
 *
 * @returns Whether it had to wait: what was looked at before may be another thing now.
 */
export async function waitForQuestion(dw: Dw): Promise<boolean> {
  if (!userAsks(dw)) return false
  const end = dw.now() + LONGEST_QUESTION_MS
  while (userAsks(dw)) {
    stopGate(dw)
    if (dw.now() >= end) {
      throw new Exit(
        75,
        "✍️ the user is still writing a question: do nothing else; run 'dw gate' to wait for them, then run this command again",
      )
    }
    await dw.sleep(LOOK_MS)
  }
  return true
}

/**
 * Does one act that sends input or moves a window, while the Question field cannot take the keyboard.
 *
 * Why: the agent's keys go to whatever has the keyboard. The field takes the same lock before it becomes the key window, and
 * holds it until the app has its keys again (`InputLock` in hud/QuestionField.swift). So every program that acts on another
 * app runs in here, one act at a time; a test fails on one that does not.
 *
 * @param act - One act: one call of a program.
 * @param look - What the act relies on, looked at again when it had to wait: the focus, a place, a name. It ends the command
 *   when that is no longer so. It is told whether the user asked something meanwhile, or only another `dw` acted.
 */
export async function withInput<Result>(
  dw: Dw,
  act: () => Promise<Result>,
  look: (hasAsked: boolean) => Promise<unknown> = () => Promise.resolve(),
): Promise<Result> {
  // What a command that a signal ended still has to do: the act it was in has the lock
  if (dw.call.hasInput) return act()
  let hasWaited = false
  let hasAsked = false
  while (true) {
    if (await waitForQuestion(dw)) hasWaited = hasAsked = true
    // Outside a walkthrough there is no field
    if (!isFolder(dw.paths.bridge)) return act()
    const lock = await holdLock(dw, path.join(dw.paths.bridge, 'input.lock'), {
      fixed: true,
      wait: 0,
      quiet: true,
    })
    if (!lock) {
      // The field, or an act of another dw, has it
      hasWaited = true
      stopGate(dw)
      await dw.sleep(15)
      continue
    }
    try {
      // The field shows before it asks for the lock
      if (userAsks(dw)) continue
      yieldToUser(dw)
      if (hasWaited) {
        await look(hasAsked)
        // The look takes its time, and Stop or a message may have come meanwhile
        yieldToUser(dw)
      }
      dw.call.hasInput = true
      return await act()
    } finally {
      dw.call.hasInput = false
      lock.release()
    }
  }
}
