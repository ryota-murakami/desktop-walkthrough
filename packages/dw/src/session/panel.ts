import path from 'node:path'

import type { Dw } from '../dw.ts'
import { firstLine } from '../os/files.ts'

/**
 * Whose panel the Explainer is, as one word to compare.
 *
 * A start writes `<id> starting` into explain/.walkthrough with the panel, and the id alone once its Record is named; dw
 * end takes the file away. A start from before that file wrote bridge/watch.gen alone. Called by the dispatcher before a
 * command waits for anything, and by the commands that change pages, once they hold the panel's lock.
 */
export function panelOf(dw: Dw): string {
  const files = [path.join(dw.paths.explain, '.walkthrough'), path.join(dw.paths.bridge, 'watch.gen')]
  return files.map((file) => `${firstLine(file)}|`).join('')
}
