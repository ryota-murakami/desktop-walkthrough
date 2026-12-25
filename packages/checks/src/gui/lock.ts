import { constants, ftruncateSync, openSync, writeSync } from 'node:fs'
import { setTimeout as sleep } from 'node:timers/promises'

import { clockTime } from '../../../dw/src/os/clock.ts'
import { errorCode, firstLine } from '../../../dw/src/os/files.ts'
import { isAlive } from '../../../dw/src/os/process.ts'
import { ROOT } from '../lib/root.ts'
import { Ended } from './ending.ts'
import { complain } from './print.ts'

// One GUI check at a time on a desktop session (issue 205).
//
// Why it exists: on 2026-12-21 two sessions ran GUI checks on one Cua VM's desktop at once, and a window of one run's
// HUD made W52 of the other fail (issue 201). The programs that put a HUD on the screen (scripts/hud-acting-check,
// scripts/hud-preview-check, scripts/hud-preview-pointer-check, scripts/hud-mirror-pointer-check,
// scripts/hud-typing-bench and scripts/dw-bench) call `takeGuiLock` once their arguments and their quick guards are read,
// before they build or start anything. A guard that looks for any StatusHUD process comes after it: the HUD of a run that
// holds the lock (dw-bench's) is one.
//
// The lock is the kernel's on one file a user, DW_GUI_LOCK_FILE: a desktop session is one user's. It is the lock that the
// shell version took with `flock`, so a check of an older checkout and this one wait for each other. It lasts until the
// last holder ends, however they end: a run that is gone leaves no lock, and a process that a run gave the lock to
// (`heldBy`) and left behind keeps the next run waiting. A window that a killed Swift program left on the screen does
// not. The file's one line names the run that took it, for the run that waits.

/** `open(2)` takes the file's advisory lock with this flag on macOS, the lock `flock(2)` takes. Node has no name for it. */
const O_EXLOCK = 0x20

/** The descriptor under which a program that a check starts, or becomes, holds the lock: far from those it opens. */
export const LOCK_DESCRIPTOR = 19

/** The lock of this desktop's GUI checks, held until this process and those it gave the lock to have ended. */
export interface GuiLock {
  descriptor: number
}

/** The lock's file: `/tmp/desktop-walkthrough-gui-<uid>.lock` unless `DW_GUI_LOCK_FILE` names another. */
export function guiLockFile(): string {
  return process.env['DW_GUI_LOCK_FILE'] || `/tmp/desktop-walkthrough-gui-${process.getuid?.()}.lock`
}

/**
 * Takes this desktop's lock for a program of scripts/, and waits for it up to `DW_GUI_LOCK_WAIT` seconds (600) after a
 * line on standard error that names its holder.
 *
 * Undefined when the wait ended first: the caller then says "not checked" in its own words (`guiLockHolder` names the
 * holder) and stops before it builds anything. Ends the program with 1 when the lock's file cannot be opened.
 * The HUD that the program shows makes no sound (SoundRule in hud/ActingRules.swift): somebody works or sleeps beside
 * this Mac or the VM (issue 264). The user's settings and the Mac's volume stay as they are.
 *
 * @param name - The program's name in scripts/, for the lock's line and for what is said.
 */
export async function takeGuiLock(name: string): Promise<GuiLock | undefined> {
  process.env['DW_HUD_MUTE'] = '1'
  const asked = process.env['DW_GUI_LOCK_WAIT'] ?? ''
  const wait = /^[0-9]+$/.test(asked) ? Number(asked) : 600
  const end = Date.now() + wait * 1000
  let descriptor = open(name)
  if (descriptor === 'held' && wait > 0) {
    // One line for whoever watches, then the wait
    complain(
      `${name}: waiting up to ${wait} s for another GUI check on this desktop to end: ${await guiLockHolder()}`,
    )
    while (descriptor === 'held' && Date.now() < end) {
      await sleep(50)
      descriptor = open(name)
    }
  }
  if (descriptor === 'held') return undefined
  ftruncateSync(descriptor)
  writeSync(descriptor, `${name} (pid ${process.pid}, since ${clockTime(Date.now())}, in ${ROOT})\n`, 0)
  return { descriptor }
}

/** The lock's file, opened with the lock, or `held`. Ends the program when it cannot be opened. */
function open(name: string): number | 'held' {
  const file = guiLockFile()
  try {
    return openSync(file, constants.O_RDWR | constants.O_CREAT | constants.O_NONBLOCK | O_EXLOCK, 0o666)
  } catch (error) {
    if (errorCode(error) === 'EAGAIN') return 'held'
    complain(
      `${name}: the lock of this desktop's GUI checks, ${file}, cannot be opened: check that folder's permissions`,
    )
    throw new Ended(1)
  }
}

/**
 * The run that holds the lock, as its line names it: its program, pid, start and folder.
 *
 * The run that takes the lock writes its line a moment after it, and until then the file holds the line of the run before
 * (or none): a line whose pid is gone, or no line, is read again for up to 2 s. A holder whose pid is still gone is named
 * so: a process it started holds the lock.
 */
export async function guiLockHolder(): Promise<string> {
  for (let looks = 0; ; looks++) {
    const line = firstLine(guiLockFile())
    const pid = /.*\(pid ([0-9]+), since /.exec(line)?.[1]
    const runs = pid !== undefined && isAlive(pid)
    if (!runs && looks < 40) {
      await sleep(50)
      continue
    }
    if (line === '') return 'a run that wrote no line'
    return pid !== undefined && !runs ? `${line}, which ended: a process it started still runs` : line
  }
}

/** Where a stream of a program goes. */
export type Stream = 'ignore' | 'pipe' | 'inherit' | number

/**
 * The streams of a program that holds the lock with this process, and after it: under `LOCK_DESCRIPTOR`, beside its
 * standard streams. It gets no input.
 *
 * Called for each program that shows something or loads the Mac: dw-bench's dw, the typing bench's program and its load.
 */
export function heldBy(lock: GuiLock, output: Stream = 'inherit', errors: Stream = 'inherit'): Stream[] {
  const between: Stream[] = Array.from({ length: LOCK_DESCRIPTOR - 3 }, () => 'ignore')
  return ['ignore', output, errors, ...between, lock.descriptor]
}
