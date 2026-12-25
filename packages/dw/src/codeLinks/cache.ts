import { mkdirSync, readdirSync, rmSync } from 'node:fs'
import { randomInt } from 'node:crypto'
import path from 'node:path'

import type { Dw } from '../dw.ts'
import { isFile, isLink, isThere, plainOrAbsent, readPlain, remove, replaceFile, works } from '../os/files.ts'
import { underLock } from '../os/lock.ts'
import { hasControlCharacter } from './links.ts'
import { lockOptions, type Checkout, type Reading } from './reading.ts'

/**
 * explain/code/: the code that the links of the pages and Notes point at. A page can fetch nothing (its policy allows no
 * network), so `dw` reads the files and the HUD's Code preview shows them. The folder is its owner's alone.
 *
 * - `index.json`: `<owner>/<repo>@<ref>:<path>` to its status; an `ok` entry also names its file, lines, bytes and source
 * - `files/NNNN.txt`: what was read, byte for byte
 * - `clones.tsv`: the folder each `<owner>/<repo>` was found in, tried first the next time
 * - `worktrees.tsv`: the checkouts of a clone for a commit, best first: `<owner>/<repo>@<commit>`, the folder, and what it
 *   has checked out. The HUD looks there before the clone; a row counts while its folder still has that checked out
 * - `local.tsv`: the last file `--local` gave for a link's file
 * - `local/<origin>.tsv`: the `--local` pairs of one Note or page, which the HUD reads first for its links (issue 176)
 */
function codeFolder(dw: Dw): string {
  return path.join(dw.paths.explain, 'code')
}

const lockFile = (dw: Dw): string => path.join(dw.paths.explain, '.dw-code-lock')
const generationFile = (dw: Dw): string => path.join(dw.paths.explain, '.dw-code-gen')

/** Files and folders of the cache are their owner's alone, whatever the umask of the caller */
const PRIVATE_FILE = 0o600
const PRIVATE_FOLDER = 0o700

/** Why a file's code cannot be shown. The HUD has words of its own for each. */
export type Unshown = 'missing' | 'not-a-file' | 'too-large' | 'empty' | 'binary' | 'not-utf8' | 'unread'

/** What reading a file gave. */
export type FileRead =
  { status: 'ok'; bytes: Buffer; lines: number; source: 'clone' | 'gh' } | { status: Unshown; reason: string }

/** What the index says of a file. */
export interface KeptFile {
  /** `ok`, or why its code cannot be shown (`Unshown`) */
  status: string
  /** Its name in explain/code/files/, '' unless it is `ok` */
  file: string
  lines: number
  /** '' for `ok` */
  reason: string
}

/** The number of the cache: `clearCode` gives it another one, so that a read under way cannot undo the clear. */
export function codeGeneration(dw: Dw): string {
  const found = readPlain(generationFile(dw))
  const word = found.kind === 'read' ? found.bytes.toString('utf8').replace(/\n+$/, '') : ''
  return word === '' ? '0' : word
}

/**
 * Runs WORK under the code lock: nothing when another `dw` holds it (`locked`) or the cache was cleared since the reading
 * began (`cleared`).
 */
async function changeCache(
  reading: Pick<Reading, 'dw' | 'until'> & { generation?: string },
  work: (folder: string) => void,
): Promise<'changed' | 'cleared' | 'locked'> {
  const { dw, generation } = reading
  const options = lockOptions(reading)
  const outcome = await underLock(dw, lockFile(dw), options, () => {
    if (generation !== undefined && codeGeneration(dw) !== generation) return 'cleared'
    work(codeFolder(dw))
    return 'changed'
  })
  return outcome ?? 'locked'
}

/** Writes a table of the cache through CHANGE. Nothing is written through a link, and a failure leaves it as it was. */
function changeTable(file: string, folders: readonly string[], change: (rows: string[]) => string[]): void {
  if (folders.some(isLink) || !plainOrAbsent(file)) return
  works(() => {
    mkdirSync(path.dirname(file), { recursive: true, mode: PRIVATE_FOLDER })
    replaceFile(
      file,
      change(rowsOf(file))
        .map((row) => `${row}\n`)
        .join(''),
      PRIVATE_FILE,
    )
  })
}

/** The rows of a table, none for one that is not there or is no plain file. */
function rowsOf(file: string): string[] {
  const found = readPlain(file)
  return found.kind === 'read'
    ? found.bytes
        .toString('utf8')
        .split('\n')
        .filter((row) => row !== '')
    : []
}

const keyOf = (row: string): string => row.split('\t', 1)[0]!

