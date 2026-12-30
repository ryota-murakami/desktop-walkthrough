import {
  chmodSync,
  closeSync,
  constants,
  fstatSync,
  ftruncateSync,
  openSync,
  readFileSync,
  renameSync,
  rmSync,
  writeSync,
} from 'node:fs'
import path from 'node:path'

import type { Dw } from '../dw.ts'
import { errorCode, isFolder, isLink, remove, works } from '../os/files.ts'
import { usualBits, writePrivate } from './permissions.ts'
import { readSections, stackedOver } from './sections.ts'
import { recordPages } from './store.ts'

/**
 * Writes handbook.md of a Record anew: every page in reading order, as it was written, both audiences' blocks included.
 *
 * One that cannot be written is said, and the pages stand. Called by the save and the clear under the Record's lock.
 */
export function rebuildHandbook(dw: Dw, record: string): void {
  const file = path.join(record, 'handbook.md')
  const staged = path.join(record, `.handbook.md.${process.pid}`)
  if (!works(() => replaceHandbook(staged, file, handbookText(dw, record)))) {
    dw.err(
      `dw: ${file} could not be rebuilt (check its permissions): it does not show the pages as they are now; the pages themselves are saved\n`,
    )
  }
  works(() => remove(staged))
}

function handbookText(dw: Dw, record: string): Buffer {
  const sections = readSections(record)
  const parts = [
    Buffer.from(
      `# ${path.basename(record)}\n\nExplainer に表示したページを、読む順にまとめたものです（desktop-walkthrough の記録）。\n`,
    ),
  ]
  for (const { number, file } of recordPages(dw, record)) {
    parts.push(Buffer.from('\n\n---\n\n'))
    // A stacked page says little without what it explains
    const over = stackedOver(record, sections, number)
    if (over) {
      const what =
        over.asked === '' ? `${over.page} に重ねた説明` : `${over.page} で選んだ「${over.asked}」の説明`
      parts.push(Buffer.from(`（ページ ${what}）\n\n`))
    }
    // One that cannot be read ends the rebuild: the handbook before still has that page
    parts.push(readFileSync(file))
  }
  return Buffer.concat(parts)
}

/**
 * Puts TEXT into handbook.md. A plain file with one name is written in place: it keeps its owner, its permissions and its
 * access control list, which a new file renamed over it would not. The whole text is on the disk beside it first: a full
 * disk leaves the handbook as it was. A write cut short is repaired by the next save.
 *
 * What is open is judged itself, so a link put there after a look is never written through. A link, a pipe or a second
 * name of another file is replaced by a new file; for a second name with that file's bits, so a private handbook stays
 * private. Throws when it is a folder or cannot be written.
 */
function replaceHandbook(staged: string, file: string, text: Buffer): void {
  writePrivate(staged, text)
  const bits = writeInPlace(file, text)
  if (bits === 'written') return
  chmodSync(staged, bits)
  if (isLink(file)) rmSync(file)
  if (isFolder(file)) throw new Error(`${file} is a folder`)
  renameSync(staged, file)
}

/** Writes a plain file that has one name; else gives the bits for the file that takes its place. */
function writeInPlace(file: string, text: Buffer): 'written' | number {
  let opened: number
  try {
    opened = openSync(file, constants.O_WRONLY | constants.O_NONBLOCK | constants.O_NOFOLLOW)
  } catch (error) {
    // Nothing there, a link, a pipe or a folder
    if (['ENOENT', 'ELOOP', 'ENXIO', 'EISDIR'].includes(errorCode(error) ?? '')) return usualBits()
    throw error
  }
  try {
    const stat = fstatSync(opened)
    if (!stat.isFile()) return usualBits()
    if (stat.nlink !== 1) return stat.mode & 0o777
    ftruncateSync(opened, 0)
    for (let at = 0; at < text.length;) at += writeSync(opened, text, at)
    return 'written'
  } finally {
    closeSync(opened)
  }
}
