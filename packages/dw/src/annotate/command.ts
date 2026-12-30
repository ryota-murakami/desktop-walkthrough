import { readFileSync } from 'node:fs'
import path from 'node:path'

import { match } from 'ts-pattern'

import type { Dw } from '../dw.ts'
import { die } from '../exit.ts'
import { ensureHud } from '../hud/launch.ts'
import { markNarration } from '../narration/status.ts'
import { firstLine, isFile, touchExisting, works } from '../os/files.ts'
import { readStandardInput } from '../os/stdin.ts'
import { journal } from '../record/store.ts'
import { hiddenNote, hudAlive, inboxSize } from '../session/state.ts'
import { stopGate } from '../session/stop.ts'
import { offLine, refuseWhenOff, SURFACE_OFF, surfaceOn } from '../session/surfaces.ts'
import { timingMark } from '../session/timing.ts'
import { isWindowId } from '../windows/list.ts'
import { shotFrame } from '../windows/shot.ts'
import {
  askHud,
  cancelRequest,
  dropReceipt,
  readReceipt,
  type AnnotateReceipt,
  type AnnotationShot,
  type MissingTarget,
} from './request.ts'
import { readingTime, scriptParts, scriptProblems, type ScriptPart } from './script.ts'

const USAGE = `usage: dw annotate [--in <w-ID> | --shot <png>] [--no-wait] <file.md>|-
       dw annotate [--no-wait] --near X,Y,W,H "<words>"
       dw annotate --clear`

/** A target line that gives a place on the display: nobody scrolls that into view. */
const RECTANGLE = /^@-?[0-9]/
/** A target line that names a block of an Explainer page. */
const PAGE_BLOCK = /^@p[0-9]/
/** How often the receipt is looked at. */
const LOOK_MS = 50
/** The HUD says nothing new for this long beyond the time the words take: it hangs. */
const SILENCE_MS = 15_000
/** The switch went off: the HUD says within this time how far it came. */
const LAST_WORD_MS = 1_000
/** A demonstration that no command renews ends after 30 s. */
const RENEW_MS = 5_000

/** What dw annotate was asked for. */
interface AnnotateAsk {
  text: string
  window: string
  shot: string
  waits: boolean
}

/**
 * `dw annotate`: a few words beside each of several places on the screen, one after the other, with the Guide pointer on it.
 *
 * It takes no focus and clicks nothing, so it needs no demonstration; without one the HUD scrolls no other app. Called by the
 * agent to say where something is, and in an explanation that goes over the screen.
 *
 * @returns 0 when all were shown, 1 when at least one was not, 2 for a wrong use, 3 when the HUD is closed, 76 for a message
 *   of the user, 77 when a newer call took its place, 78 when the user has switched the Annotations off, 130 for Stop.
 */
export async function annotate(dw: Dw, args: string[]): Promise<number> {
  if (args.length === 1 && args[0] === '--clear') return clearAll(dw)
  stopGate(dw)
  refuseWhenOff(dw, 'dw annotate', 'annotation')
  const asked = await askOf(dw, args)
  if (!asked) {
    dw.err(`${USAGE}\n`)
    return 2
  }
  const parts = scriptParts(asked.text)
  const problems = scriptProblems(parts, asked.shot !== '')
  if (problems.length > 0) {
    dw.err(`dw annotate: nothing was shown:\n${problems.map((one) => `  ${one}\n`).join('')}`)
    return 2
  }
  stopGate(dw)
  const inbox = inboxSize(dw)
  const shot = asked.shot === '' ? undefined : await shotFrame(dw, asked.shot)
  if (!(await ensureHud(dw))) return 3
  markNarration(dw)
  const id = askHud(dw, { text: asked.text, ...placeOf(asked, shot), demonstration: demonstrationOn(dw) })
  if (id === undefined) die('could not write the request of dw annotate')
  // Also when this process is ended: a script that nobody waits for must not begin, nor its rest go on
  const forget = dw.onExit(() => cancelRequest(dw, id))
  journal(dw, `✎ ${parts.length} 個の Annotation：${parts[0]!.lines[0]!}`)
  hiddenNote(dw, 'an Annotation')
  const status = await waitForReceipt(dw, id, parts, asked.waits, inbox)
  forget()
  return status
}

