import path from 'node:path'

import type { Dw } from '../dw.ts'
import { Exit } from '../exit.ts'
import { touchExisting } from '../os/files.ts'
import { ACT_FORM, demonstrationShown } from './demonstration.ts'
import { waitForQuestion } from './inputLock.ts'
import { inboxSize, stopOn, userTypes } from './state.ts'
import { STOPPED, stopGate } from './stop.ts'

/**
 * Honors the HUD before a command acts: Stop ends it (130), a message that is being typed is waited for.
 *
 * The wait has a limit, so a tool call never hangs the session: 75 means "still typing". Called first by every command
 * that takes the keyboard or moves a window, and by dw gate.
 */
export async function gate(dw: Dw): Promise<void> {
  stopGate(dw)
  const base = dw.env['DW_INBOX_BASE']
  // Before the wait: a message that comes meanwhile is read before the command acts
  dw.call.inboxAtGate = base ? Number(base) : inboxSize(dw)
  // A question beside the work ends nothing: the command goes on once it is asked
  await waitForQuestion(dw)
  // A new focus change ends the demonstration. Waiting here would act on a past approval
  if (dw.call.demonstration !== '') return yieldToUser(dw)
  const asked = dw.env['DW_GATE_WAIT'] ?? ''
  const limit = /^[0-9]+$/.test(asked) ? Number(asked) : 100
  let looks = 0
  while (userTypes(dw)) {
    if (looks === 0) dw.err('✍️ the user is typing a message in the HUD: waiting\n')
    await dw.sleep(200)
    looks++
    if (stopOn(dw)) throw new Exit(130, STOPPED)
    if (looks >= limit * 5) {
      throw new Exit(
        75,
        `✍️ the user is still typing after ${limit}s: do nothing else; run 'dw gate' again to keep waiting`,
      )
    }
  }
  if (looks === 0) return
  dw.err('▶ resumed\n')
  await dw.sleep(500)
  // Typing resumed, Stop pressed or a message sent during that pause ends the command before it acts
  yieldToUser(dw)
}

/**
 * Gives way to the user in the middle of a command: typing in the HUD or a new message ends it (75), Stop too (130).
 *
 * Why: `gate` asks once, before the command starts. An acting command then calls programs that take up to seconds, and
 * a user who starts to type meanwhile must not lose the focus. Called right before each such step.
 */
export function yieldToUser(dw: Dw): void {
  stopGate(dw)
  if (userTypes(dw)) {
    throw new Exit(
      75,
      "✍️ the user has begun to type a message in the HUD, so this ends here: do nothing else; run 'dw gate' to wait for them, read their message (if they sent one), then run this command again",
    )
  }
  if (dw.call.inboxAtGate !== undefined && inboxSize(dw) > dw.call.inboxAtGate) {
    throw new Exit(
      75,
      '✍️ the user sent a message in the HUD, so this ends here: read their message before you go on',
    )
  }
  if (dw.call.demonstration === '') return
  if (!demonstrationShown(dw)) {
    // Stop ends a demonstration too: pressed since the look above, it is what the agent has to hear
    stopGate(dw)
    throw new Exit(75, `dw: the demonstration ended. For a new one run ${ACT_FORM}`)
  }
  // One command may act several times. Never recreate a request that was withdrawn
  touchExisting(path.join(dw.paths.bridge, 'demonstration'))
}
