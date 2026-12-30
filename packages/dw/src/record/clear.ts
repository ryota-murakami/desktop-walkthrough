import { mkdirSync, readFileSync, renameSync, rmSync } from 'node:fs'
import path from 'node:path'

import type { Dw } from '../dw.ts'
import { folderTime } from '../os/clock.ts'
import { errorCode, isFile, isFolder, isThere, remove, sameBytes, works } from '../os/files.ts'
import { holdLock } from '../os/lock.ts'
import { asideLeft, oddEntry, pagesWritable } from './entries.ts'
import { rebuildHandbook } from './handbook.ts'
import { installEntry, writePrivate } from './permissions.ts'
import { journalTo, recordDir, recordPages, type RecordPage } from './store.ts'
import { sweepRecord } from './sweep.ts'

/** What became of the Record of the walkthrough at a clear. */
export type Cleared =
  /** Every page is in the archive, or there was none, or no Record */
  | 'cleared'
  /** Some pages left the Record and others stayed, or its index still lists them */
  | 'part'
  /** Nothing was removed */
  | 'nothing'

/**
 * Moves the pages of the walkthrough's Record to pages/cleared-<time>/ and empties its sections.tsv, so that a resume, the
 * handbook and a Handout hold only the pages shown since.
 *
 * The archive is whole, every page and the index copied and compared, before anything leaves the Record. What it could not
 * hold (a link whose file is gone, a page set aside that cannot come back) stops the clear before that. Called by dw
 * explain --clear under the explainer's lock.
 */
export async function clearRecord(dw: Dw): Promise<Cleared> {
  const record = recordDir(dw)
  if (record === undefined) return 'cleared'
  // At once, without waiting for the lock
  if (!pagesWritable(dw, record) || saysOdd(dw, record)) return 'nothing'
  const pages = path.join(record, 'pages')
  const holdPages = (): ReturnType<typeof holdLock> => holdLock(dw, path.join(pages, '.dw-lock'))
  // A page that an ended dw had set aside comes back first, to be archived with the rest: under its hidden name it would
  // come back as a page of the cleared Record at the next save
  if (isFolder(pages)) {
    const sweeping = await holdPages()
    if (!sweeping) return 'nothing'
    const whole = sweepRecord(dw, record)
    sweeping.release()
    if (!whole) {
      dw.err(
        `dw: explain --clear: ${pages} holds a page a dw set aside (${asideLeft(record) ?? ''}) that could not be put back under its number: rename it to NN-<title>.md, then clear again; nothing was removed\n`,
      )
      return 'nothing'
    }
  }
  // No pages: no archive, and the sections stay as they are
  if (recordPages(dw, record).length === 0) return 'cleared'
  const lock = await holdPages()
  if (!lock) return 'nothing'
  let archive: string | undefined
  let cleared: Cleared
  let moved = 0
  try {
    // Looked at again with the lock held, where the list to archive is taken: an entry put there during the wait counts
    if (saysOdd(dw, record)) return 'nothing'
    const listed = recordPages(dw, record)
    archive = await archivePages(dw, record, listed)
    if (archive === undefined) return 'nothing'
    const stayed = removeArchived(pages, archive, listed)
    moved = listed.length - stayed.length
    if (stayed.length > 0) {
      keepRows(dw, record, archive, stayed)
      return moved > 0 ? 'part' : 'nothing'
    }
    // Renamed into place: a link or a second name of sections.tsv is never emptied through
    cleared = works(() => replaceIndex(record, '')) ? 'cleared' : 'part'
    rebuildHandbook(dw, record)
  } finally {
    lock.release()
  }
  const place = `pages/${path.basename(archive)}/`
  // The pages are archived and gone: the clear stands without its line
  if (!journalTo(dw, record, `🧹 Explainer のページをすべて消去：${moved} 枚を ${place} に移した`)) {
    dw.err(`dw: explain --clear: the journal could not be written; the pages are in ${place}\n`)
  }
  // The rows left do no harm: a page saved again takes its own row. Clearing again, with the pages gone, clears the panel
  if (cleared === 'part') {
    dw.err(
      `dw: explain --clear: the pages are in ${place}, but sections.tsv could not be emptied (check its permissions): it still lists them, and the panel is left as it was; empty sections.tsv, then clear again\n`,
    )
  }
  return cleared
}

/** Says an entry of pages/ that the archive could not hold, by its number and kind; false when there is none. */
function saysOdd(dw: Dw, record: string): boolean {
  const odd = oddEntry(record)
  if (!odd) return false
  dw.err(
    `dw: explain --clear: page ${odd.number} in pages/ is ${odd.what}: rename or remove it, then clear again; nothing was removed\n`,
  )
  return true
}

