import path from 'node:path'

import type { Dw } from '../dw.ts'
import { die } from '../exit.ts'
import {
  firstLine,
  isFile,
  isThere,
  readJson,
  remove,
  replaceFile,
  touchExisting,
  works,
  writtenAt,
} from '../os/files.ts'
import { yieldToUser } from './gate.ts'
import { bridgeWord, hudAlive, inboxSize, stopOn } from './state.ts'
import { stopGate } from './stop.ts'

/** How every message tells the agent to start a demonstration. */
export const ACT_FORM =
  'dw act "<what to show>" --left <w-ID> --right <w-ID>|explainer (one window: --full <w-ID>, nothing to arrange: --as-is "<reason>")'

/** A request that no command renewed for this long is over: the HUD ends it at the same limit. */
const REQUEST_MS = 30_000
/** The HUD renews its acknowledgment every quarter second. An older one is a HUD that hangs. */
const SHOWN_MS = 2_000
/** How often, and how many times, dw act looks whether the HUD shows its demonstration: 5 s in all. */
const CONFIRM_LOOK_MS = 100
const CONFIRM_LOOKS = 50

/**
 * What one demonstration belongs to: this HUD, walkthrough, turn and inbox. Undefined outside a walkthrough of this
 * session with a HUD.
 *
 * `dw act` puts it into its request, and each later command compares: a Bridge can queue another turn without an idle
 * moment in between.
 */
export function demonstrationContext(dw: Dw): string | undefined {
  const { bridge, home } = dw.paths
  if (!hudAlive(dw) || !isFile(path.join(bridge, 'owner')) || !isFile(path.join(bridge, 'watch.gen')))
    return undefined
  const pid = firstLine(path.join(home, 'hud.pid'))
  const generation = firstLine(path.join(bridge, 'watch.gen'))
  if (firstLine(path.join(bridge, 'owner')) !== dw.session || pid === '' || generation === '')
    return undefined
  const turn = isThere(path.join(bridge, 'state.json')) ? busyTurn(dw) : 'none'
  return turn === undefined ? undefined : `${pid}/${generation}/${turn}/${inboxSize(dw)}`
}

/** The id of the turn that this session is in, as bridge/state.json has it; undefined when it is in none. */
function busyTurn(dw: Dw): string | undefined {
  const state = readJson(path.join(dw.paths.bridge, 'state.json'))
  if (typeof state !== 'object' || state === null) return undefined
  const { busy, sessionId, turnId } = state as { busy?: unknown; sessionId?: unknown; turnId?: unknown }
  if (!busy || (sessionId ?? dw.session) !== dw.session) return undefined
  return turnId === undefined || turnId === null || turnId === false ? 'busy' : String(turnId)
}

/**
 * Whether the demonstration this call acts in is still on: the same request, renewed, and shown by the HUD just now.
 *
 * Called before every key, click and window that moves. A living HUD can still hang, so its acknowledgment has an age.
 */
export function demonstrationShown(dw: Dw): boolean {
  const { demonstration } = dw.call
  const typing = path.join(dw.paths.home, 'typing')
  if (demonstration === '' || isThere(typing) || stopOn(dw)) return false
  if (demonstration.slice(0, demonstration.lastIndexOf('/')) !== demonstrationContext(dw)) return false
  const request = path.join(dw.paths.bridge, 'demonstration')
  const shown = path.join(dw.paths.bridge, 'demonstration-shown')
  // The age of the request itself, before a caller renews it between two refreshes of the HUD
  if (!isYoung(dw, request, REQUEST_MS - 1) || !isYoung(dw, shown, SHOWN_MS)) return false
  return (
    firstLine(shown) === demonstration &&
    firstLine(request) === demonstration &&
    !isThere(typing) &&
    !stopOn(dw)
  )
}

function isYoung(dw: Dw, file: string, limit: number): boolean {
  const written = writtenAt(file)
  if (written === undefined) return false
  const age = dw.now() - written
  // The clock counts whole ms and the file system parts of one: a file written just now can seem to come from the future
  return age > -50 && age <= limit
}

/** Ends the demonstration that is on, whichever it is. Called by dw act and by every command that hands the Mac back. */
export function endDemonstration(dw: Dw): void {
  const files = ['demonstration', 'demonstration-ready', 'caption.json', 'caption-shown']
  if (!works(() => remove(...files.map((name) => path.join(dw.paths.bridge, name)))))
    die('cannot end the demonstration')
}

/**
 * The words that a demonstration of this call goes by, in its request and in the HUD's sign. Called by dw act.
 *
 * @param context - What it belongs to, as {@link demonstrationContext} gave it before the wait for the user.
 * @returns The context, and an id that no other dw act has.
 *
 * @example
 * demonstrationRequest(dw, '501/generation-1/turn-7/0') // => '501/generation-1/turn-7/0/act-1798371262-4711'
 */