const demonstrationOn = (dw: Dw): string | undefined => dw.call.demonstration || undefined

function placeOf(
  { window }: AnnotateAsk,
  shot: { window: string; picture: AnnotationShot } | undefined,
): { window?: number; shot?: AnnotationShot } {
  const id = shot?.window ?? window
  return {
    ...(id === '' ? {} : { window: Number(id.slice(2)) }),
    ...(shot ? { shot: shot.picture } : {}),
  }
}

/** What the arguments ask for; undefined for a wrong use. */
async function askOf(dw: Dw, args: readonly string[]): Promise<AnnotateAsk | undefined> {
  const asked: AnnotateAsk = { text: '', window: '', shot: '', waits: true }
  const words: string[] = []
  let near = ''
  for (let at = 0; at < args.length; at++) {
    const word = args[at]!
    if (word === '--no-wait') asked.waits = false
    else if (word === '--in') asked.window = args[++at] ?? ''
    else if (word === '--shot') asked.shot = args[++at] ?? ''
    else if (word === '--near') near = args[++at] ?? ''
    else if (word.startsWith('--')) return undefined
    else words.push(word)
  }
  const isPlaced = args.includes('--in') || args.includes('--shot')
  if (args.includes('--near')) {
    if (isPlaced || near === '' || words.length === 0) return undefined
    return { ...asked, text: `@${near}\n${words.join(' ')}` }
  }
  if (words.length !== 1 || (args.includes('--in') && args.includes('--shot'))) return undefined
  if (args.includes('--in') && !isWindowId(asked.window)) return undefined
  if (args.includes('--shot') && asked.shot === '') return undefined
  return { ...asked, text: await readScript(words[0]!) }
}

async function readScript(source: string): Promise<string> {
  if (source === '-') {
    const bytes = await readStandardInput()
    return bytes === undefined
      ? die('dw annotate: the standard input could not be read')
      : bytes.toString('utf8')
  }
  if (!isFile(source)) die(`no such file: ${source}`)
  let text: string | undefined
  works(() => (text = readFileSync(source, 'utf8')))
  return text ?? die(`${source} could not be read`)
}

/** `dw annotate --clear`: takes them away. With no HUD there are none. */
async function clearAll(dw: Dw): Promise<number> {
  if (!hudAlive(dw)) return 0
  const id = askHud(dw, { text: '' })
  if (id === undefined) die('could not write the request of dw annotate')
  for (let look = 0; look < 40; look++) {
    if (readReceipt(dw, id)) {
      dropReceipt(dw, id)
      return 0
    }
    await dw.sleep(LOOK_MS)
  }
  dw.err('dw annotate: the HUD did not answer\n')
  return 3
}

/** Waits until the last words were read, or with `--no-wait` until the first ones began. */
async function waitForReceipt(
  dw: Dw,
  id: string,
  parts: readonly ScriptPart[],
  waits: boolean,
  inbox: number,
): Promise<number> {
  const patience = SILENCE_MS + Math.max(...parts.map(readingTime))
  let heard = ''
  let heardAt = dw.now()
  let renewedAt = dw.now()
  let isTimed = false
  let offSince: number | undefined
  while (true) {
    // Looked at before the receipt: the words that were up as the user wrote are in it, also ones that came up right then
    // (issue 399). A message that comes later is seen at the next look
    const hasMessage = inboxSize(dw) > inbox
    const receipt = readReceipt(dw, id)
    // The first words are on the screen: what the user waited for since the request, or since 次へ (issue 354)
    if (receipt && receipt.drawn > 0 && !isTimed) {
      isTimed = true
      timingMark(dw, 'dw.annotate')
    }
    const said = JSON.stringify(receipt)
    // The time that a Side question takes does not count
    if (said !== heard || receipt?.state === 'waiting') [heard, heardAt] = [said, dw.now()]
    const status = receipt && statusOf(dw, receipt, waits, parts.length)
    if (status !== undefined) {
      if (receipt?.state !== 'writing') dropReceipt(dw, id)
      return status
    }
    // Read after the receipt, which may have said just before the press that all of them were read
    if (surfaceOn(dw, 'annotation')) offSince = undefined
    else if (dw.now() - (offSince ??= dw.now()) >= LAST_WORD_MS) {
      cancelRequest(dw, id)
      return switchedOff(dw, receipt?.drawn ?? 0, parts.length)
    }
    stopGate(dw)
    if (hasMessage) {
      cancelRequest(dw, id)
      dw.err(
        `✍️ the user sent a message in the HUD after ${receipt?.drawn ?? 0} of ${parts.length} Annotations: read it before you go on\n`,
      )
      return 76
    }
    if (!hudAlive(dw) || dw.now() - heardAt > patience) {
      cancelRequest(dw, id)
      dw.err('dw annotate: the HUD is closed or does not answer\n')
      return 3
    }
    if (dw.now() - renewedAt >= RENEW_MS) {
      renewedAt = dw.now()
      renewDemonstration(dw)
    }
    await dw.sleep(LOOK_MS)
  }
}

