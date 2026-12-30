import { mkdirSync, rmSync, statSync, writeFileSync } from 'node:fs'
import path from 'node:path'

import type { Dw } from '../dw.ts'
import { clearedFolder } from '../explain/cleared.ts'
import { firstHeading } from '../explain/filter.ts'
import { isNumberedTitle, numberedTitle } from '../explain/numberedTitle.ts'
import { listedPage, pageData, pageHoldsBuild, pageHtml, pageSource, readPanel } from '../explain/panel.ts'
import {
  isFile,
  isFolder,
  isReadable,
  isThere,
  readPlain,
  readText,
  remove,
  sameBytes,
  works,
  writes,
  writtenAt,
} from '../os/files.ts'
import { textOf } from '../os/json.ts'
import { holdLock } from '../os/lock.ts'
import { shellWord } from '../os/shell.ts'
import { savePage } from './page.ts'
import { recordDir, recordPages } from './store.ts'

/** The page that dw explain is putting into the panel and then into the Record. */
export interface PendingMark {
  number: number
  /** The id of its build */
  build: string
  /** The Record's folder */
  record: string
}

/**
 * The file that holds the mark, its parts one a line. dw explain writes it under the explainer's lock before the page is
 * built and removes it once the Record took the page, or once it said that the Record could not.
 */
export const pendingFile = (dw: Dw): string => path.join(dw.paths.explain, '.recording')

/** Whether a dw explain that was ended left its mark, or a save after dw end kept it. */
export const isPending = (dw: Dw): boolean => isFile(pendingFile(dw))

/** Writes the mark of a page. One that cannot be written is said, and the page goes on. */
export function markPending(dw: Dw, { number, build, record }: PendingMark): void {
  const file = pendingFile(dw)
  writes(file, dw.err, () => writeFileSync(file, `${number}\n${build}\n${record}\n`))
}

/** Takes the mark away. */
export const unmarkPending = (dw: Dw): void => void works(() => remove(pendingFile(dw)))

/** The mark; undefined for one that is not whole, as its writer was ended inside it: it names no page. */
export function readPending(dw: Dw): PendingMark | undefined {
  const lines = (readText(pendingFile(dw)) ?? '').split('\n')
  const [number = '', build = '', record = ''] = lines
  if (lines.length < 4 || !/^[0-9]{1,9}$/.test(number)) return undefined
  return { number: Number(number), build, record }
}

/** What became of the page of a mark. */
export type PendingPage =
  /** There was no mark, or it named no page to save */
  | 'none'
  | 'saved'
  /** A copy is in explain/cleared/, and that was said */
  | 'kept'
  /** Neither saved nor kept: said with the command that saves it */
  | 'unsaved'

/** How `savePending` goes about it. */
export interface PendingOptions {
  /** Keep a copy of a page that the Record cannot take: for a start, which takes the panel away next */
  keep?: boolean
  /** Seconds to wait for another writer of the Record; 10 when left out */
  wait?: number
}

/**
 * Saves the page of the mark that a dw explain left when it was ended between the panel and the Record (Stop on a prepared
 * page, Ctrl-C). That page alone, and only while the panel lists it and shows the build that the mark names.
 *
 * - The Record lacks the page, or holds an earlier text of it: it is saved with its journal line.
 * - The Record holds the same text, written after the mark: saved again without a second line, for its row and the
 *   handbook. The same text from before the mark is an earlier showing, and the page gets its line. So does one that the
 *   journal does not name.
 * - The Record's page was changed after the mark and is not the panel's text: someone's edit, which stays.
 *
 * One attempt: the mark goes when it ends, and a page the Record could not take is named with the command that records it.
 * After dw end that command would be refused, so the mark stays then and dw record is named; while it stays, the commands
 * that change the panel stop. A copy goes into explain/cleared/, where dw deletes nothing, for a start, when the Record's
 * folder is gone and when the panel's own files cannot be read; a page that cannot be copied keeps its mark.
 *
 * Called with the explainer's lock held, by every command that takes it, before it changes the panel or the Record: dw
 * explain, dw record, a start, dw end, and a wait whose prepared step it ended.
 */
