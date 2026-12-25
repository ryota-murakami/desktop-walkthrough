import { readdirSync } from 'node:fs'
import path from 'node:path'

import { codeLinks } from '../codeLinks/index.ts'
import type { Dw } from '../dw.ts'
import { dataLine } from '../explain/panel.ts'
import { isFile, remove, works } from '../os/files.ts'

/**
 * Removes the Note shown without --keep, and leaves the kept ones: an answer the reader keeps outlives the page (issue
 * 78). Called by a new page of the Explainer and by dw debug resume, as both were what that Note was about.
 */
export function clearUnkeptNote(dw: Dw): void {
  const { explain } = dw.paths
  works(() => remove(path.join(explain, 'note.json'), path.join(explain, 'note-shown.json')))
}

/**
 * Whether a Note that is there has a code link, those of earlier steps included.
 *
 * Only its data counts: the hover script of its page names GitHub itself. Called by dw explain --clear, which leaves the
 * code cache to such a Note.
 */
export function notesHaveCodeLinks(dw: Dw): boolean {
  const { explain } = dw.paths
  const kept = path.join(explain, 'kept')
  let names: string[] = []
  works(() => (names = readdirSync(kept)))
  const notes = names.filter((name) => name.endsWith('.json') && !name.endsWith('-shown.json'))
  return [path.join(explain, 'note.json'), ...notes.map((name) => path.join(kept, name))].some((note) => {
    const html = note.replace(/\.json$/, '.html')
    return isFile(note) && isFile(html) && codeLinks(dataLine(html)).length > 0
  })
}
