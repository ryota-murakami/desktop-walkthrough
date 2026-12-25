import { chmodSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs'

import type { Dw } from '../dw.ts'
import { isFile, isFolder, isLink } from '../os/files.ts'

/** The permission bits a file has for its owner, its group and others. */
export const bitsOf = (file: string): number => statSync(file).mode & 0o777

/** The bits a plain write gives a new file. */
export const usualBits = (): number => 0o666 & ~process.umask()

/** What a page that takes another file's place may take of that file's permissions. */
export interface EarlierBits {
  bits: number
  /** The bits mean less for the new file: it is to be its owner's alone, without a list its folder hands down */
  ownerOnly: boolean
  /** Something of the earlier file does not come along: a bit for its group or others, its list, or it was a link */
  leftBehind: boolean
}

/**
 * The permission bits that the new file STAGED may take from FILE, whose place it takes.
 *
 * Bits name no group and hold no access control list: they mean for STAGED what they meant for FILE only when both have
 * the same group and the same list. Where they do not, or where FILE is a link, others could get through STAGED what
 * FILE kept from them: only the owner's part is given. Undefined when FILE's bits cannot be read. Called by the save.
 */
export async function earlierBits(dw: Dw, file: string, staged: string): Promise<EarlierBits | undefined> {
  let had
  let now
  try {
    // Of the file behind a link: a link's own bits are 755 whatever it leads to
    had = statSync(file)
    now = statSync(staged)
  } catch {
    return undefined
  }
  const bits = had.mode & 0o777
  const [hadList, nowList] = await Promise.all([listOf(dw, file), listOf(dw, staged)])
  const link = isLink(file)
  // A list that cannot be read counts as one the other file does not have
  if (!link && had.gid === now.gid && hadList !== undefined && hadList === nowList) {
    return { bits, ownerOnly: false, leftBehind: false }
  }
  return {
    bits: bits & 0o700,
    ownerOnly: true,
    leftBehind: link || (bits & 0o077) !== 0 || hadList !== '',
  }
}

/**
 * The access control list of a file as `ls` prints it, its own entries and those its folder handed down; '' for none,
 * undefined when it cannot be listed. For a link it is the link's own.
 */
async function listOf(dw: Dw, file: string): Promise<string | undefined> {
  const { status, stdout } = await dw.run('/bin/ls', ['-leb', file], { stderr: 'ignore' })
  return status === 0 ? stdout.trimEnd().split('\n').slice(1).join('\n') : undefined
}

/**
 * Gives a staged page its permission bits before it takes its name; false when it cannot have them.
 *
 * @param ownerOnly - Its folder's list goes too: an entry there could let in who the earlier file kept out.
 */
export async function givePermissions(
  dw: Dw,
  staged: string,
  bits: number,
  ownerOnly: boolean,
): Promise<boolean> {
  if (ownerOnly) {
    const { status } = await dw.run('/bin/chmod', ['-N', staged], { stderr: 'ignore' })
    if (status !== 0) return false
  }
  try {
    chmodSync(staged, bits)
    return true
  } catch {
    return false
  }
}

/**
 * Writes a file that its owner alone can read, for what `dw` stages beside a Record's index: its rows may be those of an
 * index made private. What was under the name goes first; a link there is never written through. Throws when it cannot.
 */
export function writePrivate(file: string, text: string | Uint8Array): void {
  rmSync(file, { force: true })
  writeFileSync(file, text, { flag: 'wx', mode: 0o600 })
}

/**
 * Puts a staged file in place of a Record's sections.tsv by a rename: a reader sees the old index or the new one, never
 * half of one.
 *
 * It gets the bits of the file it replaces, so a private index stays private whichever command rewrote it, else those of
 * a plain write. A link is replaced itself, never followed. Throws, with the index as it was, when the bits cannot be
 * given or the index cannot be replaced. Called by the save and the clear under the Record's lock.
 */
export function installEntry(staged: string, file: string): void {
  // The bits first, or no rename: an index made private is never replaced by one others can read
  chmodSync(staged, isFile(file) && !isLink(file) ? bitsOf(file) : usualBits())
  if (isLink(file)) rmSync(file)
  if (isFolder(file)) throw new Error(`${file} is a folder`)
  renameSync(staged, file)
}
