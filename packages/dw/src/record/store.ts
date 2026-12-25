import { appendFileSync, readdirSync, writeFileSync } from 'node:fs'
import path from 'node:path'

import type { Dw } from '../dw.ts'
import { clockTime } from '../os/clock.ts'
import { isFile, isFolder, plainOrAbsent, readBody, works } from '../os/files.ts'

/** One page of a Record. */
export interface RecordPage {
  number: number
  file: string
}

/** The folder of the Record this walkthrough is kept in; undefined when it is kept in none. */
export function recordDir(dw: Dw): string | undefined {
  const folder = readBody(path.join(dw.paths.home, 'record_dir'))
  return folder !== '' && isFolder(folder) ? folder : undefined
}

/**
 * Makes a folder the Record of the walkthrough that runs. It becomes the last one too, which dw handout takes when none
 * is named; dw end keeps that pointer.
 */
export function setRecordDir(dw: Dw, folder: string): void {
  writeFileSync(path.join(dw.paths.home, 'record_dir'), folder)
  writeFileSync(path.join(dw.paths.home, 'last_record'), folder)
}

/** The number a page's file name begins with: 1 and up, nine digits at most; undefined for a name that has none. */
export function pageNumber(name: string): number | undefined {
  const [, digits] = /^([0-9]{1,9})-/.exec(name) ?? []
  const number = Number(digits ?? 0)
  return number >= 1 ? number : undefined
}

/** Whether a number can be a page's: a whole one from 1, with nine digits at most. */
export function isPageNumber(number: number): boolean {
  return Number.isInteger(number) && number >= 1 && number <= 999_999_999
}

/**
 * The pages of a Record in reading order. Folders (pages/cleared-*) hold no pages.
 *
 * The one lister for resume, the handbook, records and handout. A page file with a line break in its name is said and
 * left out.
 *
 * @param options.quiet - Say nothing of such a file: for a caller that only looks.
 */
export function recordPages(dw: Dw, record: string, options: { quiet?: boolean } = {}): RecordPage[] {
  const folder = path.join(record, 'pages')
  let names: string[] = []
  works(() => (names = readdirSync(folder)))
  const pages: RecordPage[] = []
  for (const name of names.toSorted()) {
    const file = path.join(folder, name)
    if (!/^[0-9][^]*-[^]*\.md$/.test(name) || !isFile(file)) continue
    if (name.includes('\n')) {
      if (!options.quiet) dw.err(`dw: a page file in ${folder} has a line break in its name: rename it\n`)
      continue
    }
    const number = pageNumber(name)
    if (number !== undefined) pages.push({ number, file })
  }
  return pages.toSorted((one, other) => one.number - other.number)
}

/** Writes one line into the journal of the walkthrough's Record; nothing when it is kept in none. */
export function journal(dw: Dw, line: string): void {
  const record = recordDir(dw)
  if (record !== undefined) journalTo(dw, record, line)
}

/**
 * Writes one line into the journal of a Record: for a writer that goes by the Record it read once, whatever the pointer
 * to the walkthrough's Record says by then.
 *
 * False, with the reason said, when the journal is there and cannot take the line. A journal that is a link is said too,
 * and is no failure: nothing can write that line until someone puts the file back.
 */
export function journalTo(dw: Dw, record: string, line: string): boolean {
  if (!journalWritable(dw, record)) return true
  const file = path.join(record, 'journal.md')
  if (works(() => appendFileSync(file, `- ${clockTime(dw.now())} ${line}\n`))) return true
  dw.err(`dw: ${file} cannot be written (check its permissions): the journal line was not written\n`)
  return false
}

/**
 * Whether the journal of a Record can take a line: a plain file or none yet, never a link, as the line would land in
 * another file. Says why when it cannot. Called by every writer of journal.md.
 */
export function journalWritable(dw: Dw, record: string): boolean {
  const file = path.join(record, 'journal.md')
  if (plainOrAbsent(file)) return true
  dw.err(
    `dw: ${file} is a link or not a plain file: the journal line was not written (put the record's own journal.md there)\n`,
  )
  return false
}
