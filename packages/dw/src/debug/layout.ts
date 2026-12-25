import { mkdirSync, writeFileSync } from 'node:fs'
import path from 'node:path'

import type { Dw, Frame } from '../dw.ts'
import { die } from '../exit.ts'
import { markAction } from '../narration/status.ts'
import { writes } from '../os/files.ts'
import { objectOf, textOf } from '../os/json.ts'
import { gate, yieldToUser } from '../session/gate.ts'
import { layoutRoom, NotPlaced, placeWindow, primaryDisplay, topOf, type Room } from '../windows/place.ts'
import { dockRoom } from '../windows/stage.ts'
import { runDebug } from './program.ts'
import { debugFile } from './state.ts'

const USAGE =
  'usage: dw debug layout <browser w-ID> <ide w-ID> [<ide w-ID>...] [--browser PERCENT] [--note PERCENT]'

/** The frames that packages/debug computed for the screen. */
interface DebugFrames {
  browser: Frame
  ide: Frame
  /** What the command prints */
  line: string
}

/**
 * `dw debug layout <browser w-ID> <ide w-ID>…`: the Debug browser on the left, the IDE's windows on the right, and under the
 * browser a free strip where dw debug show puts the Note.
 *
 * Like dw stage: under the Status bar in Default Layout, above the Dock. The Note's place (layout.json) is kept only for
 * windows that took their frames: after one that kept a size of its own, or a user who took the Mac back in the middle, the
 * place of the layout before stays.
 */
export async function layout(dw: Dw, args: string[]): Promise<number> {
  const { browser, ides, percents } = layoutAsk(args)
  await gate(dw)
  const { width, height } = await primaryDisplay(dw)
  const room = layoutRoom(dw, height)
  const dock = room?.bottom === undefined ? await dockRoom(dw) : height - room.bottom
  // The same screen plans the frames and, once the windows took them, records them
  const numbers = { '--width': width, '--height': height, '--top': topOf(room), '--dock': dock }
  const screen = ['layout', ...Object.entries(numbers).flatMap(([name, value]) => [name, String(value)])]
  const planned = await runDebug(dw, [...screen, ...percents])
  if (planned.status !== 0) return 1
  const frames = framesOf(planned.stdout)
  yieldToUser(dw)
  markAction(dw)
  rememberWindow(dw, browser)
  let isPlaced = await takesFrame(dw, browser, frames.browser, room)
  for (const ide of ides) isPlaced = (await takesFrame(dw, ide, frames.ide, room)) && isPlaced
  if (isPlaced) {
    const recorded = await runDebug(dw, [...screen, ...percents, '--record'], { stdout: 'inherit' })
    if (recorded.status !== 0) return 1
  }
  dw.out(`${frames.line}\n`)
  // 1: a window kept a size of its own, which was said: the Note's strip may be covered
  return isPlaced ? 0 : 1
}

function layoutAsk(args: readonly string[]): { browser: string; ides: string[]; percents: string[] } {
  const windows: string[] = []
  const percents: string[] = []
  for (let at = 0; at < args.length; at++) {
    const word = args[at]!
    if (word === '--browser' || word === '--note') {
      percents.push(word, args[++at] || die(`${word} needs a percent`))
    } else windows.push(word)
  }
  const [browser, ...ides] = windows
  if (!browser || ides.length === 0) die(USAGE)
  return { browser, ides, percents }
}

/** Keeps the window that the page is debugged in: dw debug show takes its picture. */
function rememberWindow(dw: Dw, window: string): void {
  const file = debugFile(dw, 'browser-window')
  writes(file, dw.err, () => {
    mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 })
    writeFileSync(file, `${window}\n`, { mode: 0o600 })
  })
}

/** Places one window. False, with the reason said, when its app did not take the frame: the next window still gets its. */
async function takesFrame(dw: Dw, id: string, frame: Frame, room: Room | undefined): Promise<boolean> {
  try {
    await placeWindow(dw, id, frame, room, { match: 'exact', command: 'debug layout' })
    return true
  } catch (error) {
    if (!(error instanceof NotPlaced)) throw error
    dw.err(`${error.message}\n`)
    return false
  }
}

function framesOf(json: string): DebugFrames {
  const { browser, ide, line } = objectOf(JSON.parse(json)) ?? {}
  const frames = { browser: frameIn(browser), ide: frameIn(ide) }
  if (!frames.browser || !frames.ide) return die('dw debug layout: packages/debug gave no frames')
  return { browser: frames.browser, ide: frames.ide, line: textOf(line) }
}

/** A frame as packages/debug writes one: `[x, y, width, height]`. */
function frameIn(value: unknown): Frame | undefined {
  if (!Array.isArray(value) || !value.every((one) => typeof one === 'number')) return undefined
  const [x, y, width, height] = value
  return x === undefined || y === undefined || width === undefined || height === undefined
    ? undefined
    : { x, y, width, height }
}
