import path from 'node:path'

import { clearAnnotations } from '../annotate/request.ts'
import { withdrawDialog } from '../ask/dialog.ts'
import type { Dw } from '../dw.ts'
import { die } from '../exit.ts'
import { ensureHud } from '../hud/launch.ts'
import { say } from '../narration/say.ts'
import { isFile, isThere, readJson } from '../os/files.ts'
import {
  beginDemonstration,
  demonstrationContext,
  demonstrationRequest,
  endDemonstration,
} from '../session/demonstration.ts'
import { gate, yieldToUser } from '../session/gate.ts'
import { ownerOfAnother } from '../session/owner.ts'
import { bridgeWord, hiddenHud, hudAlive } from '../session/state.ts'
import { stopGate } from '../session/stop.ts'
import { refuseWhenOff } from '../session/surfaces.ts'
import { actArguments, windowsOf } from './arguments.ts'
import { readyDemonstration } from './arrange.ts'
import type { Arrangement } from './screen.ts'
import { actProgram, openWindows } from './windows.ts'

const UNCHANGED = 'nothing was changed'

/**
 * `dw act "<what to show>" …`: takes the Mac for a demonstration, and arranges the screen for its first action. `dw act
 * --end` gives the Mac back.
 *
 * Nobody is asked: the user watches, and the Stop button ends it. It waits only while they write in the HUD. What can never
 * come is said before anything is taken away: the demonstration that runs, the open Dialog, the Annotations (issue
 * 244). The words go on the Status bar.
 */
export async function act(dw: Dw, args: string[]): Promise<number> {
  if (args.length === 1 && args[0] === '--end') return actEnd(dw)
  const { text, arrangement } = actArguments(args)
  stopGate(dw)
  // A HUD that crashed comes back, so that a cleanup has its demonstration. One that the user quit stays closed
  const isMine = isFile(path.join(dw.paths.bridge, 'owner')) && ownerOfAnother(dw) === undefined
  if (!hudAlive(dw) && isMine) {
    if (!(await ensureHud(dw))) return 3
    stopGate(dw)
  }
  // Before the wait: a demonstration never begins over a message that came meanwhile, nor in another turn or walkthrough
  const context = demonstrationContext(dw)
  if (context === undefined) {
    die('dw act needs a running HUD in the current walkthrough. Run dw go first, then check the current turn')
  }
  await gate(dw)
  dw.call.inboxAtGate = Number(context.slice(context.lastIndexOf('/') + 1))
  await screenBefore(dw, arrangement)
  yieldToUser(dw)
  if (demonstrationContext(dw) !== context)
    die(`the walkthrough or its turn is another one since dw act began: ${UNCHANGED}`)
  clearAnnotations(dw)
  endDemonstration(dw)
  await withdrawDialog(dw)
  const said = await say(dw, [text])
  if (said !== 0) return said
  const request = demonstrationRequest(dw, context)
  // However dw act ends before the screen is ready, by a signal too, its request goes. Another dw act may have asked since
  const forget = dw.onExit(() => {
    if (bridgeWord(dw, 'demonstration') === request) endDemonstration(dw)
  })
  await beginDemonstration(dw, request)
  await readyDemonstration(dw, arrangement)
  forget()
  return 0
}

/**
 * Looks, before anything is taken away, that the screen can come: a HUD in sight, the program's modes, the windows, a page
 * to show.
 */
export async function screenBefore(dw: Dw, arrangement: Arrangement): Promise<void> {
  const hidden = hiddenHud(dw)
  if (hidden !== undefined) {
    die(
      `dw act: ${hidden}, and a demonstration needs its border and Stop button on the screen: ${UNCHANGED}. Leave it hidden, and say in the chat what you want to show`,
    )
  }
  if (arrangement.kind === 'asIs') return
  // Before a window moves: the panel would not come to its half
  if (arrangement.kind === 'explainer') refuseWhenOff(dw, 'dw act --right explainer', 'explainer')
  await actProgram(dw, UNCHANGED)
  await openWindows(dw, windowsOf(arrangement), UNCHANGED)
  if (arrangement.kind === 'explainer' && !hasPage(dw)) {
    die(
      `dw act: the Explainer has no page to show on the right: ${UNCHANGED}. Run dw explain <file.md> first`,
    )
  }
}

function hasPage(dw: Dw): boolean {
  const index = readJson(path.join(dw.paths.explain, 'index.json'))
  if (typeof index !== 'object' || index === null || !('current' in index)) return false
  return typeof index.current === 'number' && index.current > 0
}

/** Ends the demonstration, and waits up to 3 s until the HUD has taken its sign off the screen. */
export async function actEnd(dw: Dw): Promise<number> {
  endDemonstration(dw)
  for (let look = 0; look < 30; look++) {
    if (!isThere(path.join(dw.paths.bridge, 'demonstration-shown')) || !hudAlive(dw)) {
      dw.out('demonstration ended\n')
      return 0
    }
    await dw.sleep(100)
  }
  die('the demonstration ended but the HUD has not confirmed it')
}
