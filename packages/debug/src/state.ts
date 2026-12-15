/**
 * What `dw debug` keeps between two commands, under `$DW_HOME/debug` (folder 0700, files 0600):
 * `browser.json` (the Debug browser: the last one recorded), `sessions.json` (the Debug sessions, their
 * own breakpoints, the Chrome each one's IDE opened and the Pause each is at), `counter.json` (how many Pauses so far) and `layout.json` (the frames of
 * `dw debug layout`).
 *
 * Every file is read whole, checked, and replaced by a rename, so a command that stops halfway
 * leaves the file as it was. A read, change and write runs while the command holds the folder
 * `state.lock` ({@link DebugState.locked}), so two commands at once never write over each other.
 */
import { randomUUID } from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'

import { IDE_BACKENDS, isIdeName, type BackendName, type IdeName } from './configs'
import { DebugError } from './backend'
import {
  STATE_DIR_MODE,
  STATE_FILE_MODE,
  STATE_FORMAT,
  STATE_LOCK_POLL_MS,
  STATE_LOCK_WAIT_MS,
} from './constants'
import type { DebugLayout, Frame4 } from './layout'
import { isProcessAlive } from './utils/isProcessAlive'
import { isSameProcessAlive } from './utils/isSameProcessAlive'
import { processStartedAt } from './utils/processStartedAt'
import { isRecord } from './utils/isRecord'
import { readNumber } from './utils/readNumber'
import { readRecords } from './utils/readRecords'
import { readString } from './utils/readString'
import { readTextOrNull } from './utils/readTextOrNull'

/**
 * The Debug browser: the Chrome the page being debugged is in. An IDE opened it for its own debug
 * session, and it closes with that session. dw closes it only when the IDE left it open after the
 * session stopped (`closeLeftoverIdeBrowser`: the next start would stop at the IDE's dialog).
 */
export type BrowserRecord = {
  pid: number
  port: number
  profile: string
  url: string
}
/** The Pause a session is at: its number across all sessions, since when (Unix seconds), and where. */
export type PauseRecord = { n: number; since: number; file: string; line: number }
/** A breakpoint dw set itself: the only kind `--clear` and `dw debug end` remove. */
export type OwnBreakpoint = { id: string; file: string; line: number }
/** The record of a Debug session whose debugger session is known: what `break`, `wait`, `show` and `resume` work on. */
export type SessionRecord = {
  ide: IdeName
  backend: BackendName
  project: string
  endpoint: string
  sessionId: string
  config: string
  /**
   * The page run configuration file dw has the IDE write for this session, named from the attach's
   * first write on (a killed attach's file is found too); removed at its end while it is as dw wrote it.
   */
  wroteConfig: string | null
  /** The digest of the text of `wroteConfig` as `attach` wrote it; `null` while it is not known. */
  wroteConfigDigest: string | null
  /** For a session whose IDE opens a Chrome of its own: the last folder of that Chrome's profile, from the attach's first write on. */
  ideBrowserProfile: string | null
  /**
   * The Chrome this session's IDE opened, once `scripts/dw` found it (`profile` is the folder's full
   * path): `dw debug cookie` sends a cookie for this session's page there, whichever Chrome
   * `browser.json` names.
   */
  ideBrowser: Pick<BrowserRecord, 'pid' | 'port' | 'profile'> | null
  /** For a session on a page (`--config @chrome`): the page's address. */
  pageUrl: string | null
  /** The longest this session may stay paused, in seconds. */
  holdLimit: number | null
  breakpoints: OwnBreakpoint[]
  pause: PauseRecord | null
}
/**
 * A session's record as `sessions.json` holds it. `sessionId: null`: no debugger session is known for
 * it. Its attach waits at the IDE or was killed there, or `dw debug end` stopped the debugger and left
 * something to clean up; `dw debug end <name>` removes what the record names, and no other command
 * works on it. `attachPid`: the `dw debug attach` that claimed the name, from its claim until its
 * session is recorded; while that process runs, the record is its own, and `dw debug end` leaves it.
 */
export type StoredSession = Omit<SessionRecord, 'sessionId'> & {
  sessionId: string | null
  attachPid?: number
  /** When that attach started ({@link processStartedAt}): tells it from another program that has its pid later. */
  attachStartedAt?: number
}
export type Sessions = Record<string, SessionRecord>
export type StoredSessions = Record<string, StoredSession>

