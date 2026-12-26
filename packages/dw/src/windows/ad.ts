import type { Dw } from '../dw.ts'
import { die } from '../exit.ts'
import { ensureHud } from '../hud/launch.ts'
import { hudProgram, hudProgramThere, knowsMode } from '../hud/program.ts'
import { keycast, markAction } from '../narration/status.ts'
import { isFile } from '../os/files.ts'
import { endDemonstration, type DemonstrationNeed } from '../session/demonstration.ts'
import { gate, yieldToUser } from '../session/gate.ts'
import { withInput } from '../session/inputLock.ts'
import type { RunResult } from '../os/run.ts'
import { desktop } from './desktop.ts'

/** Commands of agent-desktop that read in the background: they need no demonstration without `--headed` and modifiers. */
const READS = new Set([
  'snapshot',
  'find',
  'get',
  'is',
  'screenshot',
  'list-windows',
  'list-displays',
  'list-apps',
  'list-surfaces',
  'clipboard-get',
  'status',
  'version',
  'help',
  '--help',
])

const isHeaded = (word: string): boolean => word === '--headed' || word.startsWith('--headed=')
const namesModifiers = (word: string): boolean => word === '--modifiers' || word.startsWith('--modifiers=')

/**
 * `dw ad <agent-desktop args>`: agent-desktop in the session of the walkthrough, after the gate. Gives its status.
 *
 * A key sent this way is shown like one of dw press, and the modifiers that an action names are released after it.
 */
export async function ad(dw: Dw, args: string[]): Promise<number> {
  await gate(dw)
  if (!(await ensureHud(dw))) return 3
  markAction(dw)
  yieldToUser(dw)
  const [name, combo = ''] = args
  if (name === 'press' && combo !== '' && !combo.startsWith('-')) keycast(dw, combo)
  const run = (): Promise<RunResult> =>
    desktop(dw, args, { stdin: 'inherit', stdout: 'inherit', finishes: true })
  // A batch is one act of agent-desktop's: the field opens after its last step
  const isAct = args[commandAt(args)] !== 'wait' && !onlyReads(args)
  const { status } = isAct ? await withInput(dw, run) : await run()
  // Also when it failed: its events may have gone out. A batch may hold such an action
  if (name === 'batch' || args.some(namesModifiers)) await releaseModifiers(dw)
  return status
}

/**
 * Releases the modifiers that an action of agent-desktop left set. False, with the reason said, when one stayed.
 *
 * Why: a mouse action with `--modifiers` posts its events with the modifier's flag and never the modifier's own release.
 * The flag stays in the system's state, and every later click and key on the Mac carries it: a Shift click selects from
 * the caret, a Command click leaves the HUD behind (issue 77; agent-desktop 1.4.0, macOS 26.7 and 27.0). `press` leaves
 * nothing, as it posts the key to the app's own process. The HUD's program releases what is set while neither of its keys
 * is down, so a key the user holds stays. The running HUD looks for such a flag too, a second later.
 */
export async function releaseModifiers(dw: Dw): Promise<boolean> {
  const mode = '--release-modifiers'
  const program = await hudProgramThere(dw)
  if (program !== undefined && knowsMode(program, mode)) {
    return (await dw.run(program, [mode], { stdout: 'inherit' })).status === 0
  }
  const place = program ?? hudProgram(dw)?.file ?? "the HUD's program"
  const why = isFile(place) ? `was built before ${mode}` : 'is missing'
  dw.err(
    `dw: the modifiers of the action just sent were not released: ${place} ${why} (dw go builds it anew); a Shift or Command it left set changes every click and key until then\n`,
  )
  return false
}

/**
 * What `dw ad` does with the demonstration: a wait hands the Mac back, a read in the background needs none.
 *
 * Even a click by reference can focus an app, and `--headed` always takes the Mac, wherever it stands. Called by the
 * dispatcher.
 */
export async function adDemonstration(dw: Dw, args: string[]): Promise<DemonstrationNeed> {
  const takesTheMac = args.some((word) => isHeaded(word) || namesModifiers(word))
  if (args[commandAt(args)] === 'wait') {
    await endDemonstration(dw)
    // A wait can take no focus and hold no key, also with a new approval
    if (takesTheMac) die('dw ad wait gives the Mac back: remove --headed and --modifiers')
    return 'none'
  }
  return onlyReads(args) ? 'none' : 'acts'
}

/** Whether a call reads in the background and takes no focus. */
function onlyReads(args: readonly string[]): boolean {
  return READS.has(args[0] ?? '') && !args.some((word) => isHeaded(word) || namesModifiers(word))
}

/** Where the command stands behind the global options, so that an argument of a click is never taken for a wait. */
function commandAt(args: readonly string[]): number {
  let at = 0
  while (at < args.length) {
    const word = args[at]!
    if (word === '--modifiers') at += 2
    else if (isHeaded(word) || namesModifiers(word)) at++
    else break
  }
  return at
}