/**
 * Copies the pages and sections.tsv into a new folder of pages/ and compares each copy. Gives the folder; undefined, with
 * the reason said and no folder left, when one is not whole.
 */
export async function archivePages(
  dw: Dw,
  record: string,
  listed: readonly RecordPage[],
): Promise<string | undefined> {
  const pages = path.join(record, 'pages')
  const archive = newFolder(path.join(pages, `cleared-${folderTime(dw.now())}`))
  const refuse = (why: string): undefined => {
    if (archive !== undefined) works(() => rmSync(archive, { recursive: true, force: true }))
    dw.err(`dw: explain --clear: ${why}: nothing was removed\n`)
  }
  if (archive === undefined) return refuse(`no archive folder could be made in ${pages}`)
  // cp keeps the bits, the times and the access control list, which Node's copy does not: a private page stays private
  const copied = async (file: string): Promise<boolean> => {
    const { status } = await dw.run('/bin/cp', ['-p', file, `${archive}/`])
    return status === 0 && sameBytes(file, path.join(archive, path.basename(file)))
  }
  for (const { number, file } of listed) {
    if (!(await copied(file))) return refuse(`page ${number} could not be copied to the archive`)
  }
  const sections = path.join(pages, 'sections.tsv')
  if (isFile(sections) && !(await copied(sections))) {
    return refuse('sections.tsv could not be copied to the archive')
  }
  return archive
}

/** Makes the folder, or the next free name of it: a second clear within one second never copies over the first one's. */
function newFolder(base: string): string | undefined {
  for (let tries = 0; tries < 100; tries++) {
    const folder = tries === 0 ? base : `${base}-${tries}`
    try {
      mkdirSync(folder)
      return folder
    } catch (error) {
      if (errorCode(error) !== 'EEXIST') return undefined
    }
  }
  return undefined
}

/**
 * Removes the archived pages from pages/ and gives the numbers of those that stay.
 *
 * A page is taken out by a rename first, so an editor's save after it makes a new file, and what was taken is compared
 * with the archive. A page saved again since then goes back, or, when a newer save has its place, into the archive beside
 * the copy: no save is lost.
 */
export function removeArchived(pages: string, archive: string, listed: readonly RecordPage[]): number[] {
  const stayed: number[] = []
  for (const { number, file } of listed) {
    const out = path.join(pages, `.${number}.clearing.${process.pid}`)
    const copy = path.join(archive, path.basename(file))
    if (!works(() => renameSync(file, out))) stayed.push(number)
    else if (sameBytes(out, copy)) works(() => remove(out))
    else {
      const place = isThere(file) ? copy.replace(/\.md$/, '.saved-later.md') : file
      works(() => renameSync(out, place))
      stayed.push(number)
    }
  }
  return stayed
}

/** Leaves the rows of the pages that stayed in sections.tsv, and says which pages they are. */
function keepRows(dw: Dw, record: string, archive: string, stayed: readonly number[]): void {
  const archived = path.join(archive, 'sections.tsv')
  // One character for each byte: a row keeps bytes that are no UTF-8
  let rows: string | undefined
  works(() => (rows = readFileSync(archived, 'latin1')))
  const kept = (rows ?? '')
    .split('\n')
    .filter((line) => /^[0-9]+/.test(line) && stayed.includes(Number(line.split('\t', 1)[0])))
    .map((line) => `${line}\n`)
  const written =
    rows === undefined || works(() => replaceIndex(record, Buffer.from(kept.join(''), 'latin1')))
  rebuildHandbook(dw, record)
  dw.err(
    `dw: explain --clear: page(s) ${stayed.join(' ')} could not be removed from pages/, or were saved again meanwhile (they stay, with their sections; pages/${path.basename(archive)}/ holds every page as it was archived)\n`,
  )
  if (written) return
  dw.err(
    'dw: explain --clear: sections.tsv could not be rewritten (check its permissions): it still lists the archived pages as well\n',
  )
}

/** Stages the text beside sections.tsv and renames it into place: no reader sees half an index. */
function replaceIndex(record: string, rows: string | Uint8Array): void {
  const staged = path.join(record, `pages/.sections.tsv.${process.pid}`)
  try {
    writePrivate(staged, rows)
    installEntry(staged, path.join(record, 'pages/sections.tsv'))
  } finally {
    works(() => remove(staged))
  }
}
