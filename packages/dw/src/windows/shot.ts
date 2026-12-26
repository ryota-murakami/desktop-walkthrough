import { chmodSync, mkdirSync, mkdtempSync, rmdirSync, rmSync, writeFileSync } from 'node:fs'
import path from 'node:path'

import type { Dw, Frame } from '../dw.ts'
import { die } from '../exit.ts'
import { fileSize, isFile, isThere, readJson, readPlain, remove, works } from '../os/files.ts'
import { yieldToUser } from '../session/gate.ts'
import { bridgeWord } from '../session/state.ts'
import { stopGate } from '../session/stop.ts'
import { frameOf, isWindowId, listWindows } from './list.ts'

/** The longer side of a picture, in pixels: more is lost on the agent. */
const LONGEST_SIDE = 1300

/** A window on screen, with everything known that a picture of it or a click into it needs. */
export interface ShownWindow {
  id: string
  pid: number
  bounds: Frame
  focused: boolean
}

/** Pixels across and down. */
interface PictureSize {
  width: number
  height: number
}

/**
 * The window as it is on screen now; undefined when it is not, or when agent-desktop leaves out anything about it.
 *
 * The capture and the click compare what this gives. A missing origin is no zero: a click would go elsewhere.
 *
 * @param which - `focused` takes an app's name too, and only its window that has the focus.
 */
export async function shownWindow(
  dw: Dw,
  target: string,
  which: 'named' | 'focused' = 'named',
): Promise<ShownWindow | undefined> {
  for (const { id, app, pid, visible, focused, frame } of (await listWindows(dw)) ?? []) {
    const isTarget =
      which === 'focused' ? focused === true && (id === target || app === target) : id === target
    if (!isTarget || visible !== true || focused === undefined || !isWindowId(id)) continue
    if (pid === undefined || !Number.isInteger(pid) || pid <= 0) continue
    if (frame && frame.width > 0 && frame.height > 0) return { id, pid, bounds: frame, focused }
  }
  return undefined
}

/** Whether nothing about a window changed between two looks. */
export function isSameWindow(one: ShownWindow, other: ShownWindow | undefined): boolean {
  return (
    other !== undefined &&
    one.id === other.id &&
    one.pid === other.pid &&
    one.focused === other.focused &&
    one.bounds.x === other.bounds.x &&
    one.bounds.y === other.bounds.y &&
    isSameSize(one.bounds, other.bounds)
  )
}

const isSameSize = (one: PictureSize, other: PictureSize): boolean =>
  one.width === other.width && one.height === other.height

/**
 * `dw shot <w-ID>`: prints the path of a picture of the window without its shadow, at most 1300 pixels long.
 *
 * What the window was is kept beside it in a .json, which dw click-xy --shot measures on. The pictures are the user's
 * alone, stay while the walkthrough runs and go with it (`clearShots`), so none is taken outside one (issue 262).
 */
export async function shot(dw: Dw, args: string[]): Promise<number> {
  const [id = ''] = args
  if (!isWindowId(id) || args.length !== 1) die('usage: dw shot <w-ID>')
  stopGate(dw)
  const window = await shownWindow(dw, id)
  if (!window) die(`${id} is not on screen`)
  const generation = bridgeWord(dw, 'watch.gen')
  if (generation === '') die(`no walkthrough runs: nobody would take the picture of ${id} away again`)
  const shots = path.join(dw.paths.home, 'shots')
  let folder = ''
  const made = works(() => {
    mkdirSync(shots, { recursive: true, mode: 0o700 })
    folder = mkdtempSync(`${shots}/`)
  })
  if (!made) die('cannot make the shot folder')
  const png = path.join(folder, 'window.png')
  const keep = dw.onExit(() => {
    works(() => remove(png, `${png}.json`))
    // Both only when they are empty: another picture may lie beside this one
    works(() => rmdirSync(folder))
    works(() => rmdirSync(shots))
  })
  const capture = await dw.run('screencapture', ['-x', '-o', '-l', id.slice(2), png], { stdout: 'inherit' })
  if (capture.status !== 0 || fileSize(png) === 0) die(`could not capture ${id}`)
  works(() => chmodSync(png, 0o600))
  if (!isSameWindow(window, await shownWindow(dw, id))) die(`${id} changed during capture: take another shot`)
  let size = pictureSize(png)
  if (!size) die(`cannot read ${png}`)
  if (Math.max(size.width, size.height) > LONGEST_SIDE) {
    const { status } = await dw.run('sips', ['-Z', String(LONGEST_SIDE), png], { stdout: 'ignore' })
    if (status !== 0) die(`cannot scale ${png}`)
    // Read again: sips rounds the shorter side
    size = pictureSize(png)
    if (!size) die('cannot read the resized shot')
  }
  const { x, y, width, height } = window.bounds
  const kept = {
    bounds: { height, width, x, y },
    id: window.id,
    is_focused: window.focused,
    pid: window.pid,
    pixels: [size.width, size.height],
  }
  if (!works(() => writeFileSync(`${png}.json`, `${JSON.stringify(kept)}\n`, { mode: 0o600 })))
    die('cannot save the shot dimensions')
  // A dw end meanwhile removes the generation and then the pictures: one that came after that goes here
  if (bridgeWord(dw, 'watch.gen') !== generation) die('the walkthrough ended meanwhile: no picture is kept')
  keep()
  dw.out(`${png}\n`)
  return 0
}