export async function savePending(dw: Dw, options: PendingOptions = {}): Promise<PendingPage> {
  if (!isPending(dw)) return 'none'
  const mark = readPending(dw)
  if (!mark) {
    unmarkPending(dw)
    return 'none'
  }
  const { number, record } = mark
  const source = pageSource(dw, number)
  const shown = judgeShown(dw, mark)
  if (shown === 'no') {
    unmarkPending(dw)
    return 'none'
  }
  const held = heldByRecord(dw, mark)
  if (held === 'edited') {
    unmarkPending(dw)
    return 'none'
  }
  const { title, given } = panelTitle(pageData(dw, number)['title'], number, source)
  if (shown === 'unknown') {
    dw.err(
      `dw: the panel's own files of page ${number} cannot be read (check their permissions in ${dw.paths.explain})\n`,
    )
  } else if (!isFolder(record)) {
    // The save would make the folder anew
    dw.err(`dw: page ${number} belongs to the Record ${record}, which is gone\n`)
  } else {
    const page = { number, title, source, given, record, quiet: held === 'saved', wait: options.wait }
    if (await savePage(dw, page)) {
      unmarkPending(dw)
      return 'saved'
    }
    if (!options.keep) return nameRetry(dw, mark, source, given)
  }
  return keepCopy(dw, mark, source, given)
}

/** Whether the panel shows the build that the mark names; `unknown` when the panel's own files cannot say so. */
function judgeShown(dw: Dw, { number, build }: PendingMark): 'yes' | 'no' | 'unknown' {
  if (build === '' || !isFile(pageSource(dw, number))) return 'no'
  const html = pageHtml(dw, number)
  const panel = readPanel(dw)
  if (isThere(html) && (!isReadable(html) || !panel)) return 'unknown'
  return pageHoldsBuild(dw, number, build) && listedPage(panel, number) ? 'yes' : 'no'
}

/** What the Record holds under the number of the mark's page. */
function heldByRecord(dw: Dw, { number, record }: PendingMark): 'edited' | 'saved' | 'other' {
  const kept = recordPages(dw, record, { quiet: true }).find((page) => page.number === number)?.file
  if (kept === undefined) return 'other'
  let keptAt = 0
  works(() => (keptAt = statSync(kept).mtimeMs))
  const markedAt = writtenAt(pendingFile(dw)) ?? 0
  if (!sameBytes(pageSource(dw, number), kept)) return keptAt > markedAt ? 'edited' : 'other'
  if (keptAt < markedAt) return 'other'
  const journal = readPlain(path.join(record, 'journal.md'))
  const named =
    journal.kind === 'read' && journal.bytes.toString('utf8').includes(`→ pages/${path.basename(kept)}`)
  return named ? 'saved' : 'other'
}

/**
 * The title of page N of the panel, and the one given with --title ('' for a page titled by its heading), as dw explain
 * titled it. Called for the page of a mark and by dw record.
 *
 * @param listed - The title in the index or in the page's data, whatever stands there.
 */
export function panelTitle(
  listed: unknown,
  number: number,
  source: string,
): { title: string; given: string } {
  const heading = firstHeading(readText(source) ?? '', 'hud')
  const known = typeof listed === 'number' || typeof listed === 'boolean' ? String(listed) : textOf(listed)
  const title = known || heading || numberedTitle(number)
  // The panel's own ページ N, for a page with no heading the HUD shows, was given by nobody
  const isGiven = title !== heading && (heading !== '' || !isNumberedTitle(title, number))
  return { title, given: isGiven ? title : '' }
}

