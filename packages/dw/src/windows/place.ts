import path from 'node:path'

import type { Dw, Frame } from '../dw.ts'
import { die, Exit } from '../exit.ts'
import { firstLine, readText } from '../os/files.ts'
import { isAlive } from '../os/process.ts'
import { markAction } from '../narration/status.ts'
import { yieldToUser } from '../session/gate.ts'
import type { RunResult } from '../os/run.ts'
import { withInput } from '../session/inputLock.ts'
import { answerOf, desktop } from './desktop.ts'
import { frameOf, isWindowId, listWindows } from './list.ts'

/** Where windows begin without a Status bar over them: under the menu bar. */
const UNDER_MENU_BAR = 33

/** The free part of the display as the HUD measured it, while its Status bar is in Default Layout. */
export interface Room {
  /** The lower edge of the Status bar */
  top: number
  /** The upper edge of the Dock; undefined when this HUD did not measure it */
  bottom?: number
  width?: number
  height?: number
}

/** The Default Layout that the running HUD wrote into layout.json, once its shape is checked. */
interface Layout {
  primary: boolean
  room: Room
}

/**
 * The layout of the HUD that runs; undefined when there is none, it is another HUD's or its numbers are odd.
 *
 * layout.json is never opened without a live HUD: the file of one that is gone says nothing.
 */
function layoutOf(dw: Dw): Layout | undefined {
  const pid = firstLine(path.join(dw.paths.home, 'hud.pid'))
  if (!/^[0-9]+$/.test(pid) || !isAlive(pid)) return undefined
  const text = readText(path.join(dw.paths.home, 'layout.json')) ?? ''
  // The HUD writes whole points: 48.0 is not its number, though JavaScript reads one
  const value = /"(?:top|bottom)"\s*:\s*-?[0-9]+[.eE]/.test(text) ? undefined : answerOf(text)
  if (value === undefined) return undefined
  const { top, bottom, primary, screen } = value
  if (String(value['pid']) !== pid || typeof primary !== 'boolean' || !isPoints(top)) return undefined
  if (!Array.isArray(screen)) return { primary, room: { top } }
  const [x, y, width, height] = screen as unknown[]
  if (screen.length !== 4 || typeof height !== 'number' || top >= height) return undefined
  const whole =
    x === 0 &&
    y === 0 &&
    isPoints(bottom) &&
    bottom > top &&
    bottom <= height &&
    isSize(width) &&
    isSize(height)
  return { primary, room: whole ? { top, bottom, width, height } : { top } }
}

const isPoints = (value: unknown): value is number =>
  typeof value === 'number' && Number.isInteger(value) && value >= 0 && value < 100_000
const isSize = (value: unknown): value is number => isPoints(value) && value > 0

/**
 * The room the HUD leaves on the primary display: under its Status bar while that is in Default Layout, else undefined.
 *
 * Why: in Default Layout the bar lies under the menu bar, where `dw` put the title bars of the windows (issue 14).
 *
 * @param displayHeight - The height of the display, when the caller has read it: a layout of another height does not count.
 */
export function layoutRoom(dw: Dw, displayHeight?: number): Room | undefined {
  const layout = layoutOf(dw)
  if (!layout?.primary) return undefined
  const { room } = layout
  if (displayHeight === undefined) return room
  if (room.top >= displayHeight) return undefined
  return room.height === undefined || room.height === displayHeight ? room : { top: room.top }
}

/** Where a window begins that `dw` places: under the Status bar in Default Layout, else under the menu bar. */
export function topOf(room: Room | undefined): number {
  return room?.top ?? UNDER_MENU_BAR
}

/** Whether the bar is in Default Layout on another display than the primary one: dw stage then leaves it there. */
export function layoutIsOnOtherDisplay(dw: Dw): boolean {
  return layoutOf(dw)?.primary === false
}

/** Whether the HUD has measured the room under its bar: windows are then placed exactly. */
export function isMeasured(room: Room | undefined): room is Required<Room> {
  return room?.bottom !== undefined && room.width !== undefined && room.height !== undefined
}

/**
 * An app did not take the frame that it was given.
 *
 * It ends the call like any Exit. dw debug layout catches it: its other windows are still placed.
 */
export class NotPlaced extends Exit {}