/** Keeps the demonstration this call belongs to alive. One that ended, or another one, is left as it is. */
function renewDemonstration(dw: Dw): void {
  const request = path.join(dw.paths.bridge, 'demonstration')
  if (dw.call.demonstration !== '' && firstLine(request) === dw.call.demonstration) touchExisting(request)
}

/** Says that the user switched the Annotations off while they were shown, and how many had begun. */
function switchedOff(dw: Dw, drawn: number, all: number): number {
  const shown = `${drawn} of ${all} Annotations were shown`
  dw.err(`${offLine(dw, 'dw annotate', ['annotation'], shown)}\n`)
  return SURFACE_OFF
}

/**
 * The status a receipt ends the command with; undefined while there is more to wait for.
 *
 * @param all - How many Annotations the script has.
 */
function statusOf(dw: Dw, receipt: AnnotateReceipt, waits: boolean, all: number): number | undefined {
  const { state, why, missing, drawn } = receipt
  if (state === 'ended') {
    return (
      match(why)
        .with('stop', () => {
          stopGate(dw)
          return 130
        })
        .with('replaced', () => {
          dw.err('⏭ superseded: a newer dw annotate took the place of this one\n')
          return 77
        })
        // Without a wait the first one is all that was asked for
        .with('off', () => (!waits && drawn > 0 ? 0 : switchedOff(dw, drawn, all)))
        .with('hidden', () => {
          dw.err('dw annotate: the user has hidden the HUD: nothing is shown until they bring it back\n')
          return 1
        })
        .otherwise(() => {
          dw.err('dw annotate: the Annotations were taken away before the last one was read\n')
          return 1
        })
    )
  }
  if (state !== 'done' && (waits || drawn + missing.length === 0)) return undefined
  if (missing.length === 0) return 0
  dw.err(
    `dw annotate: ${missing.length} not shown:\n${missing.map((one) => `  ${missingLine(dw, one)}\n`).join('')}`,
  )
  return 1
}

function missingLine(dw: Dw, { line, why, near }: MissingTarget): string {
  const reason = match(why)
    .when(
      () => PAGE_BLOCK.test(line) && !surfaceOn(dw, 'explainer'),
      () => "the Explainer is OFF in the user's settings: name a place in an app, or none",
    )
    .with('notFound', () => 'not found')
    .with('asleep', () => 'its app does not say yet what is on its page: try again in a few seconds')
    .when(
      (one) => one === 'outOfView' && RECTANGLE.test(line),
      () => 'it lies outside the display, or under the menu bar, the Status bar or the Dock',
    )
    .with('outOfView', () =>
      dw.call.demonstration === ''
        ? 'out of view, and outside a demonstration no other app is scrolled'
        : 'out of view, and it could not be scrolled there',
    )
    .with('noPlace', () => 'no free place for its words beside it')
    .with('covered', () => 'another window or a surface of the HUD lies over it')
    .with('gone', () => 'it left the screen before its words were written')
    .otherwise(() => why)
  const names = near.length === 0 ? '' : `. Names like it: ${near.map((name) => `@"${name}"`).join(', ')}`
  return `${line === '' ? 'words without a target' : line}: ${reason}${names}`
}
