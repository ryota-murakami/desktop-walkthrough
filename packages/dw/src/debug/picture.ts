import { copyFileSync, mkdirSync } from 'node:fs'
import path from 'node:path'

import type { Dw } from '../dw.ts'
import { folderTime } from '../os/clock.ts'
import { fileSize, readBody, remove, works } from '../os/files.ts'
import { recordDir } from '../record/store.ts'
import { isWindowId, listWindows, type DesktopWindow } from '../windows/list.ts'
import { browserRuns, chromeOfIde, recordedBrowser, windowOfProcess } from './browser.ts'
import { debugFile, sessionRecords } from './state.ts'

/**
 * Takes the picture of the browser as it looks at a Pause, for the page. Gives its file name; undefined, with the reason
 * said, when there is no picture.
 *
 * It is kept in the Record's images/, and copied to where the HUD reads pictures. The window itself is pictured, by its id:
 * a rectangle of the screen would hold whatever lies over the browser just then, such as a password manager, and that
 * would go into the Record.
 *
 * @param asked - The window that --shot names, '' for the Debug browser's.
 */
export async function takePicture(
  dw: Dw,
  pause: number,
  session: string,
  asked: string,
): Promise<string | undefined> {
  const none = (why: string): undefined => dw.err(`debug show: no picture (${why})\n`) as undefined
  const window = asked || (await browserWindow(dw, session))
  if (window === undefined) return none('no Debug browser window: name a window with --shot <w-ID>')
  if (!isWindowId(window)) return none(`${window} is no window id`)
  const listed = await windowNow(dw, window)
  if (!listed) return none(`there is no window ${window}`)
  if (listed.visible === false) return none(`window ${window} is not on screen`)
  const name = `pause-${folderTime(dw.now())}-${pause}.png`
  const [shown, kept] = imageFiles(dw, name)
  works(() => mkdirSync(path.dirname(shown), { recursive: true }))
  // Without a Record, or with one that takes no picture, it is only where the HUD reads it
  const canKeep = kept !== undefined && works(() => mkdirSync(path.dirname(kept), { recursive: true }))
  const file = canKeep ? kept : shown
  const { status } = await dw.run('screencapture', ['-x', '-o', '-l', window.slice(2), file], {
    stdout: 'ignore',
    stderr: 'ignore',
  })
  const isTaken = status === 0 && fileSize(file) > 0
  if (isTaken && (file === shown || works(() => copyFileSync(file, shown)))) return name
  dropPicture(dw, name)
  return isTaken ? undefined : none('screencapture failed: allow Screen Recording for the terminal')
}

/** Where a picture lies for the HUD, and in the Record of the walkthrough when it is kept in one. */
function imageFiles(dw: Dw, name: string): [shown: string, kept: string | undefined] {
  const record = recordDir(dw)
  const kept = record === undefined ? undefined : path.join(record, 'images', name)
  return [path.join(dw.paths.explain, 'images', name), kept]
}

/** Removes a picture whose page was never made: it would stay in the Record unseen. */
export function dropPicture(dw: Dw, name: string | undefined): void {
  if (name === undefined) return
  for (const file of imageFiles(dw, name)) if (file !== undefined) works(() => remove(file))
}

const windowNow = async (dw: Dw, id: string): Promise<DesktopWindow | undefined> =>
  (await listWindows(dw, { short: true }))?.find((one) => one.id === id)

/**
 * The window of the session's own browser: the Chrome that its IDE opened for it, as another session's may be the one on
 * record by now, else the Debug browser on record while it runs.
 *
 * The window that dw debug layout was given is the debugged one while it is still that browser's: the browser may have a
 * larger one by now (DevTools on its own, a popup).
 */
async function browserWindow(dw: Dw, session: string): Promise<string | undefined> {
  const record = sessionRecords(dw).get(session)
  const recorded = recordedBrowser(dw)
  let pid: string | undefined
  if (record?.browserProfile) pid = (await chromeOfIde(dw, record))?.pid
  else if (recorded && (await browserRuns(dw, recorded))) pid = recorded.pid
  if (pid === undefined) return undefined
  const laid = readBody(debugFile(dw, 'browser-window'))
  const window = laid === '' ? undefined : await windowNow(dw, laid)
  return window && String(window.pid) === pid ? laid : windowOfProcess(dw, pid)
}