/** How `placeWindow` judges and explains a frame. */
export interface PlaceOptions {
  /** `layout` allows an app's own steps of size; `exact` holds the frame to 2 points (the Debug browser and its Note). */
  match?: 'layout' | 'exact'
  /** The command that a message about the frame begins with. */
  command?: string
  /** The Dock's edge, for a window that is only fitted: it may move up to stay over it. */
  fitBottom?: number
}

/**
 * Moves a window to a frame and looks that it got there. Ends the command (`NotPlaced`) when it did not after three tries.
 *
 * It is made smaller before it moves: AppKit can refuse to shrink a window once a move put its lower edge behind the Dock.
 * The user can turn Default Layout off between any two calls, which ends the command. Called by `fitWindow`, dw layout,
 * dw stage, dw act and dw debug layout.
 *
 * @param room - The room that the frame was computed from; read again at each step.
 */
export async function placeWindow(
  dw: Dw,
  id: string,
  frame: Frame,
  room: Room | undefined,
  options: PlaceOptions = {},
): Promise<void> {
  const { match = 'layout', command = 'layout', fitBottom } = options
  const measured = isMeasured(room)
  const fitHint =
    fitBottom === undefined
      ? ''
      : '. Leave full screen or choose Layout > 解除（前の配置に戻す）, then retry.'
  const moveHint = fitBottom === undefined ? ` (on another desktop? run: dw front ${id})` : fitHint
  dw.call.placed.set(id, frame)
  const noRoom = `no room for ${id} between the Status bar and the Dock${fitHint}`
  if (measured && frame.height <= 0) die(noRoom)
  const checkLayout = (): void => {
    if (measured && !sameRoom(layoutRoom(dw), room)) die(`Default Layout changed while placing ${id}`)
  }
  const size = [
    'resize-window',
    '--window-id',
    id,
    '--width',
    String(frame.width),
    '--height',
    String(frame.height),
  ]
  const quiet = { stdout: 'ignore', stderr: 'ignore' } as const
  const resize = (): Promise<RunResult> => withInput(dw, () => desktop(dw, size, quiet))
  // Fitting prefers the old lower edge and allows a window's own least height down to the Dock
  const limit = fitBottom ?? frame.y + frame.height
  let { y } = frame
  let grows = false
  let seen: Frame | undefined
  for (let attempt = 1; attempt <= 3; attempt++) {
    checkLayout()
    yieldToUser(dw)
    if (measured) {
      await resize()
      let read: number | undefined = y
      if (fitBottom !== undefined && frame.y > room.top) read = await upperEdge(dw, id, frame.y, fitBottom)
      checkLayout()
      yieldToUser(dw)
      if (read === undefined) die(`cannot read the frame of ${id}`)
      y = read
      if (y < room.top) die(noRoom)
    }
    // In its place already, and only too short a moment ago
    if (!grows) {
      const place = ['move-window', '--window-id', id, '--x', String(frame.x), '--y', String(y)]
      const move = await withInput(dw, () => desktop(dw, place, quiet))
      if (move.status !== 0) die(`cannot move ${id}${moveHint}`)
    }
    if (!measured) {
      yieldToUser(dw)
      await resize()
      if (match === 'layout') return
    }
    const windows = await listWindows(dw, { short: true, of: id })
    const found = windows?.filter((one) => one.id === id && (!measured || one.visible === true)) ?? []
    seen = found.length === 1 && found[0]!.frame && isShown(found[0]!.frame) ? found[0]!.frame : undefined
    yieldToUser(dw)
    if (seen && isPlaced(seen, { ...frame, y }, match, measured ? limit : undefined)) {
      checkLayout()
      return
    }
    // In its place with another size: the screen's lower edge held it before the move, and it can grow at once
    grows =
      attempt === 1 &&
      fitBottom === undefined &&
      seen !== undefined &&
      Math.floor(seen.x) === frame.x &&
      Math.floor(seen.y) === y
    if (!grows && attempt < 3) await dw.sleep(300)
  }
  if (!seen) throw new NotPlaced(1, `dw: cannot read the frame of ${id}`)
  throw new NotPlaced(
    1,
    `${command}: ${id} is ${Math.floor(seen.width)}x${Math.floor(seen.height)} at ${Math.floor(seen.x)},${Math.floor(seen.y)}, not ${frame.width}x${frame.height} at ${frame.x},${y}: the app did not take that place and size${fitHint}`,
  )
}

const isShown = (frame: Frame): boolean => frame.width > 0 && frame.height > 0