const STATE_FILES = ['browser.json', 'sessions.json', 'counter.json', 'layout.json'] as const
type StateFile = (typeof STATE_FILES)[number]

/**
 * The lock folder: held by one command at a time, around a read, change and write of the state files.
 * It is held while it has its holder's entry in it, a file named `<pid>.<start>.<nonce>`; empty, it is
 * free, and the next command's folder replaces it.
 */
const LOCK = 'state.lock'
/** The file that says which format the folder's files have ({@link STATE_FORMAT}). */
const FORMAT_FILE = 'format'
/** The name of a holder's entry: its pid, its start in seconds since 1970 (`0`: not known) and a nonce. */
const LOCK_HOLDER_ENTRY = /^(\d+)\.(\d+)\.[0-9a-f]+$/

/** The file in a lock folder of an earlier dw (before format 2) that holds its owner's pid. */
const LEGACY_LOCK_OWNER_FILE = 'pid'

/** The command a lock folder names as its holder, with the name of the entry that says so. */
type LockHolder = { entry: string; pid: number; startedAt: number | null }

/**
 * The state folder of `dw debug`.
 *
 * Made once per command by `cli.ts` with `$DW_HOME/debug`.
 *
 * @example
 * ```ts
 * const state = new DebugState('/Users/me/.local/state/desktop-walkthrough/debug')
 * const number = state.nextPauseNumber() // 1 for the first Pause
 * ```
 */
export class DebugState {
  /** How many {@link DebugState.locked} steps of this process run now: a step inside a step does not take the lock again. */
  private lockDepth = 0
  /** The name of this command's entry in `state.lock` while it holds the lock. */
  private heldEntry: string | null = null
  /** Whether this command looked at the folder's `format` file already: once per command is enough. */
  private isFormatRead = false
  /** Whether this command wrote its format into the folder already. */
  private isFormatWritten = false

  constructor(readonly dir: string) {}

  /**
   * Runs one read, change and write of the state files while this command holds `state.lock`, so
   * two `dw debug` commands at once never write over each other's change.
   *
   * Every other command waits while it is held: hold it around file reads and writes only, never
   * across a call to an IDE. `updateSession`, `nextPauseNumber`, `attach`'s claim of its name and
   * `end`'s removal of the last state files run under it.
   *
   * @param step - The reads, the change and the writes. It may call `locked` again.
   * @returns What `step` returns.
   * @throws {@link DebugError} `DEBUG_STATE` when another command holds the lock for longer than
   *   {@link STATE_LOCK_WAIT_MS}, naming the lock folder and that command's pid.
   * @example
   * ```ts
   * state.locked(() => {
   *   if (state.sessions()['fe'] === undefined) state.updateSession('fe', () => record)
   * })
   * ```
   */
  locked<T>(step: () => T): T {
    const isOutermost = this.lockDepth === 0
    if (isOutermost) this.takeLock()
    this.lockDepth += 1
    try {
      return step()
    } finally {
      this.lockDepth -= 1
      if (isOutermost) this.releaseLock()
    }
  }

  browser(): BrowserRecord | null {
    const stored = this.read('browser.json')
    if (!isRecord(stored)) return null
    const pid = readNumber(stored, 'pid')
    const port = readNumber(stored, 'port')
    const profile = readString(stored, 'profile')
    const url = readString(stored, 'url')
    if (pid === undefined || port === undefined || profile === undefined || url === undefined) return null
    return { pid, port, profile, url }
  }

  saveBrowser(browser: BrowserRecord): void {
    this.write('browser.json', browser)
  }

  forgetBrowser(): void {
    fs.rmSync(path.join(this.dir, 'browser.json'), { force: true })
  }

  /**
   * The Debug sessions: the records whose debugger session is known. A record without one is left out
   * ({@link DebugState.records} has it), so a `wait` on every session passes it over.
   */
  sessions(): Sessions {
    // No prototype: a session may be named `constructor` or `toString` like any other
    const sessions = Object.create(null) as Sessions
    for (const [name, stored] of Object.entries(this.records())) {
      const session = withDebuggerSession(stored)
      // A record without a debugger session is for `dw debug end` alone
      if (session !== null) sessions[name] = session
    }
    return sessions
  }

