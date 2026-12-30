import { chmodSync, copyFileSync, mkdirSync, renameSync } from 'node:fs'
import path from 'node:path'

import { match } from 'ts-pattern'

import type { Dw } from '../dw.ts'
import { listedPage, readPanel } from '../explain/panel.ts'
import { isFile, plainOrAbsent, readPlain, remove, works } from '../os/files.ts'
import { holdLock } from '../os/lock.ts'
import { asideLeft, oddEntry, pageNames, pagesWritable } from './entries.ts'
import { rebuildHandbook } from './handbook.ts'
import { earlierBits, givePermissions, installEntry, usualBits, writePrivate } from './permissions.ts'
import { titleSlug } from './slug.ts'
import { isPageNumber, journalTo, pageNumber } from './store.ts'
import { sweepRecord } from './sweep.ts'

/** A page of the Explainer that goes into a Record. */
export interface PageToSave {
  number: number
  /** The title the panel shows */
  title: string
  /** Its Markdown */
  source: string
  /** The title given with --title, '' when the page's heading is its title */
  given: string
  /** The Record's folder, as the caller read it once: the pointer to the walkthrough's Record can move meanwhile */
  record: string
  /** No line in the journal: the page was shown before the Record was named */
  quiet?: boolean
  /** Seconds to wait for another writer of this Record; 10 when left out */
  wait?: number | undefined
}

/**
 * Keeps a page of the Explainer in a Record as pages/NN-title.md, with its row in sections.tsv and its line in the
 * journal, and writes the handbook anew.
 *
 * A save that cannot go on leaves the Record as it was and says why. The page that had the number is set aside until the
 * new one and its row are both in place. False when the page is not saved, or when the journal could not take its line:
 * the caller then says how to save it again. Called by dw explain under the explainer's lock, by dw record, and by the
 * save of a page that an ended dw explain left.
 */
export async function savePage(dw: Dw, page: PageToSave): Promise<boolean> {
  const { number, record } = page
  if (!isPageNumber(number)) {
    dw.err(
      'dw: a page whose number is not between 1 and 999999999 cannot be kept in the record: the record was left as it was\n',
    )
    return false
  }
  if (!pagesWritable(dw, record)) return false
  const pages = path.join(record, 'pages')
  works(() => mkdirSync(pages, { recursive: true }))
  const lock = await holdLock(dw, path.join(pages, '.dw-lock'), { wait: page.wait ?? 10 })
  if (!lock) return false
  try {
    // One that cannot come back stays and is said: this save does not touch it, and dw go refuses the Record until it is
    // renamed
    if (!sweepRecord(dw, record)) {
      dw.err(
        `dw: ${pages} holds a page a dw set aside (${asideLeft(record) ?? ''}) that could not be put back under its number: rename it to NN-<title>.md, or dw go cannot take up the Record\n`,
      )
    }
    const staged = await stagePage(dw, page)
    if (!staged) return false
    const saved = installPage(dw, page, staged)
    if (saved === 'failed') return false
    // Said once: the next save finds a file that is its owner's alone already
    if (staged.leftBehind) {
      dw.err(
        `dw: page ${number}: the file it took the place of was a link, or its group or its access control list was not the one a new file gets here: the new file is its owner's alone; set its group, its list or its permissions again if others should read it\n`,
      )
    }
    rebuildHandbook(dw, record)
    return saved === 'saved'
  } finally {
    lock.release()
  }
}

/** What a save has ready beside the Record's files before it changes any of them. */
interface StagedPage {
  /** The name the page gets */
  file: string
  /** Its text, with its permissions */
  part: string
  /** The new sections.tsv */
  index: string
  /** Every file of its number, however it is spelt: dw handout reads them all as this page */
  earlier: string[]
  /** The page it lies over; undefined for a page of its own */
  over: number | undefined
  leftBehind: boolean
}

/**
 * Makes everything a save needs, and changes nothing that a reader sees. Undefined, with the reason said, when one part
 * cannot be made: what was staged goes.
 *
 * All that takes time stands here: a signal still ends the command, with the Record as it was.
 */
