import { mkdirSync } from 'node:fs'
import path from 'node:path'

import { clearCode } from '../codeLinks/index.ts'
import { debugBrowserRuns, endDebugSessions } from '../debug/end.ts'
import type { Dw } from '../dw.ts'
import { die } from '../exit.ts'
import { quitHud } from '../hud/launch.ts'
import { isFile, remove, works } from '../os/files.ts'
import { holdLock, underLock } from '../os/lock.ts'
import { putAway } from '../playground/away.ts'
import { savePendingAtEnd } from '../record/pending.ts'
import { journalTo, recordDir } from '../record/store.ts'
import {
  approvalNeedsStart,
  DEBUG_CLOSE_RETRY,
  endDemonstration,
  type DemonstrationNeed,
} from '../session/demonstration.ts'
import { yieldToUser } from '../session/gate.ts'
import { anotherSessionRefused, ownerOfAnother, ownerProcess } from '../session/owner.ts'
import { bridgeWord, hudAlive } from '../session/state.ts'
import { timingArchive } from '../session/timing.ts'
import { clearTerminals, terminalNeedsApproval } from '../term/command.ts'
import { endDesktopSession } from '../windows/desktopSession.ts'
import { clearShots } from '../windows/shot.ts'
import { AT_AN_END, OF_A_WALKTHROUGH, takeAway } from './leftovers.ts'

/** How a walkthrough ends. */
type Way =
  | 'end'
  /** Its Debug sessions and its Debug browser stay as they are */
  | 'keepDebug'
  /** Its idle terminals are closed first (dw clear) */
  | 'clear'

const KEEP_DEBUG = '--keep-debug'

/** `dw end [--keep-debug]`: ends the walkthrough. */
export function end(dw: Dw, [option = '']: string[]): Promise<number> {
  return endWalkthrough(dw, option === KEEP_DEBUG ? 'keepDebug' : 'end')
}

/** `dw clear`: closes the walkthrough's idle terminals, then ends it. */
export function clear(dw: Dw): Promise<number> {
  return endWalkthrough(dw, 'clear')
}

/**
 * What an end does with the demonstration. The close of a Debug browser or a terminal can change the focus, so it needs one
 * before anything ends; without either it needs none. Called by the dispatcher.
 */
export function endNeeds(dw: Dw, args: string[]): DemonstrationNeed {
  if (args.length > 0) {
    if (args.length !== 1 || args[0] !== KEEP_DEBUG) die('usage: dw end [--keep-debug]')
    return 'none'
  }
  return debugBrowserRuns(dw) ? 'closesBrowser' : 'none'
}

/** The same for dw clear. */
export async function clearNeeds(dw: Dw): Promise<DemonstrationNeed> {
  if (debugBrowserRuns(dw)) return 'closesBrowser'
  return (await terminalNeedsApproval(dw)) ? 'closesTerminal' : 'none'
}

const bridgeLock = (dw: Dw): string => path.join(dw.paths.bridge, 'bridge.lock')

/**
 * Ends the walkthrough: its Debug sessions, its HUD and agent-desktop's session, and everything that names it.
 *
 * Ends with 1 when something could not be cleaned up, which is said, and the walkthrough ends all the same. 75 and 130 are
 * the user's: they type, or pressed Stop, while a browser or a terminal was to close; the walkthrough then goes on.
 */
async function endWalkthrough(dw: Dw, way: Way): Promise<number> {
  mkdirSync(dw.paths.bridge, { recursive: true })
  const debug = way === 'keepDebug' || !hasDebugState(dw) ? 'none' : await endDebug(dw)
  if (typeof debug === 'number') return debug
  let lock = await holdLock(dw, bridgeLock(dw))
  if (!lock) {
    if (debug !== 'none') {
      dw.err('dw: dw debug end ran (see above), but the walkthrough was not ended: run dw end again\n')
    }
    return 1
  }
  try {
    // A dw go of another session holds the lock while it starts, and this call may have waited for it
    const refusal = refusalOfAnother(dw)
    if (refusal !== undefined) {
      dw.err(`${refusal}\n`)
      return 2
    }
    // Who was asked about the Debug browser is the owner, while that session's Claude Code runs. A call of no session is
    // refused here, one of another session was above
    if (way === 'keepDebug' && ownerOfAnother(dw) !== undefined && !ownerProcess(dw).letGo) {
      die('Run dw end --keep-debug in the owning session.')
    }
    if (way === 'clear') {
      const names = (): string => `${bridgeWord(dw, 'owner')} ${bridgeWord(dw, 'watch.gen')}`
      const closing = names()
      // Terminal can be slow: the Bridge must be free meanwhile for Stop and for a new Prompt
      lock.release()
      const status = await clearTerminals(dw)
      if (status !== 0) return status
      lock = await holdLock(dw, bridgeLock(dw))
      if (!lock) return 1
      // Another start, also in this session, owns a HUD of its own
      if (names() !== closing) {
        dw.err(
          'dw: the walkthrough changed while closing Terminal windows. Left the current walkthrough running.\n',
        )
        return 75
      }
    }
    // The last close can outlast its demonstration: an interruption keeps the HUD
    if (dw.call.demonstration !== '') yieldToUser(dw)
    const isClean = await dismantle(dw)
    lock.release()
    sayEnded(dw, way)
    return isClean && debug !== 'failed' ? 0 : 1
  } finally {
    lock?.release()
  }
}