  /**
   * The record named `name`, for a command that works on its debugger session (`break`, `wait <name>`,
   * `show`, `resume`).
   *
   * @throws {@link DebugError} `DEBUG_STATE` when no session has that name, or when its record has no
   *   debugger session (the message says to run `dw debug end <name>`).
   * @example
   * ```ts
   * const session = state.attachedSession('fe') // session.sessionId is the debugger session's id
   * ```
   */
  attachedSession(name: string): SessionRecord {
    const session = withDebuggerSession(this.storedSession(name))
    if (session === null) {
      throw new DebugError(
        'DEBUG_STATE',
        `"${name}" has no debugger session (its attach did not finish, or dw debug end stopped it and left something to clean up): run dw debug end ${name}`,
      )
    }
    return session
  }

  /**
   * The record named `name`, with or without a debugger session: what `dw debug end <name>` cleans up.
   *
   * @throws {@link DebugError} `DEBUG_STATE` when no session has that name.
   * @example
   * ```ts
   * const stored = state.storedSession('fe') // stored.sessionId is null when no debugger session is known
   * ```
   */
  storedSession(name: string): StoredSession {
    const stored = this.records()[name]
    if (stored === undefined) {
      throw new DebugError(
        'DEBUG_STATE',
        `no session named "${name}": dw debug status lists them, dw debug attach starts one`,
      )
    }
    return stored
  }

  /**
   * Every record of `sessions.json`, also those without a debugger session: `attach` reads them for its
   * refusals, `status` and `end` for what they list and clean up.
   *
   * @throws {@link DebugError} `DEBUG_STATE` when the file, or a record in it, cannot be read.
   * @example
   * ```ts
   * Object.keys(state.records()) // ['fe', 'be']
   * ```
   */
  records(): StoredSessions {
    const stored = this.read('sessions.json')
    // No prototype: a session may be named `constructor` or `toString` like any other
    const sessions = Object.create(null) as StoredSessions
    // No file yet: no sessions
    if (stored === null) return sessions
    if (!isRecord(stored)) {
      // Read as empty, the file would be deleted at the next `dw debug end`, and with it every handle on its sessions
      throw new DebugError(
        'DEBUG_STATE',
        `${path.join(this.dir, 'sessions.json')} does not hold sessions by their names: look at the file, then move it away (the sessions it names are then ended in the IDE by hand)`,
      )
    }
    for (const [name, entry] of Object.entries(stored)) {
      const session = isRecord(entry) ? readStoredSession(entry) : null
      if (session === null) {
        // Passed over, it would be gone at the next write, and with it the only handle on its session
        throw new DebugError(
          'DEBUG_STATE',
          `the record of session "${name}" in ${path.join(this.dir, 'sessions.json')} cannot be read: look at the file, then move it away (its sessions are then ended in the IDE by hand)`,
        )
      }
      sessions[name] = session
    }
    return sessions
  }

  /**
   * Changes one session's record, or drops it. With no record left, `sessions.json` goes.
   *
   * @param name - The session's name.
   * @param change - Given the record as stored now (`undefined` for a new session; a record without a
   *   debugger session too), returns the one to store, or `null` to drop the session.
   * @example
   * state.updateSession('fe', (session) => (session === undefined ? null : { ...session, pause: null }))
   */
  updateSession(name: string, change: (session: StoredSession | undefined) => StoredSession | null): void {
    this.locked(() => {
      const sessions = this.records()
      const changed = change(sessions[name])
      if (changed === null) delete sessions[name]
      else sessions[name] = changed
      // No sessions, no file: a failed attach leaves nothing behind
      if (Object.keys(sessions).length === 0) fs.rmSync(path.join(this.dir, 'sessions.json'), { force: true })
      else this.write('sessions.json', sessions)
    })
  }

  /** Counts one more Pause and returns its number (1 for the first). */
  nextPauseNumber(): number {
    return this.locked(() => {
      const stored = this.read('counter.json')
      const pauses = (isRecord(stored) ? (readNumber(stored, 'pauses') ?? 0) : 0) + 1
      this.write('counter.json', { pauses })
      return pauses
    })
  }