/** Remembers the folder of a clone, or the file of a `--local` pair: one row for each key. */
export async function rememberPlace(
  reading: Reading,
  table: 'clones.tsv' | 'local.tsv',
  key: string,
  place: string,
): Promise<void> {
  // One row a line: a tab or a line break would split it
  if (hasControlCharacter(place)) return
  await changeCache(reading, (folder) =>
    changeTable(path.join(folder, table), [folder], (rows) => [
      ...rows.filter((row) => keyOf(row) !== key),
      `${key}\t${place}`,
    ]),
  )
}

/** The folder that clones.tsv remembers for `<owner>/<repo>`. */
export function rememberedClone(dw: Dw, repository: string): string | undefined {
  const row = rowsOf(path.join(codeFolder(dw), 'clones.tsv')).find((one) => keyOf(one) === repository)
  return row?.split('\t')[1] || undefined
}

/** The keys that a table of the cache has a row for. */
export function rememberedKeys(dw: Dw, table: 'clones.tsv' | 'worktrees.tsv'): Set<string> {
  return new Set(rowsOf(path.join(codeFolder(dw), table)).map(keyOf))
}

/**
 * Puts the rows of a repository's checkouts into worktrees.tsv. The rows of other repositories stay.
 *
 * A row of another commit of this one stays while its folder still has the same thing checked out: the branch that had the
 * commit has it still, or a newer version of that work. Called after a listing (`rememberCheckouts` in checkouts.ts).
 *
 * @param rows - `<owner>/<repo>@<commit>`, the folder and what it has checked out, between tabs.
 */
export async function rememberRows(
  reading: Reading,
  repository: string,
  rows: readonly string[],
  checkouts: readonly Checkout[],
): Promise<void> {
  const table = 'worktrees.tsv'
  // Without a row to write or to drop, no table is made
  if (rows.length === 0 && !isThere(path.join(codeFolder(reading.dw), table))) return
  const fresh = new Set(rows.map(keyOf))
  const now = new Set(checkouts.map(({ folder, head }) => `${folder}\t${head}`))
  const stays = (row: string): boolean => {
    const key = keyOf(row)
    if (!key.startsWith(`${repository}@`)) return true
    return !fresh.has(key) && now.has(row.slice(key.length + 1))
  }
  await changeCache(reading, (folder) =>
    changeTable(path.join(folder, table), [folder], (old) => [...old.filter(stays), ...rows]),
  )
}

/**
 * Keeps the `--local` pairs that a Note (`note-<id>`) or a page (`page-<n>`) gave, in place of the ones it gave before.
 *
 * With no pair its table goes: a page that gave none has none of the page that had its number before. The HUD looks a
 * link's file up there first, then in local.tsv (issue 176).
 *
 * @param generation - Undefined for a change that no clear can come before: the table goes either way.
 */
export async function rememberPairs(
  dw: Dw,
  origin: string,
  pairs: ReadonlyMap<string, string>,
  generation?: string,
): Promise<void> {
  if (!/^(?:note-[0-9A-Za-z-]{1,64}|page-[0-9]{1,9})$/.test(origin)) return
  await changeCache({ dw, ...(generation === undefined ? {} : { generation }) }, (folder) => {
    const tables = path.join(folder, 'local')
    const file = path.join(tables, `${origin}.tsv`)
    if (pairs.size > 0) {
      changeTable(file, [folder, tables], () => [...pairs].map(([key, given]) => `${key}\t${given}`))
    } else if (![folder, tables].some(isLink) && plainOrAbsent(file)) works(() => remove(file))
  })
}

/** What index.json holds; undefined for a file that is no index. */
type Index = Record<string, unknown> & { files: Record<string, unknown> }

function readIndex(dw: Dw): Index | undefined {
  const found = readPlain(path.join(codeFolder(dw), 'index.json'))
  if (found.kind !== 'read') return undefined
  let index: unknown
  works(() => (index = JSON.parse(found.bytes.toString('utf8'))))
  if (!isObject(index) || !isObject(index['files'])) return undefined
  return { ...index, files: index['files'] }
}

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

/** The entries of the index, read once for a run. */
export function keptFiles(dw: Dw): ReadonlyMap<string, KeptFile> {
  const kept = new Map<string, KeptFile>()
  for (const [key, entry] of Object.entries(readIndex(dw)?.files ?? {})) {
    const file = keptFile(entry)
    if (file) kept.set(key, file)
  }
  return kept
}

/** An entry of the index with its fields checked; undefined for something that is no entry. */
function keptFile(entry: unknown): KeptFile | undefined {
  if (!isObject(entry) || typeof entry['status'] !== 'string') return undefined
  const { status, file, lines, reason } = entry
  return {
    status,
    file: typeof file === 'string' ? file : '',
    lines: typeof lines === 'number' ? lines : 0,
    reason: typeof reason === 'string' ? reason : '',
  }
}

