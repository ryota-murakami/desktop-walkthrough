import { mkdirSync } from 'node:fs'
import path from 'node:path'

import type { Dw } from '../dw.ts'
import { die } from '../exit.ts'
import { ensureHud } from '../hud/launch.ts'
import { markAction } from '../narration/status.ts'
import { holdLock } from '../os/lock.ts'
import { gate } from '../session/gate.ts'
import { markLines } from './mark.ts'
import { openLines } from './open.ts'
import { linesToMark, type LinesAsk } from './prepare.ts'

/**
 * `dw code <file>:<from>[-<to>] --in <w-ID>`, or `<file> --match <text file> --in <w-ID>`: opens the file in that window
 * of a JetBrains IDE, and marks the lines when it was given a range or a pasted text. Prints where they are on the screen.
 *
 * It holds the Notes' lock: opening a line can change the file under another dw code or dw note --code. One gate stands
 * for the whole command, and each key gives way to the user again. Called by the agent in a demonstration.
 */
export async function code(dw: Dw, args: string[]): Promise<number> {
  const ask = linesAsk(args)
  const lines = await linesToMark(dw, ask)
  await gate(dw)
  if (!(await ensureHud(dw))) return 3
  markAction(dw)
  mkdirSync(dw.paths.explain, { recursive: true })
  const lock = await holdLock(dw, path.join(dw.paths.explain, '.note-lock'))
  if (!lock) return 1
  try {
    const isOneLine = ask.match === '' && !ask.target.slice(ask.target.lastIndexOf(':')).includes('-')
    if (isOneLine) {
      await openLines(dw, lines)
      dw.out(`opened: ${lines.file} L${lines.from}\n`)
      return 0
    }
    const { rect, checked } = await markLines(dw, lines)
    dw.out(
      `marked: ${lines.file} L${lines.from}-${lines.to} at ${rect}${checked ? '' : ' (not read back)'}\n`,
    )
    return 0
  } finally {
    lock.release()
  }
}

function linesAsk(args: readonly string[]): LinesAsk {
  const ask: LinesAsk = { target: '', window: '', match: '' }
  for (let at = 0; at < args.length; at++) {
    const [word = '', next] = args.slice(at, at + 2)
    if (word === '--in') ask.window = next || die('--in needs a w-ID')
    else if (word === '--match') ask.match = next || die('--match needs a text file')
    else {
      ask.target = word
      continue
    }
    at++
  }
  return ask
}
