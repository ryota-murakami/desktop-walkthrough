import path from 'node:path'

import { startBehind } from '../compose.ts'
import type { Dw } from '../dw.ts'
import { ensureLibraries, librariesPresent } from '../explain/vendor.ts'
import { buildHud, builtHud, tidyHudPrograms } from '../hud/program.ts'
import { hudAlive } from '../session/state.ts'

/**
 * `dw build [--background]`: builds this version's HUD, takes away the ones no launch used for 14 days, and fetches the
 * Explainer's libraries.
 *
 * `--background` is a session start's (hooks/hooks.json): it leaves the work to a process of its own and returns at once.
 * While a HUD runs it prepares nothing: the libraries are those of the walkthrough on screen, which can be an older
 * version's (issue 223), and a build of 30 s would slow it down. The next session start does it, and so do dw go and
 * scripts/plugin-update.
 *
 * `--ahead` is that process: a HUD that comes up meanwhile keeps its libraries.
 */
export async function build(dw: Dw, args: string[]): Promise<number> {
  const [option = ''] = args
  if (args.length > 1 || !['', '--background', '--ahead'].includes(option)) {
    dw.err('usage: dw build [--background]\n')
    return 2
  }
  if (option === '--background') {
    const isReady = (): boolean => builtHud(dw) !== undefined && librariesPresent(dw)
    if (!hudAlive(dw) && !isReady())
      startBehind(dw, ['build', '--ahead'], path.join(dw.paths.home, 'build.log'))
    return 0
  }
  if (!(await buildHud(dw))) return 3
  await tidyHudPrograms(dw)
  await ensureLibraries(dw, { ahead: option === '--ahead' })
  return 0
}
