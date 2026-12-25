import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'

import { readCode } from '../codeLinks/index.ts'
import type { Dw } from '../dw.ts'
import { works } from '../os/files.ts'
import type { NoteAsk } from './options.ts'

/** A Note that is on screen, for what is said and read once the Notes' lock is let go. */
export interface ShownNote {
  id: string
  frame: string
  step: number | undefined
  /** Where the Markdown is kept for the read of its code links, '' when it could not be; undefined for nothing to read */
  links: { file: string; generation: string } | undefined
  /** The file whose lines dw marked */
  marked: string | undefined
}

/** Whether there is something to read for the text: a pair, a link, or inline code that may name something plain. */
export const hasLinks = (ask: NoteAsk, text: Buffer): boolean =>
  ask.locals.length > 0 || /https:\/\/github\.com\/|`/.test(text.toString('utf8'))

/**
 * Keeps the text for the read of its links, which goes on once the Notes' lock is let go: another Note can then replace
 * note.md. '' with the reason said when it cannot. It goes at the end of the call at the latest.
 */
export function keepForLinks(dw: Dw, text: Buffer): string {
  let folder = ''
  const kept = works(() => {
    folder = mkdtempSync(path.join(tmpdir(), 'dw-note.'))
    writeFileSync(path.join(folder, 'note.md'), text)
  })
  if (folder !== '') dw.onExit(() => rmSync(folder, { recursive: true, force: true }))
  if (kept) return path.join(folder, 'note.md')
  dw.err('dw: note: no scratch file for the code links\n')
  return ''
}

/** Reads the code that the Note's links point at, and prints what the text misses. */
export async function reportLinks(
  dw: Dw,
  ask: NoteAsk,
  { id, links, step, marked }: ShownNote,
  { byDw = false }: { byDw?: boolean } = {},
): Promise<void> {
  if (!links || links.file === '') return
  // The same command again would add a second step to the run, or leave a second kept Note beside this one
  let again = 'text again'
  if (step !== undefined) again = `step again (--replace ${step})`
  else if (ask.keep) again = `text again (after dw note --clear ${id})`
  const report = await readCode(dw, {
    text: 'note',
    file: links.file,
    origin: `note-${id}`,
    mode: 'names',
    again,
    ...(marked === undefined ? {} : { markedFile: marked }),
    locals: ask.locals,
    generation: links.generation,
    byDw,
  })
  if (report !== '') dw.out(report.endsWith('\n') ? report : `${report}\n`)
}
