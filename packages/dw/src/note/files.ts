import { readdirSync } from 'node:fs'
import path from 'node:path'

import type { Dw } from '../dw.ts'
import { isFile, remove, works } from '../os/files.ts'
import { readObject, textIn } from '../os/json.ts'

/*
 * The files of the Notes. The Note without --keep has explain/note.json, note.html and note-shown.json. Each Note shown
 * with --keep has three of its own in explain/kept (issue 78), so dw and the HUD never write the same file: dw writes
 * <id>.json (what it is) and <id>.html (its page), the HUD writes <id>-shown.json (the frame it shows it at) and removes
 * all three when the reader closes the Note. The HUD lists the folder when its modification time changes.
 */

/** The three files of one Note. */
export interface NoteFiles {
  json: string
  page: string
  /** The HUD's report that the Note is on screen */
  shown: string
}

/** What dw wrote about a Note, as far as dw reads it again. */
export interface NoteEntry {
  /** Its .json */
  file: string
  id: string
  title: string
  /** One count for every Note, kept or not: the newest one has the highest */
  seq: number
  /** The code it is about: a file and its lines, `-` for code dw cannot name, '' for none */
  code: string
  /** It names a place on the screen, or says that it is about none (--no-anchor) */
  namesPlace: boolean
}

/** The files of the Note without --keep. */
export function plainNote(dw: Dw): NoteFiles {
  const at = (name: string): string => path.join(dw.paths.explain, name)
  return { json: at('note.json'), page: at('note.html'), shown: at('note-shown.json') }
}

const keptFolder = (dw: Dw): string => path.join(dw.paths.explain, 'kept')

/** The files of the kept Note ID. */
export function keptNote(dw: Dw, id: string): NoteFiles {
  const at = (end: string): string => path.join(keptFolder(dw), `${id}${end}`)
  return { json: at('.json'), page: at('.html'), shown: at('-shown.json') }
}

/** What a Note's .json says; undefined when there is none. One that cannot be read counts as the oldest. */
export function noteEntry(file: string): NoteEntry | undefined {
  if (!isFile(file)) return undefined
  const note = readObject(file) ?? {}
  return {
    file,
    id: textIn(note['id']),
    title: textIn(note['title']),
    seq: typeof note['seq'] === 'number' ? note['seq'] : 0,
    code: textIn(note['code']),
    namesPlace: (note['anchor'] ?? null) !== null || note['noAnchor'] === true,
  }
}

/** The kept Notes, oldest first. */
export function keptNotes(dw: Dw): NoteEntry[] {
  let names: string[] = []
  works(() => (names = readdirSync(keptFolder(dw))))
  return names
    .filter((name) => /^[^.].*\.json$/.test(name) && !name.endsWith('-shown.json'))
    .toSorted()
    .flatMap((name) => noteEntry(path.join(keptFolder(dw), name)) ?? [])
    .toSorted((one, other) => one.seq - other.seq)
}

/** Every Note there is, kept or not. */
export function everyNote(dw: Dw): NoteEntry[] {
  const plain = noteEntry(plainNote(dw).json)
  return [...(plain ? [plain] : []), ...keptNotes(dw)]
}

/** Whether the text is an id dw note made (<epoch>-<pid>-<random>). It becomes a part of a path: `../../settings` is none. */
function isNoteId(id: string): boolean {
  return /^[0-9]+(?:-[0-9]+)+$/.test(id)
}

/** Removes the kept Note ID: its file, its page and the frame the HUD reported. False when there is no such Note. */
export function removeKept(dw: Dw, id: string): boolean {
  if (!isNoteId(id) || !isFile(keptNote(dw, id).json)) return false
  const { json, page, shown } = keptNote(dw, id)
  remove(json, page, shown)
  return true
}
