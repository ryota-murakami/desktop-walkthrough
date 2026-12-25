import { renameSync, writeFileSync } from 'node:fs'
import path from 'node:path'

import type { Dw, Frame } from '../dw.ts'
import { die } from '../exit.ts'
import { remove, works } from '../os/files.ts'
import { markAction } from '../narration/status.ts'
import { yieldToUser } from '../session/gate.ts'
import {
  isMeasured,
  layoutIsOnOtherDisplay,
  layoutRoom,
  placeWindow,
  primaryDisplay,
  sameRoom,
  topOf,
} from './place.ts'

/** The strip under the app's window that a Status bar out of Default Layout takes. */
const BAR_STRIP = 68

/** Where `placeStage` put the two, in points from the top-left corner. */
export interface Stage {
  app: Frame
  explainer: Frame
  /** Where the Status bar is, in the words of dw stage */
  bar: string
}

/**
 * Arranges the screen for a walkthrough that explains as it goes: the app's window on the left, the Explainer on the
 * right, and nothing over anything.
 *
 * Out of Default Layout the Status bar goes into a strip under the app. In Default Layout on the primary display the two
 * start under it and reach down to the Dock, and it stays where it is (issue 14); in Default Layout on another display it
 * stays there (issue 22). The HUD moves the Explainer at its next look at place.json. Called by dw stage, and by dw act
 * with the Explainer on the right.
 *
 * @param percent - The Explainer's width in percent of the screen.
 */
export async function placeStage(dw: Dw, window: string, percent: number): Promise<Stage> {
  const { width, height } = await primaryDisplay(dw)
  const room = layoutRoom(dw, height)
  const top = topOf(room)
  const elsewhere = room === undefined && layoutIsOnOtherDisplay(dw)
  const keepsBar = room !== undefined || elsewhere
  const strip = keepsBar ? 0 : BAR_STRIP
  // A Dock that stays on screen at the bottom takes the strip the bar would use: both sit above it
  const dock = room?.bottom === undefined ? await dockRoom(dw) : height - room.bottom
  const explainerWidth = Math.floor((width * percent) / 100)
  const appWidth = width - explainerWidth
  yieldToUser(dw)
  markAction(dw)
  const app = { x: 0, y: top, width: appWidth, height: height - top - strip - dock }
  await placeWindow(dw, window, app, room)
  yieldToUser(dw)
  const explainer = { x: appWidth, y: top, width: explainerWidth, height: height - top - dock }
  // The HUD counts from the bottom-left corner
  const request = {
    ...(keepsBar ? {} : { bar: [6, dock + 4, appWidth - 12] }),
    explain: [explainer.x, dock, explainer.width, explainer.height],
  }
  const file = path.join(dw.paths.home, 'place.json')
  const part = `${file}.part`
  if (!works(() => writeFileSync(part, `${JSON.stringify(request, null, 2)}\n`)))
    die('cannot prepare the Explainer placement')
  // The bar can have moved since the window was placed, and the Explainer's frame goes with the window's
  if (isMeasured(room) && !sameRoom(layoutRoom(dw), room)) {
    works(() => remove(part))
    die(`Default Layout changed while placing ${window}`)
  }
  if (!works(() => renameSync(part, file))) die('cannot publish the Explainer placement')
  const bar = elsewhere
    ? 'status bar on another display'
    : `status bar under the ${room === undefined ? 'app' : 'menu bar'}`
  return { app, explainer, bar }
}

/**
 * The room, in points, that a Dock which stays on screen at the bottom takes: its tiles and 20 points. 0 for a Dock that
 * hides itself or stands at a side.
 *
 * Called where the HUD has not measured the Dock: by `placeStage` and by dw debug layout.
 */
export async function dockRoom(dw: Dw): Promise<number> {
  const setting = async (name: string): Promise<string | undefined> => {
    const { status, stdout } = await dw.run('defaults', ['read', 'com.apple.dock', name], {
      stderr: 'ignore',
    })
    return status === 0 ? stdout.trim() : undefined
  }
  if ((await setting('autohide')) === '1') return 0
  if (((await setting('orientation')) ?? 'bottom') !== 'bottom') return 0
  // Stored with a fraction (35.4); 64 is macOS's own size, for a Dock nobody has resized
  const tiles = (await setting('tilesize')) ?? ''
  const size = /^(?:[0-9]+\.?[0-9]*|\.[0-9]+)$/.test(tiles) ? Math.round(Number(tiles)) : 64
  return size + 20
}