/** Whether the room is still the one a frame was computed from. The user can move the bar at any time. */
export const sameRoom = (one: Room | undefined, other: Room): boolean =>
  one?.top === other.top &&
  one.bottom === other.bottom &&
  one.width === other.width &&
  one.height === other.height

const near = (one: number, other: number, by: number): boolean => Math.abs(one - other) <= by

function isPlaced(seen: Frame, want: Frame, match: 'layout' | 'exact', limit: number | undefined): boolean {
  if (!near(seen.x, want.x, 2) || !near(seen.y, want.y, 2)) return false
  if (limit !== undefined && (seen.y < want.y || seen.y + seen.height > limit)) return false
  return match === 'layout'
    ? near(seen.width, want.width, 12) && seen.height >= want.height - 24
    : near(seen.width, want.width, 2) && near(seen.height, want.height, 2)
}

/** Where a window that was made smaller has to begin to stay over the Dock, no lower than it was asked for. */
async function upperEdge(dw: Dw, id: string, asked: number, bottom: number): Promise<number | undefined> {
  const windows = (await listWindows(dw, { short: true, of: id }))?.filter((one) => one.id === id) ?? []
  const [window] = windows
  if (windows.length !== 1 || window?.visible !== true || !window.frame || window.frame.height <= 0)
    return undefined
  return Math.min(asked, Math.floor(bottom - window.frame.height))
}

/**
 * Moves the one window that a demonstration shows out from under the Status bar and the Dock, and leaves any other alone.
 *
 * Without a measured layout, on another display, or in its room already, the window stays as it is. Called after a window
 * came to the front, by dw front, dw term, dw code and dw debug attach.
 *
 * @param target - A window id, or with `focused` an app's name too: then only its focused window counts.
 */
export async function fitWindow(dw: Dw, target: string, which: 'named' | 'focused' = 'named'): Promise<void> {
  const room = layoutRoom(dw)
  if (!isMeasured(room)) return
  const windows = await listWindows(dw, { short: true })
  const found = windows?.filter((one) =>
    which === 'focused' ? one.focused && (one.id === target || one.app === target) : one.id === target,
  )
  yieldToUser(dw)
  const cannotRead = `cannot read the frame of ${target}`
  if (!found) die(cannotRead)
  if (found.length !== 1) die(`cannot locate ${target} for Default Layout`)
  const [window] = found
  if (window!.visible === false) return
  const { id, frame, visible } = window!
  if (visible !== true || !isWindowId(id) || !frame || frame.width < 1 || frame.height <= 0) die(cannotRead)
  const middle = frame.x + frame.width / 2
  const elsewhere = middle < 0 || middle >= room.width || frame.y < 0 || frame.y >= room.height
  if (elsewhere || (frame.y >= room.top && frame.y + frame.height <= room.bottom)) return
  const y = Math.ceil(Math.max(frame.y, room.top))
  const end = Math.floor(Math.min(frame.y + frame.height, room.bottom))
  const fitted = { x: Math.floor(frame.x), y, width: Math.floor(frame.width), height: end - y }
  await placeWindow(dw, id, fitted, room, { fitBottom: room.bottom })
}

/** The size of the primary display in points. Ends the command when agent-desktop does not say it. */
export async function primaryDisplay(dw: Dw): Promise<{ width: number; height: number }> {
  const { stdout } = await desktop(dw, ['list-displays'], { stderr: 'ignore' })
  const displays = answerOf(stdout)?.['data']
  const primary: unknown = Array.isArray(displays)
    ? displays.find((one) => typeof one === 'object' && one !== null && one.is_primary)
    : undefined
  const bounds = frameOf({ x: 0, y: 0, ...(primary as { bounds?: object } | undefined)?.bounds })
  if (!bounds) die('could not read the display size')
  return { width: Math.floor(bounds.width), height: Math.floor(bounds.height) }
}

/**
 * Places windows side by side, each as wide as its share of the primary display. Gives that width in points.
 *
 * Called by dw layout and by dw act.
 */
export async function tileWindows(dw: Dw, ids: readonly string[]): Promise<number> {
  const display = await primaryDisplay(dw)
  const room = layoutRoom(dw, display.height)
  const y = topOf(room)
  yieldToUser(dw)
  markAction(dw)
  const width = Math.floor(display.width / ids.length)
  const height = (room?.bottom ?? display.height) - y
  for (const [at, id] of ids.entries()) await placeWindow(dw, id, { x: at * width, y, width, height }, room)
  return width
}