/** Whether the file an entry names is there, as a plain file of explain/code/files/ and no link. */
export function isKept(dw: Dw, name: string): boolean {
  if (!/^[0-9]{4}\.txt$/.test(name)) return false
  const file = path.join(codeFolder(dw), 'files', name)
  return !isLink(file) && isFile(file)
}

const NOT_SAVED: KeptFile = { status: 'unread', file: '', lines: 0, reason: 'could not be saved' }

/**
 * Keeps what was read for a file and gives what the reading then knows of it.
 *
 * A read that failed never replaces an `ok` entry: another command may have put it there meanwhile. A file that is read
 * again takes a new name, and the one before goes. After a clear nothing is kept. Called by `readCode` for every file it
 * read.
 */
export async function keepFile(reading: Reading, key: string, read: FileRead): Promise<KeptFile> {
  // A reading does not wait for a lock it could not take again for every file
  if (reading.lockMissed) return NOT_SAVED
  let kept = NOT_SAVED
  const outcome = await changeCache(reading, (folder) => {
    kept = putFile(reading.dw, folder, key, read) ?? NOT_SAVED
  })
  if (outcome === 'locked') reading.lockMissed = true
  // The report of a cleared reading still says what it found
  if (outcome === 'cleared') return keptFile({ ...read, file: '' }) ?? NOT_SAVED
  return kept
}

/** Writes a file and its entry; undefined when they could not be written. Called under the code lock. */
function putFile(dw: Dw, folder: string, key: string, read: FileRead): KeptFile | undefined {
  const files = path.join(folder, 'files')
  const place = path.join(folder, 'index.json')
  if (isLink(folder) || isLink(files) || !plainOrAbsent(place)) return undefined
  if (!works(() => mkdirSync(files, { recursive: true, mode: PRIVATE_FOLDER }))) return undefined
  // A file that is no index is replaced by one
  const index = readIndex(dw) ?? { v: 1, files: {} }
  const before = keptFile(index.files[key])
  const earlier = before?.status === 'ok' && isKept(dw, before.file) ? before : undefined
  if (read.status === 'unread' && earlier) return earlier

  const { entry, name } = entryFor(files, read)
  const isWritten =
    (read.status !== 'ok' ||
      name === undefined ||
      works(() => replaceFile(path.join(files, name), read.bytes, PRIVATE_FILE))) &&
    works(() => {
      const next = { ...index, v: 1, files: { ...index.files, [key]: entry } }
      replaceFile(place, `${JSON.stringify(next, null, 2)}\n`, PRIVATE_FILE)
    })
  if (!isWritten) {
    // The file that no entry names goes
    if (name !== undefined) works(() => remove(path.join(files, name)))
    return undefined
  }
  if (earlier) {
    const others = Object.entries(index.files).filter(([other]) => other !== key)
    const isNamed = others.some(([, other]) => isObject(other) && other['file'] === earlier.file)
    if (!isNamed) works(() => remove(path.join(files, earlier.file)))
  }
  return keptFile(entry)
}

/** The entry of a file that was read, and the name its bytes take: one past the highest there is. */
function entryFor(files: string, read: FileRead): { entry: Record<string, unknown>; name?: string } {
  if (read.status !== 'ok') return { entry: { status: read.status, reason: read.reason } }
  const taken = readdirSync(files).filter(
    (one) => /^[0-9]{4}\.txt$/.test(one) && isFile(path.join(files, one)),
  )
  const number = Math.max(0, ...taken.map((one) => Number(one.slice(0, 4)))) + 1
  if (number > 9999) {
    const reason = 'the cache is full: dw explain --clear-code empties it'
    return { entry: { status: 'unread', reason } }
  }
  const name = `${String(number).padStart(4, '0')}.txt`
  return {
    name,
    entry: { status: 'ok', file: name, lines: read.lines, bytes: read.bytes.length, source: read.source },
  }
}

/**
 * Removes explain/code/ and gives the cache another generation: what a read under way finds is then dropped. Says so when
 * the folder stays.
 *
 * Called by dw explain --clear and --clear-code, and as a walkthrough starts and ends.
 */
export async function clearCode(dw: Dw): Promise<void> {
  works(() => mkdirSync(dw.paths.explain, { recursive: true }))
  await changeCache({ dw }, (folder) => {
    const file = generationFile(dw)
    const generation = `${Math.floor(dw.now() / 1000)}-${process.pid}-${randomInt(32768)}`
    if (plainOrAbsent(file)) works(() => replaceFile(file, `${generation}\n`, PRIVATE_FILE))
    works(() => rmSync(folder, { recursive: true, force: true }))
  })
  const folder = codeFolder(dw)
  if (isThere(folder)) {
    dw.err(
      `dw: note: ${folder} (the code read for the pages' links) could not be removed: remove it by hand\n`,
    )
  }
}
