import { readFileSync, statSync } from 'node:fs'
import { BRIDGE, DW_HOME, isAlive, isFile, isFolder, leftOut, readLine } from './state.ts'

/** `cmp -s`: whether both files hold the same bytes. Called by syncMirrorPage. */
function sameBytes(one: string, other: string): boolean {
  if (statSync(one).size !== statSync(other, { throwIfNoEntry: false })?.size) return false
  return readFileSync(one).equals(readFileSync(other))
}

/** `sync_mirror_page` of scripts/dw while the HUD's page is this version's. Another page is copied under a lock: left out. */
function syncMirrorPage(pluginFolder: string): void {
  const built = `${pluginFolder}/packages/mirror/dist/index.html`
  if (!isFile(built) || !isFolder(`${DW_HOME}/mirror`)) return
  if (!sameBytes(built, `${DW_HOME}/mirror/index.html`)) leftOut('copying the Mirror page')
}

/** `ensure_hud` of scripts/dw while the HUD runs. A HUD that is gone is launched again: left out. Called by say.ts. */
export function ensureHud(pluginFolder: string): void {
  if (!isFile(`${BRIDGE}/owner`)) return
  syncMirrorPage(pluginFolder)
  if (!isAlive(readLine(`${DW_HOME}/hud.pid`))) leftOut('launch_hud')
}
