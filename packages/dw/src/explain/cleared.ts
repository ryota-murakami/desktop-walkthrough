import path from 'node:path'

import type { Dw } from '../dw.ts'
import { folderTime } from '../os/clock.ts'
import { isThere } from '../os/files.ts'

/**
 * A folder of explain/cleared/ that is not there yet, for pages kept aside. dw deletes nothing in explain/cleared/.
 *
 * Two in one second and one `dw` (a page whose Record is gone, then the panel's own pages at a clear) get two. Called by
 * dw explain --clear and by the save of a page that an ended dw explain left.
 */
export function clearedFolder(dw: Dw): string {
  const base = path.join(dw.paths.explain, 'cleared', `pages-${folderTime(dw.now())}-${process.pid}`)
  let folder = base
  for (let tries = 1; isThere(folder); tries++) folder = `${base}-${tries}`
  return folder
}
