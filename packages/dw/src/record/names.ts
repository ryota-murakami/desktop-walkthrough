import { accessSync, constants, readdirSync } from 'node:fs'
import path from 'node:path'

import type { Dw } from '../dw.ts'
import { firstLine, isFile, isFolder, isSamePlace, readWord, sameBytes, works } from '../os/files.ts'
import { holdLock } from '../os/lock.ts'
import { shellWord } from '../os/shell.ts'
import { asideLeft, oddEntry, pageNames, pagesWritable } from './entries.ts'
import { keptPageBack } from './pending.ts'
import { recordDir, recordPages } from './store.ts'
import { sweepRecord } from './sweep.ts'

/**
 * Whether a text can be the name of a Record: one folder name with no leading dot and no control character, as a line
 * break would split every list of Records (issue 207). Called by dw go, dw start and dw record before they write.
 */
export function isRecordName(name: string): boolean {
  return name !== '' && !name.startsWith('.') && !name.includes('/') && !/\p{Cc}/u.test(name)
}

/** A name for a message, with a `?` for each control character. */
export const printableName = (name: string): string => name.replace(/\p{Cc}/gu, '?')

/** A pages/ that cannot be listed hides whatever pages it holds (issue 207). */
function hidesPages(record: string): boolean {
  const pages = path.join(record, 'pages')
  return isFolder(pages) && !works(() => accessSync(pages, constants.R_OK | constants.X_OK))
}

/**
 * Why the folder of that name cannot be given to a new walkthrough: it holds pages, and each new page would take the
 * place of its page of that number (issue 169). Undefined when it can.
 *
 * A page counts also when no list holds it, and when a `dw` left it set aside (the next save puts it back under its
 * number) or half cleared. dw go takes up a whole Record, its pages and journal.md, and refuses pages without a journal;
 * dw start under a name and dw record refuse any folder that holds pages. After dw end, the walkthrough's own Record is
 * named as such to dw record. Called by dw go before it builds, by dw start before the build and again under its locks,
 * and by dw record under its locks.
 *
 * @param verb - The word after `dw` in the message, when it is not the command: dw go starts through dw start.
 */
export function folderTaken(
  dw: Dw,
  name: string,
  command: 'go' | 'start' | 'record',
  verb: string = command,
): string | undefined {
  const record = path.join(dw.paths.records, name)
  const hasJournal = isFile(path.join(record, 'journal.md'))
  if (command === 'go' && hasJournal) return undefined
  if (hidesPages(record)) {
    return `dw ${verb}: ${record}/pages cannot be listed. Fix: check its permissions, or use another name.`
  }
  if (!holdsAnyPage(dw, record)) return undefined
  const word = shellWord(name)
  if (command === 'record') {
    const last = readWord(path.join(dw.paths.home, 'last_record'))
    return recordDir(dw) === undefined && isSamePlace(record, last)
      ? `dw record: ${record} is the Record of the walkthrough that ended. Fix: run dw go ${word} to take it up, or choose another name (dw records lists the names in use).`
      : // A name for the walkthrough that runs: dw go there would end it
        `dw record: ${record} holds the pages of another walkthrough. Fix: choose another name (dw records lists the names in use).`
  }
  return hasJournal
    ? `dw ${verb}: ${record} is a Record with pages. Fix: run dw go ${word} to take it up, or use another name.`
    : `dw ${verb}: ${record} holds pages but no journal.md. Fix: put its journal.md back and run dw go ${word}, or use another name.`
}

function holdsAnyPage(dw: Dw, record: string): boolean {
  if (recordPages(dw, record, { quiet: true }).length > 0 || oddEntry(record)) return true
  return pageNames(record).some((name) => /^\.[0-9][^]*\.(?:aside|clearing)\./.test(name))
}

/**
 * Whether a Record can be taken up as it is; false when not, with the reason and the fix said.
 *
 * The panel would come back without an entry that no list holds, and a new page could take its number (issue 207). A page
 * that a `dw` left set aside is put back first, under the Record's lock; one that stays aside ends the resume (issue 206).
 * Called by dw start for a resume, under bridge.lock and the explainer's lock, before anything ends.
 */
export async function recordReady(dw: Dw, record: string): Promise<boolean> {
  const again = `then run dw go ${shellWord(path.basename(record))} again.`
  const refuse = (line: string): false => {
    dw.err(`${line}\n`)
    return false
  }
  // It was a Record when the command looked: a dw record that held bridge.lock can have given it another name since
  if (!isFile(path.join(record, 'journal.md'))) {
    return refuse(
      `dw: ${record} is no Record any more (another dw named it anew, or it was moved): nothing was started. dw records lists the names in use.`,
    )
  }
  if (!pagesWritable(dw, record)) return false
  if (hidesPages(record)) {
    return refuse(`dw go: ${record}/pages cannot be listed. Fix: check its permissions, ${again}`)
  }
  const odd = oddEntry(record)
  if (odd) {
    return refuse(
      `dw go: page ${odd.number} in ${record}/pages is ${odd.what}, and the panel would come back without it. Fix: rename or remove it, ${again}`,
    )
  }
  if (asideLeft(record) === undefined) return true
  const lock = await holdLock(dw, path.join(record, 'pages/.dw-lock'))
  if (!lock) return false
  sweepRecord(dw, record)
  lock.release()
  const left = asideLeft(record)
  if (left === undefined) return true
  return refuse(
    `dw go: ${record}/pages holds a page a dw set aside (${left}) that could not be put back under its number. Fix: rename it to NN-<title>.md, ${again}`,
  )
}

/**
 * Says where `dw` keeps a page that the Record could not take, as long as no page of the Record holds its text: dw end may
 * have asked for this very dw record to save it, before a dw go kept it aside (issue 214).
 *
 * Nothing is refused for it, as it is safe there. Called by dw record for the name it was given, refused or not.
 */
export function sayKeptPages(dw: Dw, record: string): void {
  for (const mark of keptMarks(path.join(dw.paths.explain, 'cleared'))) {
    // By the path too: a Record's folder can be gone. A pipe there is not waited for (issue 210)
    const of = firstLine(mark)
    if (of === '' || (of !== record && !isSamePlace(of, record))) continue
    const kept = mark.slice(0, -'.record'.length)
    if (recordPages(dw, record, { quiet: true }).some(({ file }) => sameBytes(kept, file))) continue
    dw.err(
      `dw record: a page shown for ${record} is not in it: dw kept it in ${kept}. ${keptPageBack(kept, record)}\n`,
    )
  }
}

/** The names in a folder, in order; none when it cannot be listed. */
function namesIn(folder: string): string[] {
  let names: string[] = []
  works(() => (names = readdirSync(folder)))
  return names.toSorted()
}

/** The files beside the kept pages that name their Records. */
function keptMarks(cleared: string): string[] {
  return namesIn(cleared)
    .filter((folder) => folder.startsWith('pages-'))
    .flatMap((folder) => namesIn(path.join(cleared, folder)).map((name) => path.join(cleared, folder, name)))
    .filter((file) => /^[0-9][^]*\.md\.record$/.test(path.basename(file)))
}
