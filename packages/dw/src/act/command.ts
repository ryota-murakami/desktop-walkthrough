import path from 'node:path'

import { clearAnnotations } from '../annotate/request.ts'
import { askWith } from '../ask/command.ts'
import type { Dw } from '../dw.ts'
import { die } from '../exit.ts'
import { ensureHud } from '../hud/launch.ts'
import { isFile, isThere, readJson } from '../os/files.ts'
import { beginDemonstration, demonstrationContext, endDemonstration } from '../session/demonstration.ts'
import { ownerOfAnother } from '../session/owner.ts'
import { hudAlive } from '../session/state.ts'
import { stopGate } from '../session/stop.ts'
import { actArguments, windowsOf } from './arguments.ts'
import { readyDemonstration } from './arrange.ts'
import type { ActScreen, Arrangement } from './screen.ts'
import { actProgram, openWindows } from './windows.ts'

const NO_CARD = 'no card was shown'

/**
 * `dw act "<what to show>" …`: asks the user for the Mac on a card, and arranges the screen once they said yes. `dw act
 * --end` gives the Mac back.
 *
 * Asked before every demonstration: a pointer that rests does not say that the app in front is free. What can never come
 * is said before a card is shown, and before an earlier demonstration ends (issue 244).
 */
export async function act(dw: Dw, args: string[]): Promise<number> {
  if (args.length === 1 && args[0] === '--end') return actEnd(dw)
  const { text, arrangement } = actArguments(args)
  stopGate(dw)
  // A HUD that crashed comes back, so that a cleanup can ask for approval. One that the user quit stays closed
  const isMine = isFile(path.join(dw.paths.bridge, 'owner')) && ownerOfAnother(dw) === undefined
  if (!hudAlive(dw) && isMine) {
    if (!(await ensureHud(dw))) return 3
    stopGate(dw)
  }
  const context = demonstrationContext(dw)
  if (context === undefined) {
    die('dw act needs a running HUD in the current walkthrough. Run dw go first, then check the current turn')
  }
  dw.call.actContext = context
  const screen = await screenBefore(dw, arrangement)
  clearAnnotations(dw)
  await endDemonstration(dw)
  return askWith(dw, {
    ok: '実演を始める',
    no: '今はしない',
    text: `実演中は Mac を操作します。${text}`,
    onYes: async (card) => {
      await beginDemonstration(dw, card)
      await readyDemonstration(dw, screen)
    },
  })
}

/** Looks, before a card is shown, that the screen can come: the program's modes, the windows, a page to show. */
export async function screenBefore(dw: Dw, arrangement: Arrangement): Promise<ActScreen> {
  if (arrangement.kind === 'asIs') return { arrangement, before: [] }
  await actProgram(dw, NO_CARD)
  const before = await openWindows(dw, windowsOf(arrangement), NO_CARD)
  if (arrangement.kind === 'explainer' && !hasPage(dw)) {
    die(`dw act: the Explainer has no page to show on the right, ${NO_CARD}. Run dw explain <file.md> first`)
  }
  return { arrangement, before }
}

function hasPage(dw: Dw): boolean {
  const index = readJson(path.join(dw.paths.explain, 'index.json'))
  if (typeof index !== 'object' || index === null || !('current' in index)) return false
  return typeof index.current === 'number' && index.current > 0
}

/** Ends the demonstration, and waits up to 3 s until the HUD has taken its sign off the screen. */
export async function actEnd(dw: Dw): Promise<number> {
  await endDemonstration(dw)
  for (let look = 0; look < 30; look++) {
    if (!isThere(path.join(dw.paths.bridge, 'demonstration-shown')) || !hudAlive(dw)) {
      dw.out('demonstration ended\n')
      return 0
    }
    await dw.sleep(100)
  }
  die('the demonstration ended but the HUD has not confirmed it')
}
