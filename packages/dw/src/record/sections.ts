import path from 'node:path'

import { firstHeading, type Audience } from '../explain/filter.ts'
import { isNumberedTitle, numberedTitle } from '../explain/numberedTitle.ts'
import { readPlain } from '../os/files.ts'
import { hasPage } from './entries.ts'

/** What a Record's sections.tsv says of one page. */
export interface SectionRow {
  /** The section it was filed under, '' for none */
  section: string
  /** The title given with --title, '' when the page's heading is its title */
  given: string
  /** The page it was stacked over (dw explain --over) */
  over?: number
  /** What was selected there, '' when nothing was */
  asked: string
}

/** The rows of a sections.tsv by page number. */
export type Sections = ReadonlyMap<number, SectionRow>

/**
 * Reads the text of a sections.tsv: `N<TAB>section[<TAB>title[<TAB>page it lies over<TAB>selected text]]`.
 *
 * The first row of a number counts. A blank section, as Records from before the first dw step had it, is no section.
 * Called with the copy that dw handout and a resume read once, and by `readSections`.
 */
export function parseSections(text: string): Sections {
  const rows = new Map<number, SectionRow>()
  for (const line of text.split('\n')) {
    const [number = '', section = '', given = '', over = '', asked = ''] = line.split('\t')
    if (!/^[0-9]+$/.test(number) || rows.has(Number(number))) continue
    const under = /^[1-9][0-9]*$/.test(over) ? Number(over) : undefined
    rows.set(Number(number), {
      section: section.trim() === '' ? '' : section,
      given,
      ...(under !== undefined && under !== Number(number) && { over: under }),
      asked,
    })
  }
  return rows
}

/** The rows of a Record's own sections.tsv; none when it is not there, no plain file or not readable. */
export function readSections(record: string): Sections {
  const found = readPlain(path.join(record, 'pages/sections.tsv'))
  return parseSections(found.kind === 'read' ? found.bytes.toString('utf8') : '')
}

/**
 * The page that page N was stacked over and what was selected there; undefined for a page of its own, and for one whose
 * source the Record does not hold any more. Called by the handbook, a resume and dw handout.
 */
export function stackedOver(
  record: string,
  sections: Sections,
  number: number,
): { page: number; asked: string } | undefined {
  const row = sections.get(number)
  if (row?.over === undefined || !hasPage(record, row.over)) return undefined
  return { page: row.over, asked: row.asked }
}

/** A page of a Record whose title is asked for. */
export interface TitledPage {
  number: number
  /** Its file in pages/ */
  file: string
  /** Its Markdown: dw handout reads each page once */
  text: string
}

/**
 * The title of a page of a Record as an audience reads it: the one given with --title, else its first heading for that
 * audience, else its file name. Called by a resume and dw handout.
 */
export function recordedTitle(page: TitledPage, sections: Sections, audience: Audience): string {
  const title = sections.get(page.number)?.given || firstHeading(page.text, audience)
  if (title !== '') return title
  const numbered = numberedTitle(page.number)
  // The file is named after the title the HUD showed: a heading only the HUD shows is none for a Handout
  if (audience === 'handout' && firstHeading(page.text, 'hud') !== '') return numbered
  const name = path.basename(page.file, '.md').replace(/^[^-]*-/, '')
  return isNumberedTitle(name.replace('-', ' '), page.number) ? numbered : name
}
