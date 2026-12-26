import { writeFileSync } from 'node:fs'
import path from 'node:path'

import { match } from 'ts-pattern'

import { runCommand } from '../compose.ts'
import type { Dw } from '../dw.ts'
import { contained, die, Exit } from '../exit.ts'
import { markAction } from '../narration/status.ts'
import { works } from '../os/files.ts'
import { ACT_FORM, endDemonstration } from '../session/demonstration.ts'
import { withInput } from '../session/inputLock.ts'
import { yieldToUser } from '../session/gate.ts'
import { bridgeWord } from '../session/state.ts'
import { bringToFront, focusById, isOnAnotherDesktop, showWindow } from '../windows/focus.ts'
import { tileWindows } from '../windows/place.ts'
import { placeStage } from '../windows/stage.ts'
import { windowsOf } from './arguments.ts'
import type { ActScreen, Arrangement } from './screen.ts'
import { screenSeen, type Placed, type ScreenSeen } from './seen.ts'
import { changedTitles } from './titles.ts'
import { actProgram, openWindows, type ActWindow } from './windows.ts'

/** How often the screen is looked over before dw act gives up. */
const LOOKS = 8

/**
 * Arranges the screen that dw act named, once the HUD shows the demonstration, then writes demonstration-ready: only then
 * does another command act.
 *
 * A screen that does not come ends the demonstration, and what refused it has said why. Stop (130), typing (75) and a
 * refusal (1) end it alike and are the status of the command. Called by the waiter of the card after `beginDemonstration`.
 */
export async function readyDemonstration(dw: Dw, screen: ActScreen): Promise<void> {
  const { arrangement } = screen
  // A message sent while the screen is arranged names itself, as at every gate: the card's context ends with the size
  dw.call.inboxAtGate = Number(dw.call.actContext.slice(dw.call.actContext.lastIndexOf('/') + 1))
  const status = await contained(async () => {
    if (arrangement.kind === 'asIs') {
      dw.out(
        `demonstration started, the screen as it is (${arrangement.reason}). Run dw act --end after the last action\n`,
      )
    } else await arrangeScreen(dw, arrangement, screen.before)
    // Reading the titles took time: nothing may act for a user who stopped or types since
    yieldToUser(dw)
    const file = path.join(dw.paths.bridge, 'demonstration-ready')
    if (!works(() => writeFileSync(file, `${dw.call.demonstration}\n`))) die(`cannot write ${file}`)
    return 0
  }, dw.err)
  if (status === 0) return
  // Another dw act may have withdrawn this request and asked anew: its card and its demonstration stay
  if (bridgeWord(dw, 'demonstration') === dw.call.demonstration) await endDemonstration(dw)
  if (status === 1) {
    dw.err(
      `The demonstration ended before the first action. Correct what the line above names, then ask again: ${ACT_FORM}\n`,
    )
  }
  throw new Exit(status)
}

/**
 * Brings the windows to the front, places them, and looks that the user sees them: the whole of each, and nothing of
 * another app over it. Prints what the agent needs for its first action; ends the command when the screen does not come.
 *
 * The windows come first and are placed then, as a window of another desktop takes no frame.
 */
export async function arrangeScreen(
  dw: Dw,
  arrangement: Exclude<Arrangement, { kind: 'asIs' }>,
  before: readonly ActWindow[],
): Promise<void> {
  const ids = windowsOf(arrangement)
  const nothingMoved = 'nothing was moved'
  // Typing, Stop, and a window closed while the card was open: before the first window moves
  yieldToUser(dw)
  const windows = await openWindows(dw, ids, nothingMoved)
  const program = await actProgram(dw, nothingMoved)
  markAction(dw)
  // Asking every app for its windows takes 0.4 s, asking one 0.1 s, and dw act asks about ten times
  dw.call.appOfWindow = new Map(windows.map(({ id, app }) => [id, app]))
  try {
    const [left, right] = windows
    // Every arrangement that comes here names a window
    if (!left) return
    await bringWindows(dw, program, left, right)
    const { seen, now } = await untilSeen(dw, program, arrangement, left, right)
    dw.out(
      `demonstration started: ${inWords(arrangement)} in front, nothing of another app over it. Run dw act --end after the last action\n`,
    )
    for (const note of seen.notes) dw.out(`${note}\n`)
    let changed = changedTitles(before, now)
    // A page that loads shows its address first, an unread mark blinks: what still differs at a second look counts
    if (changed.length > 0) {
      await dw.sleep(500)
      changed = changedTitles(before, await openWindows(dw, ids, NOT_WITHOUT_IT))
    }
    for (const line of changed) dw.out(`${line}\n`)
  } finally {
    dw.call.appOfWindow = new Map()
  }
}

const NOT_WITHOUT_IT = 'the demonstration does not start without it'

function inWords(arrangement: Exclude<Arrangement, { kind: 'asIs' }>): string {
  return match(arrangement)
    .with({ kind: 'halves' }, ({ left, right }) => `${left} on the left, ${right} on the right,`)
    .with({ kind: 'explainer' }, ({ left }) => `${left} on the left, the Explainer on the right,`)
    .with({ kind: 'full' }, ({ window }) => `${window} alone,`)
    .exhaustive()
}