/** Copies the page into a folder of explain/cleared/ made for it alone, and says how it comes back. */
function keepCopy(
  dw: Dw,
  { number, record }: PendingMark,
  source: string,
  given: string,
): 'kept' | 'unsaved' {
  const cleared = path.join(dw.paths.explain, 'cleared')
  const folder = clearedFolder(dw)
  const copy = path.join(folder, path.basename(source))
  const made = works(() => {
    mkdirSync(cleared, { recursive: true })
    mkdirSync(folder)
  })
  const text = readPlain(source)
  const copied =
    made && text.kind === 'read' && works(() => writeFileSync(copy, text.bytes, { flag: 'wx', mode: 0o600 }))
  if (copied && sameBytes(source, copy)) {
    // For a later dw record of that Record (`sayKeptPages`). Without it only that reminder is lost
    works(() => writeFileSync(`${copy}.record`, `${record}\n`))
    dw.err(
      `explainer: page ${number} is shown, but the record could not keep it (see above): it is kept in ${copy}. ${keptPageBack(copy, record, given)}\n`,
    )
    unmarkPending(dw)
    return 'kept'
  }
  if (made) works(() => rmSync(folder, { recursive: true, force: true }))
  dw.err(
    `explainer: page ${number} is shown, but the record could not keep it (see above), and no copy of it could be kept in ${cleared} (check that folder's permissions)\n`,
  )
  return 'unsaved'
}

/**
 * How a page kept in explain/cleared/ comes back into its Record: shown again.
 *
 * Never as a copy by hand under the old number, which the Record's next walkthrough gives to another page: dw explain
 * gives it a free one, and no page of the Record goes (issue 172).
 *
 * @param given - The title given with --title, '' for none.
 */
export function keptPageBack(copy: string, record: string, given = ''): string {
  const title = given === '' ? '' : ` --title ${shellWord(given)}`
  return `dw explain ${shellWord(copy)}${title} shows it again as a new page and records it, while ${record} is being recorded (dw go ${shellWord(path.basename(record))} takes it up)`
}

/** Names the command that saves the page: the mark stays when that is dw record. */
function nameRetry(dw: Dw, { number, record }: PendingMark, source: string, given: string): 'unsaved' {
  const name = shellWord(path.basename(record))
  const failed = `explainer: page ${number} is shown, but the record could not keep it (see above)`
  // After dw end dw explain --record is refused, and the next dw record saves the page once the Record can be written
  if (recordDir(dw) === undefined) dw.err(`${failed}: run dw record ${name} to save it\n`)
  else {
    dw.err(`${failed}: record it with: ${recordAgain(source, number, record, given)}\n`)
    unmarkPending(dw)
  }
  return 'unsaved'
}

/**
 * The command that records a page of the panel again, in place, and only while its Record is still the one being recorded.
 */
export function recordAgain(source: string, number: number, record: string, given: string): string {
  const title = given === '' ? '' : ` --title ${shellWord(given)}`
  return `dw explain ${shellWord(source)} --page ${number} --record ${shellWord(path.basename(record))}${title}`
}

/**
 * Saves the page of a mark at dw end, which has just taken the pointer to the Record away: the next dw go would drop the
 * panel and the page with it (issue 214). False, with the line that names dw record, when it is neither in the Record nor
 * kept.
 *
 * The explainer's lock and the Record's are waited for 2 s: an end does not hang on another `dw`. Called by dw end.
 */
export async function savePendingAtEnd(dw: Dw): Promise<boolean> {
  if (!isPending(dw)) return true
  const lock = await holdLock(dw, path.join(dw.paths.explain, '.dw-lock'), { wait: 2, quiet: true })
  if (lock) {
    try {
      return (await savePending(dw, { wait: 2 })) !== 'unsaved'
    } finally {
      lock.release()
    }
  }
  const [number = '', , record = ''] = (readText(pendingFile(dw)) ?? '').split('\n')
  const name = path.basename(record)
  dw.err(
    `explainer: page ${number} is shown, but the Record ${name} does not hold it yet (another dw holds the explainer): run dw record ${shellWord(name)} to save it\n`,
  )
  return false
}