/** Why a call of another session may not end this walkthrough; undefined when it may. A call of no session ends whatever runs. */
function refusalOfAnother(dw: Dw): string | undefined {
  const owner = ownerOfAnother(dw)
  if (dw.session === '' || owner === undefined) return undefined
  const process = ownerProcess(dw)
  return process.letGo ? undefined : anotherSessionRefused('end', 'this command', owner, process)
}

/** Whether dw debug left anything of this walkthrough: its count of Pauses and the Note's place outlive the last session. */
function hasDebugState(dw: Dw): boolean {
  const files = ['sessions.json', 'browser.json', 'counter.json', 'layout.json']
  return files.some((name) => isFile(path.join(dw.paths.home, 'debug', name)))
}

/**
 * Ends the Debug sessions and the Debug browser: a program left paused would hang its page or its request after the
 * walkthrough. A number is the status of an end that may not go on.
 *
 * bridge.lock is taken and let go before that: a lock another `dw` holds ends dw end here, and held across the IDE's calls,
 * minutes at worst, it would keep every other command and the Bridge waiting.
 */
async function endDebug(dw: Dw): Promise<'ended' | 'failed' | number> {
  const look = await underLock(dw, bridgeLock(dw), {}, () => ({ refusal: refusalOfAnother(dw) }))
  if (!look) return 1
  if (look.refusal !== undefined) {
    dw.err(`${look.refusal}\n`)
    return 2
  }
  const status = await endDebugSessions(dw)
  if (status === 0) return 'ended'
  // A new demonstration is needed after an interruption: the HUD stays for it
  if (status === 75 || status === 130) return status
  if (debugBrowserRuns(dw)) {
    dw.err(
      `dw: dw debug end could not end everything (see above). The walkthrough will end.\n${DEBUG_CLOSE_RETRY}\n`,
    )
  } else {
    dw.err(
      'dw: dw debug end could not end everything (see above): the walkthrough ends all the same; run dw debug end again\n',
    )
  }
  return 'failed'
}

/** Takes the walkthrough apart, under bridge.lock. False when something of it stayed, which was said. */
async function dismantle(dw: Dw): Promise<boolean> {
  let isClean = true
  // While its name is still known
  const record = recordDir(dw)
  await endDemonstration(dw)
  timingArchive(dw)
  // What Playground put into the user's projects goes into the Record, but for what they changed (issue 238)
  if (record !== undefined && !(await putAway(dw, record, true))) isClean = false
  // The panel's mark goes first: dw explain reads the two the other way round
  takeAway(dw, ['explain/.walkthrough', 'record_dir'])
  if (!(await savePendingAtEnd(dw))) isClean = false
  // After that page's line: who follows the journal again meets the page inside the walkthrough
  if (record !== undefined) journalTo(dw, record, '■ ウォークスルーを終了')
  if (hudAlive(dw)) await quitHud(dw, 3000)
  const flow = path.join(dw.paths.home, 'flow.txt')
  if (!works(() => remove(flow))) {
    isClean = false
    dw.err(
      `dw: cannot remove ${flow}. Unlock the file or restore permission to remove it, then run dw end again\n`,
    )
  }
  takeAway(dw, [...OF_A_WALKTHROUGH, ...AT_AN_END])
  // After the generation: a dw shot under way looks at it before it keeps its picture
  if (!clearShots(dw)) isClean = false
  await clearCode(dw)
  // Before the lock goes: a start would else have its new session ended here
  await endDesktopSession(dw)
  return isClean
}

function sayEnded(dw: Dw, way: Way): void {
  if (way === 'clear') {
    dw.out(
      'ended: HUD closed, agent-desktop session ended\ncleared: walkthrough panels closed. Edited files and other app windows stay as they are.\n',
    )
    return
  }
  dw.out(
    "ended: HUD closed, agent-desktop session ended. Windows from 'dw term open' stay open. You can close them in Terminal.\n",
  )
  if (way !== 'keepDebug') return
  dw.out(
    'Debug sessions and browser left unchanged. A paused program can still be waiting. Check dw debug status and resume it in the IDE.\n',
  )
}
