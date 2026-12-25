import { readdirSync } from 'node:fs'
import path from 'node:path'

import type { Dw } from '../dw.ts'
import { isFile, isFolder, isLink, isReadable, works } from '../os/files.ts'
import { pageNumber, recordPages } from './store.ts'

/** Something in a Record's pages/ that has a page's number and that no list of pages holds. */
export interface OddEntry {
  number: number
  what: string
}

/** The names in a Record's pages/, in order; none when the folder cannot be listed. */
export function pageNames(record: string): string[] {
  let names: string[] = []
  works(() => (names = readdirSync(path.join(record, 'pages'))))
  return names.toSorted()
}

/**
 * The first entry of a Record's pages/ that `recordPages` leaves out: a link whose file is gone, a folder, something
 * else that is no plain file, a name with a line break, or one that ends in .MD (this disk takes it for the .md file of
 * that name, issue 207).
 *
 * Its name is never said: it comes from the page's title, which no scan for secrets has read. Called by dw handout, a
 * clear, a resume and a start, which would else go on a page short without a word, and with a number by the save of that
 * page, which could go through such a file.
 *
 * @param only - The page number to look at; any when left out.
 */
export function oddEntry(record: string, only?: number): OddEntry | undefined {
  for (const name of pageNames(record)) {
    const number = pageNumber(name)
    if (number === undefined || !/^[0-9][^]*-[^]*\.md$/i.test(name)) continue
    if (only !== undefined && number !== only) continue
    const what = oddKind(path.join(record, 'pages', name), name)
    if (what !== undefined) return { number, what }
  }
  return undefined
}

function oddKind(file: string, name: string): string | undefined {
  if (name.includes('\n')) return 'a file with a line break in its name'
  if (!name.endsWith('.md')) return 'a page whose name does not end in .md (rename it to end in .md)'
  if (isFile(file)) return undefined
  if (isFolder(file)) return 'a folder'
  return isLink(file) ? 'a link whose file is gone' : 'not a plain file'
}

/**
 * Whether anything in a Record's pages/ has page N's number, however it is spelt (1-, 01-, 001-) and whatever it is: a
 * save of that page would replace it. Called by dw record, which never puts the panel's copy over a page of the Record.
 */
export function hasPage(record: string, number: number): boolean {
  return pageNames(record).some((name) => /^[0-9][^]*-[^]*\.md$/.test(name) && pageNumber(name) === number)
}

/**
 * Whether page N is in place as `dw` writes a page: a plain file that is no link and can be read, under a name every list
 * reads. `hasPage` counts more. Called by the sweep, which removes a page set aside only then (issue 206).
 */
export function holdsPage(dw: Dw, record: string, number: number): boolean {
  return recordPages(dw, record, { quiet: true }).some(
    (page) => page.number === number && !isLink(page.file) && isReadable(page.file),
  )
}

/**
 * Whether a Record's pages may be written: a pages/ that is a link would change another folder's pages.
 *
 * Called by the save and the clear before they list, lock or write anything, and before a resume.
 */
export function pagesWritable(dw: Dw, record: string): boolean {
  if (!isLink(path.join(record, 'pages'))) return true
  dw.err(
    `dw: ${record}/pages is a symbolic link: put the record's own pages folder in its place; nothing was changed\n`,
  )
  return false
}

/** A page that a save moves out of the way: its number, the pid of that `dw` and a count. */
const ASIDE = /^\.[0-9][^]*\.aside\.[^]*\.[^]*$/

/**
 * The name of the first page a `dw` set aside that is still in pages/: after a sweep, one it could not put back under its
 * number (issue 206). Called after each sweep, and before a resume.
 */
export function asideLeft(record: string): string | undefined {
  return pageNames(record).find((name) => ASIDE.test(name))
}

/** Whether a name in pages/ is a page that a save set aside. */
export const isAside = (name: string): boolean => ASIDE.test(name)
