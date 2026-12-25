import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'

import type { Dw } from '../dw.ts'
import { die } from '../exit.ts'
import { areasWith, type EditorState, type EditorWindow } from './editor.ts'
import type { TwoLooks } from './keyboard.ts'
import { windowOf } from './open.ts'
import type { LinesToMark } from './prepare.ts'

/** Points the rectangle may move between its two readings. More means that a tool window which opened moved the editor. */
const MOVED = 2

/** x, y, width and height on the screen, in points. */
export type Rectangle = readonly [number, number, number, number]

/**
 * The rectangle of the selected lines, from two readings 0.6 s apart. Ends the command when it moved or cannot be read.
 *
 * @param read - What the IDE said twice; undefined for an IDE that answers nothing.
 */
export async function stillRectangle(
  dw: Dw,
  lines: LinesToMark,
  editor: EditorWindow,
  read: TwoLooks | undefined,
): Promise<Rectangle> {
  let first: Rectangle | undefined
  let second: Rectangle | undefined
  if (read) {
    if (areasWith(read[1], lines.text, lines.from).length !== 1) {
      die(
        `the same lines are selected in more than one editor of ${lines.window} (a split?): which one the Note belongs beside is not known; close the other editor, then run the command again`,
      )
    }
    ;[first, second] = read.map((state) => selectedRectangle(state, lines))
  } else {
    first = await bandRectangle(dw, lines, editor)
    await dw.sleep(600)
    second = await bandRectangle(dw, lines, editor)
  }
  if (!first || !second) {
    die(
      `the selection's rectangle could not be read in ${lines.window} (the IDE did not answer, and no selection's blue was found in a capture of the window)`,
    )
  }
  const { length } = first.filter((value, at) => Math.abs(value - second[at]!) > MOVED)
  if (length > 0) {
    die(
      `the selection's rectangle moved between two readings (${first.join(',')}, then ${second.join(',')}): a tool window that opened shifted the editor; run the command again`,
    )
  }
  return second
}

function selectedRectangle(state: EditorState | undefined, lines: LinesToMark): Rectangle | undefined {
  const area = areasWith(state, lines.text, lines.from).find(({ bounds }) => bounds.length === 4)
  return area && rectangleOf(area.bounds)
}

function rectangleOf(values: readonly number[]): Rectangle | undefined {
  const [x, y, width, height] = values.map(Math.round)
  return values.length === 4 ? [x!, y!, width!, height!] : undefined
}

/** From the selection's blue band in a capture of the window, for an IDE that answers nothing. */
async function bandRectangle(
  dw: Dw,
  { window: id }: LinesToMark,
  { hud }: EditorWindow,
): Promise<Rectangle | undefined> {
  const frame = (await windowOf(dw, id))?.frame
  // The picture is the user's screen: it goes however the call ends (issue 262)
  const folder = mkdtempSync(path.join(tmpdir(), 'dw-code.'))
  const drop = (): void => rmSync(folder, { recursive: true, force: true })
  const forget = dw.onExit(drop)
  try {
    const png = path.join(folder, 'window.png')
    const quiet = { stdout: 'ignore', stderr: 'ignore' } as const
    const taken = await dw.run('screencapture', ['-x', '-o', '-l', id.slice('w-'.length), png], quiet)
    if (taken.status !== 0 || !frame) return undefined
    const place = [frame.x, frame.y, frame.width].map(String)
    const band = await dw.run(hud, ['--selection-band', png, ...place], { stderr: 'ignore' })
    const values = band.stdout.trim().split(',').map(Number)
    return band.status === 0 && values.every(Number.isFinite) ? rectangleOf(values) : undefined
  } finally {
    drop()
    forget()
  }
}
