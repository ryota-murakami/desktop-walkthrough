import { readdirSync, renameSync } from 'node:fs'
import path from 'node:path'

import type { Dw } from '../dw.ts'
import { firstHeading } from '../explain/filter.ts'
import { numberedTitle } from '../explain/numberedTitle.ts'
import { isFile, isThere, readText, remove, works } from '../os/files.ts'
import { holdsPage, isAside, pageNames } from './entries.ts'
import { titleSlug } from './slug.ts'

/** What a save stages in pages/ under a name of its process. */
const STAGED = [/^\.sections\.rows\./, /^sections\.tsv\.part\./, /^\.[0-9].*\.md\.part\./]

/**
 * Clears what a `dw` that was ended inside a save left in a Record. False when a page it had set aside stays where it is.
 *
 * Staged files go. A page set aside goes only when the page of its number is in place, and else comes back under its
 * number, titled by its own heading: an entry under the number that is no such page (a link, a folder, a page that cannot
 * be read) is no reason to remove what could be the page's only copy (issue 206). One that cannot come back stays, and
 * each caller says so: the save goes on, the clear removes nothing, and a resume refuses the Record. Called by them under
 * the Record's lock, before they stage anything.
 */
export function sweepRecord(dw: Dw, record: string): boolean {
  const pages = path.join(record, 'pages')
  for (const name of pageNames(record)) {
    if (STAGED.some((staged) => staged.test(name)) && isFile(path.join(pages, name)))
      works(() => remove(path.join(pages, name)))
  }
  works(() => {
    for (const name of readdirSync(record)) {
      if (name.startsWith('.handbook.md.')) remove(path.join(record, name))
    }
  })
  let whole = true
  for (const name of pageNames(record).filter(isAside)) {
    const file = path.join(pages, name)
    const [, digits] = /^\.([0-9]+)\./.exec(name) ?? []
    if (digits === undefined || !isFile(file)) continue
    if (digits.length > 9 || holdsPage(dw, record, Number(digits))) works(() => remove(file))
    else if (!putBack(pages, name, digits)) whole = false
  }
  return whole
}

/** Gives a page set aside its name again. Never over anything that has the name. */
function putBack(pages: string, name: string, digits: string): boolean {
  const file = path.join(pages, name)
  const heading = firstHeading(readText(file) ?? '', 'hud') || numberedTitle(Number(digits))
  const place = path.join(pages, `${digits}-${titleSlug(heading)}.md`)
  return !isThere(place) && works(() => renameSync(file, place))
}
