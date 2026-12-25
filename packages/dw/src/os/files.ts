import {
  accessSync,
  closeSync,
  constants,
  fstatSync,
  lstatSync,
  openSync,
  readFileSync,
  renameSync,
  rmSync,
  type Stats,
  statSync,
  utimesSync,
  writeFileSync,
} from 'node:fs'
import { randomBytes } from 'node:crypto'
import path from 'node:path'

/** What `readPlain` found at a path. */
export type PlainRead =
  | { kind: 'read'; bytes: Buffer }
  | { kind: 'absent' }
  /** A link, a pipe, a folder: not a file `dw` wrote */
  | { kind: 'notPlain' }
  | { kind: 'unreadable' }

/** The code of a file system error, such as `ENOENT`. Called by every catch that tells one failure from another. */
export function errorCode(error: unknown): string | undefined {
  return error instanceof Error && 'code' in error && typeof error.code === 'string' ? error.code : undefined
}

/**
 * Why a call of the file system failed, such as `ENOSPC: no space left on device`: the error's own text without the paths
 * behind it. The name of a page's file is made from its title, which is not printed everywhere.
 */
export function reasonOf(error: unknown): string {
  return (error instanceof Error ? error.message : String(error)).split(', ', 1)[0]!
}

/**
 * Reads a file that has to be a plain one: opened once, no link followed, no pipe waited for.
 *
 * Why: a look at the path and then an open can meet two different things. What is open is judged here. Called where
 * `dw` reads a Record's index, a Note's files and what the HUD or the user could have replaced.
 */
export function readPlain(file: string): PlainRead {
  return readOpened(file, constants.O_NOFOLLOW)
}

/**
 * The text of a file, or undefined when no plain file can be read there. A link is followed; a pipe is not waited for.
 *
 * Called for the state files, where "not there" and "cannot be read" mean the same.
 */
export function readText(file: string): string | undefined {
  const found = readOpened(file, 0)
  return found.kind === 'read' ? found.bytes.toString('utf8') : undefined
}

function readOpened(file: string, flags: number): PlainRead {
  let opened: number
  try {
    opened = openSync(file, constants.O_RDONLY | constants.O_NONBLOCK | flags)
  } catch (error) {
    const code = errorCode(error)
    if (code === 'ENOENT' || code === 'ENOTDIR') return { kind: 'absent' }
    return { kind: code === 'ELOOP' ? 'notPlain' : 'unreadable' }
  }
  try {
    if (!fstatSync(opened).isFile()) return { kind: 'notPlain' }
    return { kind: 'read', bytes: readFileSync(opened) }
  } catch {
    return { kind: 'unreadable' }
  } finally {
    closeSync(opened)
  }
}

/** The first line of a file without its line end, or '' when there is none: what `read -r` gives a shell. */
export function firstLine(file: string): string {
  return (readText(file) ?? '').split('\n', 1)[0]!.replace(/\r$/, '')
}

/** The text of a file without any line break, or '' when there is none. Called for the one-word state files. */
export function readWord(file: string): string {
  return (readText(file) ?? '').replace(/[\r\n]/g, '')
}

/** The text of a file without the line breaks at its end, or '': what `$(cat file)` gives a shell. */
export function readBody(file: string): string {
  return (readText(file) ?? '').replace(/\n+$/, '')
}

/** The JSON value of a file, or undefined when the file or its JSON cannot be read. The caller checks its shape. */
export function readJson(file: string): unknown {
  const text = readText(file)
  if (text === undefined) return undefined
  try {
    return JSON.parse(text)
  } catch {
    return undefined
  }
}

/**
 * What LOOK finds at a path, or undefined when nothing can be looked at there: no such entry, a folder that cannot be
 * searched, a link that leads back to itself. The tests of a shell answer false to each of them.
 */
function statOf(look: () => Stats | undefined): Stats | undefined {
  try {
    return look()
  } catch {
    return undefined
  }
}

/** The entry at a path itself, a link too. */
const entryAt = (file: string): Stats | undefined => statOf(() => lstatSync(file, { throwIfNoEntry: false }))
/** What a path leads to, through links. */
const targetOf = (file: string): Stats | undefined => statOf(() => statSync(file, { throwIfNoEntry: false }))

/** Whether something is at the path, a link that points nowhere included. */
export function isThere(file: string): boolean {
  return entryAt(file) !== undefined
}

/** `[ -f file ]`: a plain file, or a link to one. */
export function isFile(file: string): boolean {
  return targetOf(file)?.isFile() ?? false
}