  /**
   * Records the Pause a session is at and returns it: a Pause at the place the record already names
   * keeps its number and its start, one at another place gets the next number.
   *
   * Why it exists: a `wait` and a `show` can see one Pause for the first time at the same moment. The
   * look at the record, the count and the write are one locked step here, so the Pause gets one number.
   * `recordPause` in `cli.ts` calls it once the IDE said where the session is paused.
   *
   * @param name - The session.
   * @param place - The paused file and line.
   * @param now - Unix seconds, the start of a Pause that is new.
   * @returns The Pause as recorded; a session whose record is gone by now gets a number and no record.
   * @example
   * state.notePause('fe', { file: '/web/a.ts', line: 3 }, 1797340000) // { n: 1, since: 1797340000, file: '/web/a.ts', line: 3 }
   * state.notePause('fe', { file: '/web/a.ts', line: 3 }, 1797340060) // the same Pause: n 1, since 1797340000
   */
  notePause(name: string, place: Pick<PauseRecord, 'file' | 'line'>, now: number): PauseRecord {
    return this.locked(() => {
      const known = this.records()[name]?.pause ?? null
      // The same Pause seen again (by this command or by another one meanwhile) keeps its number and its start;
      // a Pause at another place is a new one (the user resumed in the IDE, and the program went on)
      const earlier = known !== null && known.file === place.file && known.line === place.line ? known : null
      const pause: PauseRecord = {
        n: earlier?.n ?? this.nextPauseNumber(),
        since: earlier?.since ?? now,
        file: place.file,
        line: place.line,
      }
      this.updateSession(name, (stored) => (stored === undefined ? null : { ...stored, pause }))
      return pause
    })
  }

  layout(): DebugLayout | null {
    const stored = this.read('layout.json')
    if (!isRecord(stored)) return null
    const note = stored['note']
    const browser = frame4(stored['browser'])
    const ide = frame4(stored['ide'])
    const anchor = isRecord(note) ? frame4(note['anchor']) : null
    const width = isRecord(note) ? readNumber(note, 'width') : undefined
    if (browser === null || ide === null || anchor === null || width === undefined) return null
    return { browser, ide, note: { anchor, width } }
  }

  saveLayout(layout: DebugLayout): void {
    this.write('layout.json', layout)
  }

  /** Removes the four state files and the note of their format. The Chrome profile stays: it holds the app's login. */
  clear(): void {
    for (const file of STATE_FILES) fs.rmSync(path.join(this.dir, file), { force: true })
    // No state file is left to have a format: the next write says it again
    fs.rmSync(path.join(this.dir, FORMAT_FILE), { force: true })
    this.isFormatWritten = false
  }

  private read(file: StateFile): unknown {
    this.refuseNewerFormat()
    const target = path.join(this.dir, file)
    let text: string
    try {
      text = fs.readFileSync(target, 'utf8')
    } catch (error) {
      // No file yet: nothing is stored
      if (isRecord(error) && error['code'] === 'ENOENT') return null
      throw new DebugError(
        'DEBUG_STATE',
        `${target} cannot be read (${isRecord(error) ? String(error['code']) : 'unknown'}): dw debug keeps its sessions there`,
      )
    }
    try {
      return JSON.parse(text)
    } catch {
      // Read as empty, it would be written over: the sessions it names could never be ended
      throw new DebugError(
        'DEBUG_STATE',
        `${target} is no JSON: look at it, then move it away (the sessions it names are then ended in the IDE by hand)`,
      )
    }
  }

  private write(file: StateFile, content: unknown): void {
    this.refuseNewerFormat()
    fs.mkdirSync(this.dir, { recursive: true, mode: STATE_DIR_MODE })
    if (!this.isFormatWritten) {
      fs.writeFileSync(path.join(this.dir, FORMAT_FILE), `${STATE_FORMAT}\n`, { mode: STATE_FILE_MODE })
      this.isFormatWritten = true
    }
    const target = path.join(this.dir, file)
    const staged = `${target}.part.${process.pid}`
    fs.writeFileSync(staged, `${JSON.stringify(content, null, 2)}\n`, { mode: STATE_FILE_MODE })
    fs.renameSync(staged, target)
  }

  /**
   * Refuses a state folder a newer copy of dw wrote: its records may hold what this copy would misread
   * or write back without. The Claude Code and the Antigravity copies share the folder.
   *
   * @throws {@link DebugError} `DEBUG_STATE` naming the folder's format and this copy's.
   */
  private refuseNewerFormat(): void {
    if (this.isFormatRead) return
    this.isFormatRead = true
    let written: number
    try {
      written = Number(fs.readFileSync(path.join(this.dir, FORMAT_FILE), 'utf8').trim())
    } catch {
      // No format file: the folder is new, or an earlier dw's (which this copy reads)
      return
    }
    if (Number.isSafeInteger(written) && written > STATE_FORMAT) {
      throw new DebugError(
        'DEBUG_STATE',
        `${this.dir} was written by a newer desktop-walkthrough (format ${written}, this copy reads up to ${STATE_FORMAT}): update this copy (dw doctor names the copies that differ)`,
      )
    }
  }