export const demonstrationRequest = (dw: Dw, context: string): string =>
  `${context}/act-${Math.floor(dw.now() / 1000)}-${process.pid}`

/**
 * Asks the HUD for a demonstration, and waits until it shows it.
 *
 * It waits through the border's fade, so that a command chained to `dw act` finds the display there. Called by dw act, which
 * takes away a request that did not become a demonstration.
 *
 * @param request - What {@link demonstrationRequest} gave.
 * @throws Exit with 130 for Stop and 75 for typing or a message, as the HUD takes the request away for each of them and says
 *   no reason; with 1 when the HUD shows nothing.
 */
export async function beginDemonstration(dw: Dw, request: string): Promise<void> {
  // Whole at once: the HUD can look at it in the middle of a write, and takes one that it cannot read away
  if (!works(() => replaceFile(path.join(dw.paths.bridge, 'demonstration'), `${request}\n`)))
    die('cannot ask the HUD for the demonstration')
  for (let look = 0; look < CONFIRM_LOOKS; look++) {
    // The call is in no demonstration yet, so this speaks of the user alone
    yieldToUser(dw)
    if (bridgeWord(dw, 'demonstration') !== request) break
    if (bridgeWord(dw, 'demonstration-shown') === request) {
      dw.call.demonstration = request
      if (demonstrationShown(dw)) return
      dw.call.demonstration = ''
    }
    await dw.sleep(CONFIRM_LOOK_MS)
  }
  // At Stop the HUD takes the request away a moment before it writes bridge/stop
  await dw.sleep(CONFIRM_LOOK_MS)
  yieldToUser(dw)
  die('the HUD did not confirm the demonstration. Check the bar, the screen border setting and the Input box')
}

/** What a command does with the demonstration that is on (`checkDemonstration`). */
export type DemonstrationNeed =
  /** It only shows or reads something */
  | 'none'
  /** It hands the Mac back */
  | 'ends'
  /** It takes the focus, sends keys or moves a window */
  | 'acts'
  /** It closes a window of the Terminal, which only a demonstration on the owner's HUD may do */
  | 'closesTerminal'
  /** It closes the Debug browser */
  | 'closesBrowser'

/** A failed close of the Debug browser leaves its records, and dw end takes the HUD away: how it is closed then. */
export const DEBUG_CLOSE_RETRY =
  'The Debug browser may still be open. When the user requests a new walkthrough, run dw go, then dw act "デバッグ用のブラウザを閉じます" --as-is "閉じるだけ". Then retry the command.'

/** Whether no HUD is there to show a close: only a HUD that crashed comes back at `dw act`. */
export function closeNeedsWalkthrough(dw: Dw): boolean {
  const gone =
    !isFile(path.join(dw.paths.bridge, 'owner')) || isFile(path.join(dw.paths.home, 'hud-closed-by-user'))
  return gone && !hudAlive(dw)
}

/**
 * Lets a command that acts through only inside a demonstration that the HUD shows, whose screen is arranged.
 *
 * Even a click by reference can focus an app. Called by the dispatcher with what the command says of its own arguments.
 */
export async function checkDemonstration(dw: Dw, need: DemonstrationNeed): Promise<void> {
  const { bridge, home } = dw.paths
  if (need === 'none') return
  if (need === 'ends') return endDemonstration(dw)
  stopGate(dw)
  // The close of a Debug browser can change the focus even after a shutdown that failed
  if (need === 'closesBrowser' && closeNeedsWalkthrough(dw)) die(DEBUG_CLOSE_RETRY)
  if (isFile(path.join(home, 'hud-closed-by-user')) && !hudAlive(dw)) {
    die(
      'outside a demonstration. The user quit the HUD. Continue in chat until the user requests a new walkthrough.',
    )
  }
  // Only the owner of the walkthrough can start a demonstration on this HUD, in which a window is closed
  const owner = path.join(bridge, 'owner')
  if (need !== 'acts' && isFile(owner) && bridgeWord(dw, 'owner') !== dw.session) {
    die(
      'Retry with dw act in the owning session. If it is gone, wait for the user to request a new walkthrough, run dw go, then dw act … --as-is "<reason>" and retry.',
    )
  }
  dw.call.demonstration = bridgeWord(dw, 'demonstration')
  if (!demonstrationShown(dw)) die(`outside a demonstration. First run ${ACT_FORM}`)
  // The border alone lets nothing act: dw act arranges the screen first, then names its request here
  if (bridgeWord(dw, 'demonstration-ready') !== dw.call.demonstration) {
    die('dw act still arranges the screen: wait until it ends. If it has ended, run dw act again')
  }
  touchExisting(path.join(bridge, 'demonstration'))
}
