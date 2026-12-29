import { writeFileSync } from 'node:fs'
import path from 'node:path'

import type { Dw } from '../dw.ts'
import { contained } from '../exit.ts'
import { note } from '../note/command.ts'
import type { WrittenRun } from '../note/steps.ts'
import { writes } from '../os/files.ts'
import { objectOf, readObject, textOf } from '../os/json.ts'
import { notedPauseText } from './resume.ts'
import { debugFile } from './state.ts'

/** How a Pause was shown. */
export interface ShownPause {
  status: number
  /** The id of the Note that this call put on screen */
  note?: string
  /** The page came to the front in place of the Note: the user has switched the banner off */
  isPageAlone?: boolean
}

/** The Note of a Pause. */
export interface PauseNote {
  /** The Markdown that packages/debug wrote */
  file: string
  session: string
  title: string
  /** `<file>:<line>` as the user reads it */
  place: string
  /** The step of the run that the Pause is; undefined for none */
  step: { key: string; place: string; run: WrittenRun } | undefined
}

/**
 * Shows the Note of a Pause, in the strip under the browser when dw debug layout left one. Gives the status of dw note, and
 * the Note when this call wrote it.
 *
 * Whose Pause it shows is kept for dw debug resume, which leaves the Note of another session. Only a Note of this call is
 * named (a Note's id holds the process that wrote it): another dw debug show that replaced it meanwhile names its own.
 */
export async function showPauseNote(dw: Dw, pause: PauseNote): Promise<ShownPause> {
  const { file, session, title, place, step } = pause
  const strip = noteStrip(dw)
  const args = [
    file,
    '--title',
    title,
    // Without that strip dw names no place, and has nothing to tell the agent about it
    ...(strip ? ['--anchor', strip.anchor] : ['--no-anchor']),
    ...(strip?.width ? ['--width', strip.width] : []),
    ...(step ? ['--step', title, '--step-key', step.key, '--place', step.place] : []),
    ...(step ? ['--step-expect', String(step.run.written)] : []),
  ]
  const before = idOnScreen(dw)
  const status = await contained(() => note(dw, args, { byDw: true }), dw.err)
  const id = idOnScreen(dw)
  if (id === before || !id.includes(`-${process.pid}-`)) return { status }
  const noted = debugFile(dw, 'note-pause')
  const text = notedPauseText({ session, note: id, place })
  writes(noted, dw.err, () => writeFileSync(noted, text, { mode: 0o600 }))
  return { status, note: id }
}

const idOnScreen = (dw: Dw): string => textOf(readObject(path.join(dw.paths.explain, 'note.json'))?.['id'])

/** The place that dw debug layout left for the Note, in the words of dw note's options. */
function noteStrip(dw: Dw): { anchor: string; width: string } | undefined {
  const { anchor, width } = objectOf(readObject(debugFile(dw, 'layout.json'))?.['note']) ?? {}
  if (!Array.isArray(anchor)) return undefined
  return { anchor: anchor.map(String).join(','), width: typeof width === 'number' ? String(width) : '' }
}