  /**
   * Waits for `state.lock` and takes it. A lock whose holder is gone (killed while it held the lock, or
   * its pid is another program's by now) is taken over: the holder's entry is removed by its own name,
   * so two commands that found the same dead holder never remove the lock a third took meanwhile.
   */
  private takeLock(): void {
    fs.mkdirSync(this.dir, { recursive: true, mode: STATE_DIR_MODE })
    const lock = path.join(this.dir, LOCK)
    const deadline = Date.now() + STATE_LOCK_WAIT_MS
    // Holders whose start was compared once: a later look asks only whether the pid still runs
    const sameProcess = new Set<string>()
    for (;;) {
      const entry = placeLockFolder(lock)
      if (entry !== null) {
        this.heldEntry = entry
        return
      }
      const holder = lockHolder(lock)
      if (holder !== null) {
        const isGone = sameProcess.has(holder.entry)
          ? !isProcessAlive(holder.pid)
          : !isSameProcessAlive(holder.pid, holder.startedAt)
        if (isGone) {
          removeLockEntry(lock, holder.entry)
          continue
        }
        sameProcess.add(holder.entry)
      }
      if (Date.now() >= deadline) throw this.lockTimeout(lock)
      sleepFor(STATE_LOCK_POLL_MS)
    }
  }

  /** Lets the lock go: this command's entry is removed by its name, then the folder when nobody replaced it yet. */
  private releaseLock(): void {
    const lock = path.join(this.dir, LOCK)
    if (this.heldEntry !== null) removeLockEntry(lock, this.heldEntry)
    this.heldEntry = null
    try {
      fs.rmdirSync(lock)
    } catch {
      // The next command's folder is in its place already (not empty), or it is gone: both are fine
    }
  }

  /** The failure of a command that waited for the lock in vain, naming the folder and its holder. */
  private lockTimeout(lock: string): DebugError {
    const holder = lockHolder(lock)
    return new DebugError(
      'DEBUG_STATE',
      `${lock} is held by pid ${holder?.pid ?? '(none named)'} and was not let go within ${STATE_LOCK_WAIT_MS / 1000} s: run this command again once that dw debug command is done (if no dw debug command runs, remove ${lock})`,
    )
  }
}

/** This process's start, read once: the part of its lock entry that tells it from a later process with its pid. */
let ownStart: number | null | undefined

/**
 * Makes the lock folder `target` holding this process's entry, unless a command holds it. The folder
 * is made whole under another name and renamed into place: a rename replaces an empty folder (a lock
 * that was let go, or whose dead holder's entry was removed) and never one with an entry in it.
 *
 * @returns The name of this process's entry, or `null` when another command holds the lock.
 */
function placeLockFolder(target: string): string | null {
  if (ownStart === undefined) ownStart = processStartedAt(process.pid)
  const entry = `${process.pid}.${ownStart ?? 0}.${randomUUID().replaceAll('-', '')}`
  const staged = fs.mkdtempSync(`${target}.new-`)
  fs.writeFileSync(path.join(staged, entry), '', { mode: STATE_FILE_MODE })
  try {
    fs.renameSync(staged, target)
    return entry
  } catch (error) {
    fs.rmSync(staged, { recursive: true, force: true })
    // A folder with something in it is never replaced by a rename
    if (isRecord(error) && (error['code'] === 'ENOTEMPTY' || error['code'] === 'EEXIST')) return null
    throw error
  }
}

/** The holder a lock folder names; `null` when the folder is gone, empty, or names none that can be read. */
function lockHolder(folder: string): LockHolder | null {
  let entries: string[]
  try {
    entries = fs.readdirSync(folder)
  } catch {
    return null
  }
  for (const entry of entries) {
    // A lock an earlier dw left: its one file `pid` holds the holder's pid (it knew no start)
    if (entry === LEGACY_LOCK_OWNER_FILE) {
      const legacyPid = Number(readTextOrNull(path.join(folder, entry))?.trim())
      if (Number.isSafeInteger(legacyPid) && legacyPid > 0) return { entry, pid: legacyPid, startedAt: null }
      continue
    }
    const named = LOCK_HOLDER_ENTRY.exec(entry)
    if (named === null) continue
    const pid = Number(named[1])
    const startedAt = Number(named[2])
    if (!Number.isSafeInteger(pid) || pid <= 0) continue
    return { entry, pid, startedAt: Number.isSafeInteger(startedAt) && startedAt > 0 ? startedAt : null }
  }
  return null
}

