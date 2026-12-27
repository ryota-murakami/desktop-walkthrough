import type { Dw } from '../dw.ts'
import { die } from '../exit.ts'
import { hudProgramThere, knowsMode } from '../hud/program.ts'
import { listWindows, type DesktopWindow } from '../windows/list.ts'

/** A window that dw act names, as it is at one moment. */
export type ActWindow = DesktopWindow

/**
 * The windows with these ids as they are now, in their order. Ends the command when one is closed, or without a list.
 *
 * Asked twice: while an app is busy the list can fail or leave its windows out. Called by `screenBefore`, before anything is
 * taken away, and by `arrangeScreen` once the HUD shows the demonstration.
 *
 * @param consequence - What does not happen for it, for the message: `nothing was changed`.
 */
export async function openWindows(dw: Dw, ids: readonly string[], consequence: string): Promise<ActWindow[]> {
  let found = await lookFor(dw, ids)
  if (!found || found.gone.length > 0) {
    await dw.sleep(300)
    found = await lookFor(dw, ids)
  }
  if (!found) die(`dw act: agent-desktop gave no list of the windows: ${consequence}`)
  if (found.gone.length > 0)
    die(`dw act: ${found.gone.join(', ')} is not open (dw windows lists the windows): ${consequence}`)
  return found.windows
}

async function lookFor(
  dw: Dw,
  ids: readonly string[],
): Promise<{ windows: ActWindow[]; gone: string[] } | undefined> {
  const all = await listWindows(dw)
  if (!all) return undefined
  const windows: ActWindow[] = []
  const gone: string[] = []
  for (const id of ids) {
    const [window, ...others] = all.filter((one) => one.id === id)
    if (window && others.length === 0) windows.push(window)
    else gone.push(id)
  }
  return { windows, gone }
}

/**
 * The HUD's program for the windowless modes of dw act. Ends the command when it has none.
 *
 * One built before them would take the flag for no state folder and start a second HUD: /reload-plugins brings a new `dw`
 * and leaves the program until dw go. Called before anything is taken away and before the first window moves.
 */
export async function actProgram(dw: Dw, consequence: string): Promise<string> {
  const program = await hudProgramThere(dw)
  if (program === undefined || !knowsMode(program, '--windows-over'))
    die(`dw act: the HUD's program is older than this dw: ${consequence}. Run dw go`)
  return program
}