/** Brings the windows onto this desktop, out of full screen, the left one last: it keeps the keyboard. */
async function bringWindows(dw: Dw, program: string, left: ActWindow, right?: ActWindow): Promise<void> {
  for (const window of right ? [right, left] : [left]) {
    await bringToFront(dw, window.id, '', window)
    // The user may have watched something in this very window: in full screen it takes no frame
    const args = ['--leave-full-screen', window.id, String(window.pid ?? 'null')]
    if ((await withInput(dw, () => dw.run(program, args, { stdout: 'ignore' }))).status !== 0)
      die(`${window.id} stays in full screen`)
  }
  if (!right) return
  await raiseRight(dw, program, right, left)
  // The left one took the user to its desktop. No command moves a window of an app to another one
  if (await isOnAnotherDesktop(dw, right.id)) {
    die(
      `${right.id} is on another desktop than ${left.id}: the two cannot stand side by side. Open both on one desktop, or show one with --full`,
    )
  }
}

/**
 * Puts the right window over every other one but the left one, which keeps the keyboard.
 *
 * Bringing the left one's app to the front brought all of its windows, and one of them may lie over the right one.
 * Whether it helped is `screenSeen`'s to say.
 */
async function raiseRight(dw: Dw, program: string, right: ActWindow, left: ActWindow): Promise<void> {
  yieldToUser(dw)
  const args = ['--raise-window', right.id, String(right.pid ?? 'null'), right.title]
  await withInput(dw, () => dw.run(program, args, { stdout: 'ignore', stderr: 'ignore' }))
  // A window of the app in front takes the keyboard with it. In one process the left one then comes over it alone
  if (right.pid === left.pid) await focusLeft(dw, left)
}

async function focusLeft(dw: Dw, left: ActWindow): Promise<void> {
  if (!(await showWindow(dw, left.id, left))) await focusById(dw, left.id)
}

/** Places the windows and looks the screen over until it is as asked. Ends the command, with what is wrong, when not. */
async function untilSeen(
  dw: Dw,
  program: string,
  arrangement: Exclude<Arrangement, { kind: 'asIs' }>,
  left: ActWindow,
  right?: ActWindow,
): Promise<{ seen: ScreenSeen; now: ActWindow[] }> {
  let placed: Placed[] = []
  let seen: ScreenSeen | undefined
  let lost: string[] = []
  for (let look = 0; look < LOOKS; look++) {
    // Placed once more when a window has another size: out of Default Layout nothing has looked at it yet, and PhpStorm
    // drops a resize right after a move
    if (look === 0 || (look <= 2 && seen?.misplaced)) placed = await place(dw, arrangement)
    yieldToUser(dw)
    lost = []
    seen = await screenSeen(dw, program, placed)
    if (!seen) die("the HUD's program could not say what lies over the windows")
    // Another window of the same app gets one try: what stays over it then is its own dialog, and a note
    if (seen.wrong.length === 0 && !(look === 0 && seen.covered)) {
      // The last look, which the titles are read from too
      const now = await openWindows(dw, windowsOf(arrangement), NOT_WITHOUT_IT)
      lost = lostSince(now)
      if (lost.length === 0) {
        yieldToUser(dw)
        return { seen, now }
      }
    }
    // Something came over one of them, took the keyboard, or the Explainer is not there yet: again in the same order
    if (lost.length > 0 || seen.covered) {
      yieldToUser(dw)
      await focusLeft(dw, left)
      if (right) await raiseRight(dw, program, right, left)
      if (arrangement.kind === 'explainer') await runCommand(dw, 'explain', ['--show'], { quiet: true })
    }
    await dw.sleep(250)
  }
  yieldToUser(dw)
  die((seen && seen.wrong.length > 0 ? seen.wrong : lost).join('; '))
}

/** What went wrong after the windows stood: one that went out of view, or the left one without the keyboard. */
function lostSince(now: readonly ActWindow[]): string[] {
  const lost = now.filter(({ visible }) => !visible).map(({ id }) => `${id} went out of view`)
  const [left] = now
  return left && !left.focused ? [...lost, `${left.id} did not keep the keyboard`] : lost
}

/** Gives the windows their places. Gives back the frames they were asked to take. */
async function place(dw: Dw, arrangement: Exclude<Arrangement, { kind: 'asIs' }>): Promise<Placed[]> {
  if (arrangement.kind === 'explainer') {
    const { left, percent } = arrangement
    yieldToUser(dw)
    const { app, explainer } = await placeStage(dw, left, percent)
    if ((await runCommand(dw, 'explain', ['--show'], { quiet: true })) !== 0)
      die('the Explainer could not be asked to the front')
    return [
      { id: left, frame: app },
      { id: 'explainer', frame: explainer },
    ]
  }
  const ids = windowsOf(arrangement)
  await tileWindows(dw, ids)
  return ids.map((id) => ({ id, frame: dw.call.placed.get(id)! }))
}
