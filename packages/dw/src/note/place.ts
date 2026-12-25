import { randomInt } from 'node:crypto'
import { appendFileSync, mkdirSync, readdirSync, renameSync, writeFileSync } from 'node:fs'
import path from 'node:path'

import type { Dw } from '../dw.ts'
import { die } from '../exit.ts'
import { clockTime } from '../os/clock.ts'
import { partOf, remove, works, writes } from '../os/files.ts'
import { titleSlug } from '../record/slug.ts'
import { journal, recordDir } from '../record/store.ts'
import {
  everyNote,
  keptNote,
  keptNotes,
  plainNote,
  removeKept,
  type NoteEntry,
  type NoteFiles,
} from './files.ts'
import { titleOf, type NoteAsk } from './options.ts'
import { notePage } from './page.ts'
import { commitStep, type StepperData, type WrittenRun } from './steps.ts'

/** The kept Notes there are at most: a sixth one closes the oldest. */
const MOST_KEPT = 5
/** The width of a Note in points, when none is asked for. */
const WIDTH = 460

/** A step of the run and what the Note's page draws of that run. */
export interface NoteStep {
  run: WrittenRun
  stepper: StepperData
}

/** The Note as it stands ready beside its place. */
export interface StagedNote {
  id: string
  files: NoteFiles
  /** The page and the .json under other names */
  page: string
  json: string
  text: Buffer
  /** The kept Note that this one closes */
  oldest: NoteEntry | undefined
  /** The run with the step this Note is */
  run: WrittenRun | undefined
}

/** What `stageNote` writes besides the options. */
export interface NoteContent {
  text: Buffer
  about: string
  step: NoteStep | undefined
  /** `X,Y,W,H`, '' for none */
  anchor: string
  /** The lines that dw marked, for the Note's own label: 未確認 when the IDE did not read them back */
  lines: { lines: string; linesChecked: boolean } | undefined
}

/** Writes the Note's page and its .json beside their places. Ends the command, with nothing left, when it cannot. */
export function stageNote(dw: Dw, ask: NoteAsk, content: NoteContent): StagedNote {
  const { step, about, anchor, lines } = content
  const id = `${Math.floor(dw.now() / 1000)}-${process.pid}-${randomInt(32_768)}`
  const kept = keptNotes(dw)
  const oldest = ask.keep && kept.length >= MOST_KEPT ? kept[0] : undefined
  const files = ask.keep ? keptNote(dw, id) : plainNote(dw)
  const markdown = content.text.toString('utf8')
  const html = notePage(dw, { id, markdown, ...(step ? { steps: step.stepper } : {}) }, ask.keep)
  const page = partOf(files.page)
  const wrotePage =
    html !== undefined &&
    works(() => {
      mkdirSync(path.dirname(files.page), { recursive: true })
      writeFileSync(page, html, { flag: 'wx' })
    })
  if (!wrotePage) {
    works(() => remove(page))
    die(`the Note's page could not be written (${files.page}): no Note is shown, and no step was added`)
  }
  const entry = {
    id,
    title: titleOf(ask),
    width: ask.width === '' ? WIDTH : Number(ask.width),
    // One count for every Note, kept or not: the panel opens the newest one left after a close
    seq: Math.max(0, ...everyNote(dw).map(({ seq }) => seq)) + 1,
    anchor: anchor === '' ? null : anchor.split(',').map(Number),
    // For the bar's line
    ...(oldest ? { closed: closedTitle(oldest) } : {}),
    ...lines,
    ...(about === '' ? {} : { code: about }),
    ...(ask.noAnchor ? { noAnchor: true } : {}),
    // dw wait-user --read --step names the step of the Note on screen
    ...(step ? { step: step.run.written } : {}),
  }
  const json = partOf(files.json)
  if (!works(() => writeFileSync(json, `${JSON.stringify(entry, null, 2)}\n`, { flag: 'wx' }))) {
    works(() => remove(page, json))
    die(`the Note's file could not be written (${files.json}): no Note is shown, and no step was added`)
  }
  return { id, files, page, json, text: content.text, oldest, run: step?.run }
}

const closedTitle = ({ title }: NoteEntry): string => title || 'メモ'

/**
 * Puts the run and then the Note in place. False, with the reason said, when the run could not take the step; ends the
 * command when the Note could not be put there.
 *
 * It waits for nothing in between, so a signal is heard only after it: TERM comes from the watcher of a prepared Note whose
 * wait is gone, and from Stop, and a Note ended in the middle would leave a run that counts a step no Note shows (issue
 * 172). The HUD loads the page when the Note's .json changes, so that file goes last.
 *
 * @param hasPlace - The Note names a place in an app.
 */
export function placeNote(dw: Dw, ask: NoteAsk, staged: StagedNote, hasPlace: boolean): boolean {
  const { files, run, oldest } = staged
  const step = run && commitStep(dw, run, staged.text)
  if (run && !step) {
    dw.err(
      `dw: the run of steps could not be written (${path.join(dw.paths.explain, 'steps')}): the step was not added\n`,
    )
    return false
  }
  const isPlaced = works(() => {
    renameSync(staged.page, files.page)
    remove(files.shown)
    renameSync(staged.json, files.json)
  })
  if (!isPlaced) {
    // The run goes back, so that the same command again adds the step once, not twice
    step?.undo()
    die(
      `the Note could not be put in place (${files.page}): look at the folder's permissions${step ? '. The step was not added' : ''}`,
    )
  }
  // What it explains is in an app: a card that comes once the user has closed it is not for the page (`cardIsForPage`)
  if (hasPlace) works(() => writeFileSync(path.join(dw.paths.explain, 'aside'), ''))
  // Only now that this Note is in place: one that gave way or could not be put there closes no answer the user kept
  // (issue 197). It goes before the line that says so, as a reader of the output can have gone
  if (oldest) {
    works(() => removeKept(dw, oldest.id))
    dw.out(
      `note: closed the oldest kept Note (${closedTitle(oldest)}, id=${oldest.id}): five are kept at most\n`,
    )
  }
  step?.settle()
  // dw debug show built the Pause's page before this Note
  if (run && ask.stepExpect !== '' && ask.stepExpect !== String(run.written)) {
    dw.err(
      `dw: this Pause is step ${run.written} of the run, and its page says step ${ask.stepExpect} (another step was added meanwhile): show the Pause again and the page is put right\n`,
    )
  }
  return true
}

/** Notes the Note in the narration log and keeps its text in the Record, in the order shown, so a repeat can show it. */
export function keepNote(dw: Dw, ask: NoteAsk, text: Buffer): void {
  const title = titleOf(ask) || text.toString('utf8').split('\n', 1)[0]!
  const log = path.join(dw.paths.home, 'narration.log')
  writes(log, dw.err, () => appendFileSync(log, `${clockTime(dw.now())} note: ${title}\n`))
  const record = recordDir(dw)
  if (record === undefined) return
  const folder = path.join(record, 'notes')
  let name = ''
  const kept = works(() => {
    mkdirSync(folder, { recursive: true })
    const { length } = readdirSync(folder, { recursive: true }).filter((one) => String(one).endsWith('.md'))
    name = `${String(length + 1).padStart(3, '0')}-${titleSlug(titleOf(ask) || 'note')}.md`
    writeFileSync(path.join(folder, name), text)
  })
  if (kept) journal(dw, `💡 メモ「${title}」 → notes/${name}`)
  else {
    dw.err(
      `dw: the note is shown, but the record could not keep it (${folder}): check that folder's permissions\n`,
    )
  }
}
