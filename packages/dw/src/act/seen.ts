import path from 'node:path'

import type { Dw, Frame } from '../dw.ts'
import { readWord } from '../os/files.ts'
import { answerOf } from '../windows/desktop.ts'
import { frameOf } from '../windows/list.ts'

/** A place that dw act gave to a window, or to the Explainer. */
export interface Placed {
  /** The window's id, or `explainer` */
  id: string
  frame: Frame
}

/** What the user sees of the windows that dw act placed. */
export interface ScreenSeen {
  /** What is not as asked, in words: the demonstration does not start with one of them */
  wrong: string[]
  /** One of them has another place or size than asked */
  misplaced: boolean
  /** Something lies over one of them, or one is out of view: they have to come forward once more */
  covered: boolean
  /** What the agent has to know all the same, one line each */
  notes: string[]
}

/** A window that lies over another one, as the HUD's program lists it. */
interface Cover {
  id: string
  app: string
  pid: number
  /** 0 for an ordinary window; above it, one that floats over every other */
  layer: number
  /** How much of the other window it covers, in percent */
  share: number
}

/** A window as `StatusHUD --windows-over` answers for it; undefined for one that is not on this desktop. */
type OnScreen = { pid: number; frame: Frame; over: Cover[] } | undefined

/**
 * Looks at the windows that dw act placed: whether each stands in its place, in sight, with nothing of another app over it.
 *
 * What floats of the HUD (its bar, the Mirror, a Note) is the user's and counts for nothing. A dialog of the window's own
 * app, or a window that floats above every other one (a video in a small window), is a note. Undefined when the HUD's
 * program gives no answer. Called by `arrangeScreen`.
 */
export async function screenSeen(
  dw: Dw,
  program: string,
  placed: readonly Placed[],
): Promise<ScreenSeen | undefined> {
  const hud = readWord(path.join(dw.paths.home, 'hud.pid'))
  const targets = placed.map(({ id, frame: { x, y, width, height } }) =>
    id === 'explainer' ? `${hud}:${x},${y},${width},${height}` : id,
  )
  const { status, stdout } = await dw.run(program, ['--windows-over', ...targets])
  if (status !== 0) return undefined
  const answers = stdout
    .split('\n')
    .filter((line) => line.trim() !== '')
    .map(answerOf)
  const seen: ScreenSeen = { wrong: [], misplaced: false, covered: false, notes: [] }
  for (const [at, asked] of placed.entries()) {
    const answer = answers[at]
    if (!answer) return undefined
    judge(asked, onScreen(answer), Number(hud), seen)
  }
  return seen
}

const ordinary = ({ layer }: Cover): boolean => layer === 0

/** Adds to SEEN what is wrong with one window, and the notes about it. */
function judge({ id, frame }: Placed, window: OnScreen, hud: number, seen: ScreenSeen): void {
  const name = id === 'explainer' ? 'the Explainer' : id
  if (!window) {
    seen.wrong.push(`${name} did not come to its place on this desktop`)
    seen.covered = true
    return
  }
  // The dialogs of its own app may cover less than half of it, all of them together
  const ofItsApp = ({ pid }: Cover): boolean => pid === window.pid
  let dialogs = 0
  for (const one of window.over) if (ofItsApp(one) && ordinary(one)) dialogs += one.share
  const isDialog = (one: Cover): boolean => ofItsApp(one) && dialogs < 50
  const nameOf = (one: Cover): string => (one.pid === hud ? 'the Explainer' : `${one.app} ${one.id}`)
  const over = window.over.filter((one) => one.pid !== hud || ordinary(one))
  const inTheWay = over.filter((one) => ordinary(one) && !isDialog(one)).map(nameOf)
  if (over.some(ordinary)) seen.covered = true
  if (!stands(window.frame, frame)) {
    seen.misplaced = true
    seen.wrong.push(
      `${name} is ${inWords(floored(window.frame))}, not ${inWords(frame)}: the app did not take that place and size`,
    )
  } else if (inTheWay.length > 0) seen.wrong.push(`${inTheWay.join(', ')} lies over ${name}`)
  for (const one of over) {
    // A tooltip, or the address that a page shows at its foot, is no news
    if ((isDialog(one) && one.share >= 5) || one.layer > 0)
      seen.notes.push(`note: ${nameOf(one)} lies over ${one.share}% of ${name} and stays there`)
  }
}

const stands = (seen: Frame, asked: Frame): boolean =>
  Math.abs(seen.x - asked.x) <= 2 &&
  Math.abs(seen.y - asked.y) <= 2 &&
  Math.abs(seen.width - asked.width) <= 12 &&
  Math.abs(seen.height - asked.height) <= 24

const inWords = ({ x, y, width, height }: Frame): string => `${width}x${height} at ${x},${y}`

const floored = ({ x, y, width, height }: Frame): Frame => ({
  x: Math.floor(x),
  y: Math.floor(y),
  width: Math.floor(width),
  height: Math.floor(height),
})

function onScreen(answer: Record<string, unknown>): OnScreen {
  const { onScreen: isShown, pid, over } = answer
  const frame = frameOf(answer)
  if (isShown !== true || !frame) return undefined
  return {
    pid: Number(pid),
    frame,
    over: Array.isArray(over) ? over.map(coverOf).filter((one) => one !== undefined) : [],
  }
}

function coverOf(value: unknown): Cover | undefined {
  if (typeof value !== 'object' || value === null) return undefined
  const { id, app, pid, layer, share } = value as Record<string, unknown>
  return { id: String(id), app: String(app), pid: Number(pid), layer: Number(layer), share: Number(share) }
}