/** Removes one holder's entry from a lock folder by its name; one that is gone already is no error. */
function removeLockEntry(folder: string, entry: string): void {
  fs.rmSync(path.join(folder, entry), { force: true })
}

/** Blocks this process for `milliseconds`: the state's methods are synchronous, and so is their wait for the lock. */
function sleepFor(milliseconds: number): void {
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, milliseconds)
}

/**
 * A record as the Debug session's whose debugger session it names; `null` for a record without one.
 * `DebugState` reads the sessions through it, and so do `status` and `end` for a record they hold.
 *
 * @example
 * ```ts
 * withDebuggerSession({ ...stored, sessionId: null }) // => null
 * ```
 */
export function withDebuggerSession(stored: StoredSession): SessionRecord | null {
  const { sessionId } = stored
  return sessionId === null ? null : { ...stored, sessionId }
}

/** A session as `sessions.json` holds it, or `null` for an entry that is not one. */
function readStoredSession(entry: Record<string, unknown>): StoredSession | null {
  const ide = readString(entry, 'ide')
  const project = readString(entry, 'project')
  const endpoint = readString(entry, 'endpoint')
  // `null`: no debugger session is known for the record; a record without the field is no record of dw's
  const sessionId = entry['sessionId'] === null ? null : readString(entry, 'sessionId')
  const config = readString(entry, 'config')
  if (ide === undefined || !isIdeName(ide)) return null
  if (project === undefined || endpoint === undefined || sessionId === undefined || config === undefined)
    return null
  const pause = entry['pause']
  const attachPid = readNumber(entry, 'attachPid')
  const attachStartedAt = readNumber(entry, 'attachStartedAt')
  return {
    ide,
    backend: IDE_BACKENDS[ide],
    project,
    endpoint,
    sessionId,
    // Kept only while no debugger session is recorded: the attach that claimed the name
    ...(attachPid === undefined || sessionId !== null ? {} : { attachPid }),
    ...(attachPid === undefined || sessionId !== null || attachStartedAt === undefined
      ? {}
      : { attachStartedAt }),
    config,
    wroteConfig: readString(entry, 'wroteConfig') ?? null,
    wroteConfigDigest: readString(entry, 'wroteConfigDigest') ?? null,
    ideBrowserProfile: readString(entry, 'ideBrowserProfile') ?? null,
    ideBrowser: isRecord(entry['ideBrowser']) ? chromeOf(entry['ideBrowser']) : null,
    pageUrl: readString(entry, 'pageUrl') ?? null,
    holdLimit: readNumber(entry, 'holdLimit') ?? null,
    breakpoints: readRecords(entry, 'breakpoints').flatMap((breakpoint) => {
      const id = readString(breakpoint, 'id')
      const file = readString(breakpoint, 'file')
      const line = readNumber(breakpoint, 'line')
      return id === undefined || file === undefined || line === undefined ? [] : [{ id, file, line }]
    }),
    pause: isRecord(pause) ? pauseRecord(pause) : null,
  }
}

/**
 * A Chrome as a session's record names it (its process, its debugging port, its profile), or `null`
 * for an entry that is not one; `readStoredSession` reads `ideBrowser` through it.
 *
 * @example
 * chromeOf({ pid: 4301, port: 41234, profile: '/caches/p' }) // => { pid: 4301, port: 41234, profile: '/caches/p' }
 */
function chromeOf(entry: Record<string, unknown>): SessionRecord['ideBrowser'] {
  const pid = readNumber(entry, 'pid')
  const port = readNumber(entry, 'port')
  const profile = readString(entry, 'profile')
  return pid === undefined || port === undefined || profile === undefined ? null : { pid, port, profile }
}

function pauseRecord(entry: Record<string, unknown>): PauseRecord | null {
  const n = readNumber(entry, 'n')
  const since = readNumber(entry, 'since')
  const file = readString(entry, 'file')
  const line = readNumber(entry, 'line')
  return n === undefined || since === undefined || file === undefined || line === undefined
    ? null
    : { n, since, file, line }
}

function frame4(value: unknown): Frame4 | null {
  if (!Array.isArray(value) || value.length !== 4) return null
  const [x, y, width, height]: unknown[] = value
  return typeof x === 'number' &&
    typeof y === 'number' &&
    typeof width === 'number' &&
    typeof height === 'number'
    ? [x, y, width, height]
    : null
}