/**
 * Takes the pictures of dw shot away. False, and said, when one stays: it shows a window of the user's (issue 262).
 *
 * Called at the end of the walkthrough, after its generation is gone, and at the next start when it did not come to its
 * end.
 */
export function clearShots(dw: Dw): boolean {
  const shots = path.join(dw.paths.home, 'shots')
  works(() => rmSync(shots, { recursive: true, force: true }))
  if (!isThere(shots)) return true
  dw.err(
    `dw: cannot remove ${shots}, which holds pictures of windows. Unlock the files or restore permission to remove them, then run dw end again\n`,
  )
  return false
}

/** The pixels of a PNG, out of its header; undefined when the file is none. */
function pictureSize(file: string): PictureSize | undefined {
  const found = readPlain(file)
  if (found.kind !== 'read') return undefined
  const { bytes } = found
  if (
    bytes.length < 24 ||
    bytes.toString('latin1', 1, 4) !== 'PNG' ||
    bytes.toString('latin1', 12, 16) !== 'IHDR'
  )
    return undefined
  const size = { width: bytes.readUInt32BE(16), height: bytes.readUInt32BE(20) }
  return size.width > 0 && size.height > 0 ? size : undefined
}

/** A pixel of a shot as a point of the screen, and the window it lies in. */
export interface ShotPoint {
  window: ShownWindow
  x: number
  y: number
}

/**
 * Finds the point of the screen that a pixel of a shot shows now, wherever the window has moved since.
 *
 * Only while the window has the focus, its process and its size are the same, and the picture is as dw shot left it.
 * Ends the command otherwise. Called by dw click-xy --shot, before and after the look at the element there.
 */
export async function shotPoint(
  dw: Dw,
  png: string,
  target: string,
  pixel: { x: number; y: number },
): Promise<ShotPoint> {
  if (!isFile(png) || !isFile(`${png}.json`)) die('use the PNG from dw shot (keep its .json beside it)')
  const size = pictureSize(png)
  if (!size) die(`cannot read ${png}`)
  const window = await shownWindow(dw, target)
  if (!window) {
    yieldToUser(dw)
    die(`${target} is not on screen`)
  }
  const taken = keptShot(readJson(`${png}.json`))
  const fits =
    taken !== undefined &&
    taken.id === window.id &&
    taken.pid === window.pid &&
    window.focused &&
    isSameSize(taken.bounds, window.bounds) &&
    isSameSize(taken.pixels, size) &&
    pixel.x >= 0 &&
    pixel.x < size.width &&
    pixel.y >= 0 &&
    pixel.y < size.height
  if (!fits) {
    // A focus that the user took by typing comes before the advice to take the shot again
    yieldToUser(dw)
    die(`refused: point outside the shot, or image, focus or window changed. Run dw shot ${target} again`)
  }
  const { bounds } = window
  return {
    window,
    x: Math.floor(bounds.x + (pixel.x * bounds.width) / size.width),
    y: Math.floor(bounds.y + (pixel.y * bounds.height) / size.height),
  }
}

/**
 * The window of a picture and where its pixels are on the screen now, whether or not the window has the focus.
 *
 * Only while the window has the same process and size, and the picture is as dw shot left it. Called by dw annotate --shot,
 * which only shows something: a click asks for more ({@link shotPoint}).
 */
export async function shotFrame(
  dw: Dw,
  png: string,
): Promise<{
  window: string
  picture: { width: number; height: number; frame: [number, number, number, number] }
}> {
  if (!isFile(png) || !isFile(`${png}.json`)) die('use the PNG from dw shot (keep its .json beside it)')
  const size = pictureSize(png)
  const taken = keptShot(readJson(`${png}.json`))
  if (!size || !taken) die(`cannot read ${png} or its .json: take another shot`)
  const window = await shownWindow(dw, taken.id)
  if (!window) die(`${taken.id} is not on screen`)
  if (window.pid !== taken.pid || !isSameSize(taken.bounds, window.bounds) || !isSameSize(taken.pixels, size))
    die(`the window or the picture changed. Run dw shot ${taken.id} again`)
  const { x, y, width, height } = window.bounds
  return { window: taken.id, picture: { ...size, frame: [x, y, width, height] } }
}

/** What dw shot kept beside a picture; undefined when anything of it is missing. */
function keptShot(
  value: unknown,
): { id: string; pid: number; bounds: Frame; pixels: PictureSize } | undefined {
  if (typeof value !== 'object' || value === null) return undefined
  const { id, pid, bounds, pixels } = value as Record<string, unknown>
  const frame = frameOf(bounds)
  const [width, height] = Array.isArray(pixels) ? (pixels as unknown[]) : []
  if (typeof id !== 'string' || typeof pid !== 'number' || !frame) return undefined
  if (typeof width !== 'number' || typeof height !== 'number') return undefined
  return { id, pid, bounds: frame, pixels: { width, height } }
}