/** `[ -d folder ]`: a folder, or a link to one. */
export function isFolder(folder: string): boolean {
  return targetOf(folder)?.isDirectory() ?? false
}

/** `[ -L file ]`. */
export function isLink(file: string): boolean {
  return entryAt(file)?.isSymbolicLink() ?? false
}

/** `[ one -ef other ]`: whether two paths lead to one file or folder, as `Demo` and `demo` do on this disk. */
export function isSamePlace(one: string, other: string): boolean {
  const [a, b] = [targetOf(one), targetOf(other)]
  return a !== undefined && b !== undefined && a.dev === b.dev && a.ino === b.ino
}

/** `cmp -s`: whether two files hold the same bytes; false when one cannot be read. The sizes are compared first. */
export function sameBytes(one: string, other: string): boolean {
  const [a, b] = [targetOf(one), targetOf(other)]
  if (!a?.isFile() || !b?.isFile() || a.size !== b.size) return false
  try {
    return readFileSync(one).equals(readFileSync(other))
  } catch {
    return false
  }
}

/** `[ -f file ] && [ -x file ]`: a program that can be started. */
export function isProgram(file: string): boolean {
  return isFile(file) && allows(file, constants.X_OK)
}

/** `[ -r file ]`. */
export function isReadable(file: string): boolean {
  return allows(file, constants.R_OK)
}

/** `[ -w file ]`. */
export function isWritable(file: string): boolean {
  return allows(file, constants.W_OK)
}

function allows(file: string, mode: number): boolean {
  try {
    accessSync(file, mode)
    return true
  } catch {
    return false
  }
}

/**
 * Whether the path can be a file of `dw`'s own: nothing there yet, or a plain file that is no link.
 *
 * Why: a link under one of `dw`'s names would have `dw` write elsewhere, and opening a pipe waits for its other end.
 * Called before `dw` opens or replaces such a file.
 */
export function plainOrAbsent(file: string): boolean {
  return entryAt(file)?.isFile() ?? true
}

/** The size of a file in bytes, 0 when there is none. */
export function fileSize(file: string): number {
  const stat = targetOf(file)
  return stat?.isFile() ? stat.size : 0
}

/** When a plain file that is no link was last written, in ms since 1970; undefined for anything else. */
export function writtenAt(file: string): number | undefined {
  const stat = entryAt(file)
  return stat?.isFile() ? stat.mtimeMs : undefined
}

/** `touch file`: its time becomes now, and it is made when it is not there. */
export function touch(file: string): void {
  if (!touchExisting(file))
    closeSync(openSync(file, constants.O_WRONLY | constants.O_CREAT | constants.O_NONBLOCK, 0o666))
}

/** `touch -c file`: its time becomes now. Never makes the file, so a request the HUD withdrew does not come back. */
export function touchExisting(file: string): boolean {
  const now = new Date()
  try {
    utimesSync(file, now, now)
    return true
  } catch {
    return false
  }
}

/** Removes files, whether or not they are there. Throws when one that is there cannot be removed. */
export function remove(...files: string[]): void {
  for (const file of files) rmSync(file, { force: true })
}

/** A name beside FILE that nobody else uses, for a part that is renamed into place. */
export function partOf(file: string): string {
  return path.join(
    path.dirname(file),
    `.${path.basename(file)}.${process.pid}.${randomBytes(3).toString('hex')}`,
  )
}

/**
 * Writes a whole file under another name and renames it into place, so no reader sees half of it.
 *
 * Throws, with nothing left behind, when it cannot. Called for every file the HUD or the Bridge reads.
 *
 * @param mode - The permission bits of the new file, before the umask.
 */
export function replaceFile(file: string, text: string | Uint8Array, mode = 0o666): void {
  const part = partOf(file)
  try {
    writeFileSync(part, text, { flag: 'wx', mode })
    renameSync(part, file)
  } catch (error) {
    rmSync(part, { force: true })
    throw error
  }
}

/**
 * Runs WORK, which writes FILE, and says it when that fails: a line that is lost without a word looks like one that was
 * written. Called for the journal, the narration's log and the key display, whose loss does not end the command.
 *
 * @param say - Standard error of the call.
 */
export function writes(file: string, say: (text: string) => void, work: () => unknown): boolean {
  if (works(work)) return true
  say(`dw: ${file} could not be written\n`)
  return false
}

/** Runs WORK and says whether it threw no error: for a step whose failure the caller answers with words of its own. */
export function works(work: () => unknown): boolean {
  try {
    work()
    return true
  } catch {
    return false
  }
}
