import { closeSync, constants, fstatSync, lstatSync, openSync } from 'node:fs'
import path from 'node:path'

import type { Dw } from '../dw.ts'
import { errorCode, plainOrAbsent } from './files.ts'

/** `open(2)` takes the file's advisory lock with this flag on macOS, the lock `flock(2)` takes. Node has no name for it. */
const O_EXLOCK = 0x20

/** How often a lock that another `dw` holds is asked for again. */
const LOOK_MS = 15

/** A lock that is held until `release`, or until this process ends, however it ends. */
export interface Lock {
  release: () => void
}

/** How `holdLock` waits and what it says. */
export interface LockOptions {
  /** Seconds to wait for another `dw`; 0 does not wait. `DW_LOCK_WAIT` stands over it unless `fixed`. Default 10. */
  wait?: number
  /** The wait holds whatever `DW_LOCK_WAIT` says. */
  fixed?: boolean
  /** Say nothing when the lock is not had. */
  quiet?: boolean
}

/**
 * Holds the lock file while the caller changes what it guards; undefined, with the reason said, when it is not had.
 *
 * Why: two `dw` calls at the same time would take the same page number, delete each other's page or race on one file.
 * It is the lock that the bash `dw` takes with `flock`, so both kinds of `dw` and `perl` wait for each other. No child
 * inherits it: a program that `dw` starts never keeps it. Called by every command that changes a file others read.
 */
export async function holdLock(dw: Dw, file: string, options: LockOptions = {}): Promise<Lock | undefined> {
  const say = (reason: string): undefined => {
    if (!options.quiet) dw.err(`dw: ${reason}\n`)
    return undefined
  }
  const notPlain = `${file} is not a plain file (dw makes it): remove it, then run the command again`
  if (!plainOrAbsent(file)) return say(notPlain)
  const end = dw.now() + seconds(dw, options) * 1000
  while (true) {
    let held: number | undefined
    try {
      held = openSync(
        file,
        constants.O_RDWR | constants.O_CREAT | constants.O_NONBLOCK | constants.O_NOFOLLOW | O_EXLOCK,
        0o666,
      )
    } catch (error) {
      const code = errorCode(error)
      if (code !== 'EAGAIN') {
        return say(
          plainOrAbsent(file)
            ? `${file} cannot be opened (check the folder's permissions): nothing changed`
            : notPlain,
        )
      }
    }
    if (held !== undefined) {
      // What is open is judged itself: the plain file that the path names now
      if (!isNamed(held, file)) {
        closeSync(held)
        return say(notPlain)
      }
      const opened = held
      let released = false
      return {
        release: () => {
          if (!released) closeSync(opened)
          released = true
        },
      }
    }
    if (dw.now() >= end) {
      return say(
        `${path.dirname(file)} is being changed by another dw: nothing changed; run the command again`,
      )
    }
    await dw.sleep(LOOK_MS)
  }
}

/** Runs WORK under the lock, and lets the lock go however WORK ends. Undefined when the lock is not had. */
export async function underLock<Result>(
  dw: Dw,
  file: string,
  options: LockOptions,
  work: () => Promise<Result> | Result,
): Promise<Result | undefined> {
  const lock = await holdLock(dw, file, options)
  if (!lock) return undefined
  try {
    return await work()
  } finally {
    lock.release()
  }
}

/** Whole seconds, or 10 for anything else, as the bash `dw` reads `DW_LOCK_WAIT`. */
function seconds(dw: Dw, options: LockOptions): number {
  const asked = options.fixed ? undefined : dw.env['DW_LOCK_WAIT']
  if (asked) return /^[0-9]+$/.test(asked) ? Number(asked) : 10
  return options.wait ?? 10
}

function isNamed(opened: number, file: string): boolean {
  const open = fstatSync(opened)
  const named = lstatSync(file, { throwIfNoEntry: false })
  return open.isFile() && named?.isFile() === true && open.dev === named.dev && open.ino === named.ino
}
