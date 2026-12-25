import { readdirSync, renameSync } from 'node:fs'
import path from 'node:path'

import type { Dw } from '../dw.ts'
import { die } from '../exit.ts'
import { firstLine, isFile, isThere, readJson, remove, touchExisting, works, writtenAt } from '../os/files.ts'
import { holdLock } from '../os/lock.ts'
import { bridgeWord, hudAlive, inboxSize, stopOn } from './state.ts'
import { stopGate } from './stop.ts'

/** How every message tells the agent to ask for a demonstration. */
export const ACT_FORM =
  'dw act "<what to show>" --left <w-ID> --right <w-ID>|explainer (one window: --full <w-ID>, nothing to arrange: --as-is "<reason>")'

/** A request that no command renewed for this long is over: the HUD ends it at the same limit. */
const REQUEST_MS = 30_000
/** The HUD renews its acknowledgment every quarter second. An older one is a HUD that hangs. */
const SHOWN_MS = 2_000

/**
 * What one press of 実演を始める covers: this HUD, walkthrough, turn and inbox. Undefined outside a walkthrough of this
 * session with a HUD.
 *
 * `dw act` keeps it with its card, and each later command compares: a Bridge can queue another turn without an idle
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
  // The clock gives whole ms and a file's time has a fraction: one written in this very ms would be from the future
  const age = dw.now() - Math.floor(written)
  return age >= 0 && age <= limit
}

/** Whether ask.json is there and names the card. Called by the wait of a card and by what takes one away. */
export function askNames(dw: Dw, card: string): boolean {
  const ask = readJson(path.join(dw.paths.home, 'ask.json'))
  return typeof ask === 'object' && ask !== null && 'id' in ask && ask.id === card
}

/**
 * Takes the card of a demonstration away: its request, and the card and the waiter if they are still this one's.
 *
 * Called under .ask-lock, by `endDemonstration` and by the waiter of the card as it ends.
 */
export function withdrawDemonstrationCard(dw: Dw, card: string): void {
  const { bridge, home } = dw.paths
  remove(path.join(bridge, `demonstration-pending.${card}`))
  if (askNames(dw, card)) remove(path.join(home, 'ask.json'))
  const waiter = path.join(home, 'ask-waiter')
  if (firstLine(waiter).endsWith(` ${card}`)) remove(waiter)
}

/** Ends the demonstration, and a question for one that is still open: a late answer cannot start it again. */
export async function endDemonstration(dw: Dw): Promise<void> {
  const { bridge, home } = dw.paths
  for (const name of readdirSync(bridge).toSorted()) {
    if (!name.startsWith('demonstration-pending.act-') || !isFile(path.join(bridge, name))) continue
    const lock = await holdLock(dw, path.join(home, '.ask-lock'), { wait: 5 })
    const gone =
      lock !== undefined && works(() => withdrawDemonstrationCard(dw, name.slice(name.lastIndexOf('.') + 1)))
    lock?.release()
    if (!gone) die('cannot withdraw the demonstration request')
  }
  const files = ['demonstration', 'demonstration-ready', 'caption.json', 'caption-shown']
  if (!works(() => remove(...files.map((name) => path.join(bridge, name)))))
    die('cannot end the demonstration')
}

/**
 * Starts the demonstration the user has just said yes to, and waits until the HUD shows it.
 *
 * It waits through the border's fade, so that a command chained to `dw act` finds the display there. Called by the
 * waiter of the card `dw act` opened, for an affirmative answer alone.
 */
export async function beginDemonstration(dw: Dw, card: string): Promise<void> {
  const { bridge } = dw.paths
  const request = `${dw.call.actContext}/${card}`
  const pending = path.join(bridge, `demonstration-pending.${card}`)
  stopGate(dw)
  // The HUD can check the age of the request as soon as it has its name. Never recreate one that was withdrawn
  const current =
    demonstrationContext(dw) === dw.call.actContext &&
    touchExisting(pending) &&
    works(() => renameSync(pending, path.join(bridge, 'demonstration')))
  if (!current) die(`the demonstration is no longer current. For a new one run ${ACT_FORM}`)
  dw.call.demonstration = request
  for (let look = 0; look < 50; look++) {
    stopGate(dw)
    if (bridgeWord(dw, 'demonstration') !== request) break
    if (bridgeWord(dw, 'demonstration-shown') === request && demonstrationShown(dw)) return
    await dw.sleep(100)
  }
  if (bridgeWord(dw, 'demonstration') === request) await endDemonstration(dw)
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
  /** It closes a window of the Terminal, which only the owner's HUD can approve */
  | 'closesTerminal'
  /** It closes the Debug browser */
  | 'closesBrowser'

/** A failed close of the Debug browser leaves its records, and dw end takes the HUD away: where the next approval is had. */
export const DEBUG_CLOSE_RETRY =
  'The Debug browser may still be open. When the user requests a new walkthrough, run dw go, then dw act "デバッグ用のブラウザを閉じます" --as-is "閉じるだけ". After approval, retry the command.'

/** Whether no HUD is there to approve a close: only a HUD that crashed comes back at `dw act`. */
export function approvalNeedsStart(dw: Dw): boolean {
  const gone =
    !isFile(path.join(dw.paths.bridge, 'owner')) || isFile(path.join(dw.paths.home, 'hud-closed-by-user'))
  return gone && !hudAlive(dw)
}

/**
 * Lets a command that acts through only inside a demonstration the user approved, whose screen is arranged.
 *
 * Even a click by reference can focus an app. Called by the dispatcher with what the command says of its own arguments.
 */
export async function checkDemonstration(dw: Dw, need: DemonstrationNeed): Promise<void> {
  const { bridge, home } = dw.paths
  if (need === 'none') return
  if (need === 'ends') return endDemonstration(dw)
  stopGate(dw)
  // The close of a Debug browser can change the focus even after a shutdown that failed
  if (need === 'closesBrowser' && approvalNeedsStart(dw)) die(DEBUG_CLOSE_RETRY)
  if (isFile(path.join(home, 'hud-closed-by-user')) && !hudAlive(dw)) {
    die(
      'outside a demonstration. The user quit the HUD. Continue in chat until the user requests a new walkthrough.',
    )
  }
  // Only the owner of the walkthrough can ask this HUD to approve the close of a window
  const owner = path.join(bridge, 'owner')
  if (need !== 'acts' && isFile(owner) && bridgeWord(dw, 'owner') !== dw.session) {
    die(
      'Retry with dw act in the owning session. If it is gone, wait for the user to request a new walkthrough, run dw go, then dw act … --as-is "<reason>" and retry after approval.',
    )
  }
  dw.call.demonstration = bridgeWord(dw, 'demonstration')
  if (!demonstrationShown(dw)) die(`outside a demonstration. First run ${ACT_FORM}`)
  // The press alone moves nothing: dw act arranges the screen first, then names its request here
  if (bridgeWord(dw, 'demonstration-ready') !== dw.call.demonstration) {
    die('dw act still arranges the screen: wait until it ends. If it has ended, run dw act again')
  }
  touchExisting(path.join(bridge, 'demonstration'))
}
