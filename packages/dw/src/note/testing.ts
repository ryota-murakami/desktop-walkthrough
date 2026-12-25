import { existsSync, readdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import path from 'node:path'

import type { StandInHud } from '../testing/hud.ts'
import { makeScratch, type Outcome, type Scratch } from '../testing/scratch.ts'

/** A walkthrough of the test's session that is kept in the Record `notes`. No library is fetched from the network. */
export function noteWalkthrough(): Scratch {
  const scratch = makeScratch()
  scratch.own()
  scratch.record('notes')
  scratch.program('curl', 'exit 22')
  return scratch
}

/** The same with a HUD that shows every Note at once, in the section SECTION. */
export function notesAreShown(section = ''): { scratch: Scratch; hud: StandInHud } {
  const scratch = noteWalkthrough()
  if (section !== '') scratch.write('step', section)
  return { scratch, hud: showsNotes(scratch, scratch.hud()) }
}

/** The HUD reports the frame of each Note there is: 460x236 for the one without --keep, 460x300 for a kept one. */
export function showsNotes(scratch: Scratch, hud: StandInHud): StandInHud {
  return hud.also(() => {
    try {
      if (existsSync(scratch.at('explain/note.json')))
        reportFrame(scratch.at('explain/note.json'), [10, 20, 460, 236])
      for (const { file } of keptNotesOf(scratch)) reportFrame(file, [10, 20, 460, 300])
    } catch {
      // dw takes a Note away at this moment: the next look finds what is left
    }
  })
}

function reportFrame(json: string, frame: number[]): void {
  const { id } = JSON.parse(readFileSync(json, 'utf8')) as { id: string }
  const shown = json.replace(/\.json$/, '-shown.json')
  if (existsSync(shown) && readFileSync(shown, 'utf8').includes(id)) return
  writeFileSync(`${shown}.part`, JSON.stringify({ id, frame }))
  renameSync(`${shown}.part`, shown)
}

/** What a Note's .json holds. */
export interface NoteJson {
  id: string
  title: string
  seq: number
  [name: string]: unknown
}

/** The kept Notes, oldest first, with their files. */
export function keptNotesOf(scratch: Scratch): { file: string; note: NoteJson }[] {
  const folder = scratch.at('explain/kept')
  if (!existsSync(folder)) return []
  return readdirSync(folder)
    .filter((name) => /^[0-9-]+\.json$/.test(name))
    .map((name) => {
      const file = path.join(folder, name)
      return { file, note: JSON.parse(readFileSync(file, 'utf8')) as NoteJson }
    })
    .toSorted((one, other) => one.note.seq - other.note.seq)
}

export const keptIds = (scratch: Scratch): string[] => keptNotesOf(scratch).map(({ note }) => note.id)

/** The Note without --keep; undefined when there is none. */
export function plainNoteOf(scratch: Scratch): NoteJson | undefined {
  const text = scratch.read('explain/note.json')
  return text === undefined ? undefined : (JSON.parse(text) as NoteJson)
}

/** The id at the end of the line `note: shown …`. */
export const shownId = ({ stdout }: Outcome): string => / id=([0-9-]+)$/m.exec(stdout)?.[1] ?? ''

/** What the page of a Note carries in its <script id="dw-data">. */
export function pageData(scratch: Scratch, page = 'explain/note.html'): NotePageData {
  const [, data = ''] = /<script id="dw-data"[^\n]*\n([^\n]*)/.exec(scratch.read(page) ?? '') ?? []
  return JSON.parse(data) as NotePageData
}

interface NotePageData {
  id: string
  markdown: string
  steps?: {
    current: number
    view: number
    total: number | null
    rows: { n: number; name: string; state: string; markdown?: string }[]
  }
}

/** The run of steps on file. */
export interface RunJson {
  section: string
  planned: string[]
  current: number
  steps: { n: number; name: string; place?: string }[]
}

export const runOf = (scratch: Scratch): RunJson =>
  JSON.parse(scratch.read('explain/steps/run.json') ?? 'null') as RunJson
