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

/** Whose panel this command began on: what the dispatcher read before any wait, else what is there now. */
export function panelAtBegin(dw: Dw): string {
  return dw.call.panelAtBegin || panelOf(dw)
}

/**
 * Why a command that began on the panel BEGAN must not change the panel that is there; undefined when it may.
 *
 * It is another walkthrough's by then, or one whose Record is not named yet: a page of it would take a number of the
 * other Record, or go into none, and a name would go to the other Record (issue 172). Called by dw explain, for a page
 * and for --clear, and by dw record, under the explainer's lock.
 */
export function panelRefusal(dw: Dw, began: string): string | undefined {
  const now = panelOf(dw)
  if (now !== began) return "the panel's walkthrough ended, or another one started, while this command waited"
  if (!now.includes(' starting|')) return undefined
  return 'a walkthrough is starting (or its dw go was ended on the way: then run dw go again)'
}