export async function stagePage(dw: Dw, page: PageToSave): Promise<StagedPage | undefined> {
  const { number, record } = page
  const pages = path.join(record, 'pages')
  const file = path.join(pages, `${padded(number)}-${titleSlug(page.title)}.md`)
  const part = path.join(pages, `.${padded(number)}.md.part.${process.pid}`)
  const sections = path.join(pages, 'sections.tsv')
  const index = `${sections}.part.${process.pid}`
  const refuse = (why: string): undefined => {
    works(() => remove(part))
    works(() => remove(index))
    dw.err(`dw: page ${number}${why}\n`)
  }
  // A folder or a link at the page's name would take the page inside it, or write elsewhere
  if (!plainOrAbsent(file)) {
    return refuse(
      `: ${file} is not a plain file: move it away, then save the page again; the record was left as it was`,
    )
  }
  // This disk can take the name of a file that no list reads (one that ends in .MD) for the page's own: an edit in it
  // would go with this save
  const odd = oddEntry(record, number)
  if (odd) {
    return refuse(
      `: ${pages} holds that number as ${odd.what}: rename or remove it, then save the page again; the record was left as it was`,
    )
  }
  // Read before anything changes: the row of this page alone would else replace an index that cannot be read
  const rows = match(readPlain(sections))
    // One character for each byte: a row this save does not write keeps bytes that are no UTF-8
    .with({ kind: 'read' }, ({ bytes }) => bytes.toString('latin1'))
    .with({ kind: 'absent' }, () => '')
    .with({ kind: 'notPlain' }, () =>
      refuse(
        `: ${sections} is not a plain file (a link, a pipe or a folder): put the file dw wrote back, or remove it; the record was left as it was`,
      ),
    )
    .with({ kind: 'unreadable' }, () => refuse(`: ${sections} cannot be read: the record was left as it was`))
    .exhaustive()
  if (rows === undefined) return undefined
  const listed = listedPage(readPanel(dw), number)
  const row = [String(number), oneField(listed?.section ?? '')]
  if (listed?.over !== undefined) {
    row.push(oneField(page.given), String(listed.over), oneField(listed.asked ?? ''))
  } else if (page.given !== '') row.push(oneField(page.given))
  // The new index is ready before the page changes: a page is never published without its row
  const newRow = Buffer.from(row.join('\t')).toString('latin1')
  if (!works(() => writePrivate(index, Buffer.from(withRow(rows, number, newRow), 'latin1')))) {
    return refuse(": the record's sections.tsv could not be written: the record was left as it was")
  }
  const staged = works(() => {
    remove(part)
    copyFileSync(page.source, part)
    chmodSync(part, 0o600)
  })
  if (!staged) {
    return refuse(` could not be kept in the record (${pages}): its earlier version stays`)
  }
  // The tightest bits of the files it replaces, so a page made private stays private; else those of a plain write
  const earlier = pageNames(record)
    .filter((name) => pageNumber(name) === number && /^[0-9][^]*-[^]*\.md$/.test(name))
    .map((name) => path.join(pages, name))
    .filter(isFile)
  let bits = 0o777
  let ownerOnly = false
  let leftBehind = false
  for (const old of earlier) {
    const had = await earlierBits(dw, old, part)
    // No reason to give the usual ones: the page may be private
    if (!had) {
      return refuse(
        `: the permissions of its earlier file ${path.basename(old)} could not be read: the record was left as it was`,
      )
    }
    bits &= had.bits
    ownerOnly ||= had.ownerOnly
    leftBehind ||= had.leftBehind
  }
  if (!(await givePermissions(dw, part, earlier.length > 0 ? bits : usualBits(), ownerOnly))) {
    return refuse(` could not be given its permissions in the record (${pages}): its earlier version stays`)
  }
  return { file, part, index, earlier, over: listed?.over, leftBehind }
}

/**
 * Puts a staged page and its row in place, and its line into the journal, in one go: no `await` stands in here, so no
 * signal ends the command between two of the renames, which would leave the Record without the page. Nothing slow
 * belongs here: Stop's KILL follows its TERM by 100 ms.
 *
 * The files that had its number are set aside first, under hidden names that no list reads, and come back when any step
 * fails. The line is written with the page, so a Stop right after it loses no line.
 */
export function installPage(
  dw: Dw,
  page: PageToSave,
  { file, part, index, earlier, over }: StagedPage,
): 'saved' | 'journalFailed' | 'failed' {
  const { number, title, record } = page
  const pages = path.join(record, 'pages')
  // A short name, whatever the length of the file's own
  const aside = (at: number): string => path.join(pages, `.${padded(number)}.aside.${process.pid}.${at}`)
  let moved = 0
  const undo = (why: string): 'failed' => {
    earlier.slice(0, moved).forEach((old, at) => {
      if (works(() => renameSync(aside(at), old))) return
      dw.err(`dw: ${path.basename(old)} could not be put back: it is at ${aside(at)}\n`)
    })
    works(() => remove(part))
    works(() => remove(index))
    dw.err(`dw: page ${number}${why}\n`)
    return 'failed'
  }
  for (const old of earlier) {
    if (!works(() => renameSync(old, aside(moved)))) {
      return undo(
        `: its earlier file ${path.basename(old)} could not be replaced (check its permissions): the record was left as it was`,
      )
    }
    moved++
  }
  if (!works(() => renameSync(part, file))) {
    return undo(` could not be kept in the record (${pages}): its earlier version stays`)
  }
  // The page and its row are saved together: saving it again then starts from the Record as it was
  if (!works(() => installEntry(index, path.join(pages, 'sections.tsv')))) {
    works(() => remove(file))
    return undo(
      ": its row in the record's sections.tsv could not be saved (check the file's permissions): the record was left as it was",
    )
  }
  for (let at = 0; at < moved; at++) works(() => remove(aside(at)))
  if (page.quiet) return 'saved'
  const line = `📖 Explainer のページ ${number}「${title}」${over === undefined ? '' : `（ページ ${over} に重ねた）`} → pages/${path.basename(file)}`
  return journalTo(dw, record, line) ? 'saved' : 'journalFailed'
}

const padded = (number: number): string => String(number).padStart(2, '0')

/** A text as one field of sections.tsv: a tab or a line break in it would break the row. */
const oneField = (text: string): string => text.replace(/[\t\r\n]/g, ' ')

/** The number a row begins with. */
const order = (row: string): number => Number(/^[0-9]+/.exec(row)?.[0] ?? 0)

/** The rows of an index with the row of one page in place of its earlier one, in the order of their numbers. */
function withRow(rows: string, number: number, row: string): string {
  const others = rows.replace(/\n$/, '').split('\n')
  const kept = rows === '' ? [] : others.filter((line) => !line.startsWith(`${number}\t`))
  return [...kept, row]
    .toSorted((one, other) => order(one) - order(other) || (one < other ? -1 : 1))
    .map((line) => `${line}\n`)
    .join('')
}
