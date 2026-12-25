import { randomInt } from 'node:crypto'
import {
  appendFileSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { isUtf8 } from 'node:buffer'
import { tmpdir } from 'node:os'
import path from 'node:path'

import { codeGeneration, codePreviewsOn, readCode, type ReadCode } from '../codeLinks/index.ts'
import type { Dw } from '../dw.ts'
import { die } from '../exit.ts'
import { ensureLibraries } from '../explain/vendor.ts'
import { ensureHud } from '../hud/launch.ts'
import { markLines, type MarkedLines } from '../mark/mark.ts'
import { linesToMark, type LinesToMark } from '../mark/prepare.ts'
import { rangeText } from '../mark/text.ts'
import { markAction, markNarration } from '../narration/status.ts'
import { clockTime } from '../os/clock.ts'
import { isFile, partOf, remove, replaceFile, works, writes } from '../os/files.ts'
import { readInput } from '../os/input.ts'
import { readObject } from '../os/json.ts'
import { holdLock } from '../os/lock.ts'
import { journal, recordDir } from '../record/store.ts'
import { titleSlug } from '../record/slug.ts'
import { gate } from '../session/gate.ts'
import { preparedStepGate } from '../session/preparedStep.ts'
import { hiddenNote } from '../session/state.ts'
import { stopGate } from '../session/stop.ts'
import { timingMark } from '../session/timing.ts'
import {
  everyNote,
  keptNote,
  keptNotes,
  plainNote,
  removeKept,
  type NoteEntry,
  type NoteFiles,
} from './files.ts'
import { noteAsk, noteOptionsRefusal, type NoteAsk } from './options.ts'
import { notePage } from './page.ts'
import { cardIsForPage, clearUnkeptNote, hasCode, noPlaceNote } from './shown.ts'
import {
  commitStep,
  runWith,
  stepperData,
  tooMuchText,
  type Given,
  type StepAsk,
  type StepperData,
  type WrittenRun,
} from './steps.ts'

const USAGE =
  'usage: dw note "<markdown>"|<file.md>|- [--title "<title>"] [--local <GitHub-blob-URL> <file>] [--anchor X,Y,W,H | --code <file>[:<from>[-<to>]] --in <w-ID> [--match <text file>] | --no-anchor] [--width N] [--keep | --step "<name>" [--place "<File:line>"] [--planned <file>] [--first] [--replace <n>]] | dw note --clear [<id>]'

/** The kept Notes there are at most: a sixth one closes the oldest. */
const MOST_KEPT = 5
/** The width of a Note in points, when none is asked for. */
const WIDTH = 460
/** How long the HUD has to say that the Note is on screen: 80 looks, 50 ms apart. */
const LOOKS = 80

/** What a caller inside dw adds to the words of dw note. */
export interface NoteContext {
  /** The code the Note is about, for a Pause: its line, though the text is a sentence and a list of values */
  about?: string
}

/** The Note as it stands ready beside its place. */
interface StagedNote {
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

/** A Note that is on screen, for what is said and read once the Notes' lock is let go. */
interface ShownNote {
  id: string
  frame: string
  step: number | undefined
  /** The Markdown as it was shown, when its code links are to be read; '' when it could not be kept */
  links: { file: string; generation: string } | undefined
  marked: string | undefined
}

/**
 * `dw note "<markdown>"|<file.md>|- …`: a short explanation in a popup beside the thing it explains (selected code, a
 * button, a row).
 *
 * Why it exists: the bar holds a line, and the Explainer's page lies behind the app while the app is read. A Note puts a few
 * sentences where the reader is already looking. One without --keep gives way to the next one; one with --keep (an answer to
 * a question) stays until the reader closes it, five at most. With --step it is one step of the section's run, and with
 * --code the lines are marked in the IDE first.
 *
 * It takes no keyboard and is shown also while the user types. With --code keys go to the IDE, which waits for the user as
 * every action on another app does. Called by the agent, by dw debug show for a Pause, and by a card's prepared step.
 */
export async function note(dw: Dw, args: string[], context: NoteContext = {}): Promise<number> {
  const ask = noteAsk(dw, args)
  if (ask.clear !== undefined) return clearNotes(dw, ask.clear)
  if (ask.source === '') die(USAGE)
  // A file now stays a file: removed while this dw waits for the Notes' lock (another dw note holds it, or 次へ started this
  // prepared Note just after its check), it shows no Note instead of its path (issue 172)
  const wasFile = ask.source !== '-' && isFile(ask.source)
  const template = path.join(dw.paths.plugin, 'explainer/note.html')
  if (!isFile(template)) die(`note template missing: ${template}`)
  const refusal = noteOptionsRefusal(ask)
  if (refusal !== undefined) die(refusal)
  const lines = await linesOf(dw, ask)
  if (lines) await gate(dw)
  else stopGate(dw)
  if (!(await ensureHud(dw))) return 3
  markNarration(dw)
  await ensureLibraries(dw)
  mkdirSync(dw.paths.explain, { recursive: true })
  // Looked at before this Note is the newest: beside the page, or a card that is open for one, the page is what is lit
  const isPlaceless = ask.anchor === '' && !lines && !ask.noAnchor && !cardIsForPage(dw) && !cardShowsPage(dw)
  // Around the whole command, up to the frame the HUD reports: of two dw note at once neither sends its keys into the file
  // the other opened, nor waits in vain for a frame while the other's Note is shown
  const lock = await holdLock(dw, noteLock(dw))
  if (!lock) return 1
  let shown: ShownNote | number
  try {
    shown = await showNote(dw, ask, wasFile, lines, context)
  } finally {
    lock.release()
  }
  if (typeof shown === 'number') return shown
  hiddenNote(dw, 'the note')
  if (isPlaceless) noPlaceNote(dw, 'this Note', '--anchor X,Y,W,H or --code')
  timingMark(dw, 'dw.note', ask.keep ? 'keep' : ask.step === '' ? 'plain' : 'step')
  dw.out(
    `note: shown (${titleOf(ask) || 'untitled'}) at ${shown.frame} (bottom-left origin) id=${shown.id}\n`,
  )
  await reportLinks(dw, ask, shown)
  return 0
}

const noteLock = (dw: Dw): string => path.join(dw.paths.explain, '.note-lock')

/** A step's name is its Note's title unless one is given. */
const titleOf = (ask: NoteAsk): string => ask.title || ask.step

/** Whether the card that is open is one for the Explainer's page. */
const cardShowsPage = (dw: Dw): boolean => readObject(path.join(dw.paths.home, 'ask.json'))?.['page'] === true

/** The lines that --code names, looked at before anything is done; undefined without --code. */
async function linesOf(dw: Dw, ask: NoteAsk): Promise<LinesToMark | undefined> {
  if (ask.code === '') {
    if (ask.in !== '' || ask.match !== '') die('--in and --match go with --code <file>[:<from>[-<to>]]')
    return undefined
  }
  if (ask.anchor !== '')
    die("--code gives the Note its anchor (the marked lines' rectangle): leave out --anchor")
  return linesToMark(dw, { target: ask.code, window: ask.in, match: ask.match })
}

/**
 * `dw note --clear [<id>]`: removes every Note, or the one with that id, kept or not.
 *
 * An id that is no Note fails and removes nothing: the agent named another Note than the one it meant. Under the Notes'
 * lock, so that a dw note which waits for its frame is not left waiting for a Note that was removed meanwhile.
 */
async function clearNotes(dw: Dw, id: string): Promise<number> {
  mkdirSync(dw.paths.explain, { recursive: true })
  const lock = await holdLock(dw, noteLock(dw))
  if (!lock) return 1
  try {
    if (id === '') {
      clearUnkeptNote(dw)
      rmSync(path.join(dw.paths.explain, 'kept'), { recursive: true, force: true })
      dw.out('note: cleared\n')
      return 0
    }
    if (!removeKept(dw, id)) {
      if (everyNote(dw).find(({ file }) => file === plainNote(dw).json)?.id !== id) {
        dw.err(
          `dw: there is no Note with id ${id} (dw note prints the id of each Note it shows): nothing was removed\n`,
        )
        return 1
      }
      clearUnkeptNote(dw)
    }
    dw.out(`note: cleared ${id}\n`)
    return 0
  } finally {
    lock.release()
  }
}

/**
 * Puts the Note on screen and waits for the HUD's report of it. Gives the status when it is not shown.
 *
 * Called by `note` under the Notes' lock.
 */
async function showNote(
  dw: Dw,
  ask: NoteAsk,
  wasFile: boolean,
  lines: LinesToMark | undefined,
  context: NoteContext,
): Promise<ShownNote | number> {
  const markdown = path.join(dw.paths.explain, 'note.md')
  const text = await noteText(ask.source, wasFile)
  if (!text || !/\S/.test(text.toString('utf8')) || !works(() => replaceFile(markdown, text))) {
    die(`the Note is not shown: its text could not be read or is empty (${ask.source})`)
  }
  // JSON has U+FFFD in place of a byte that is no UTF-8: the panel would show another text than the Record keeps
  if (!isUtf8(text)) {
    remove(markdown)
    die(`the Note is not shown: its text is not UTF-8 (${ask.source})`)
  }
  // Before anything is marked in the IDE: a step the run cannot take leaves the editor as it is
  if (ask.step !== '' && !stepOf(dw, ask, undefined, undefined, markdown)) return 1
  let marked: MarkedLines | undefined
  if (lines) {
    markAction(dw)
    // The lines first: a Note about code never shows without its code marked
    marked = await markLines(dw, lines)
    dw.out(
      `marked: ${lines.file} L${rangeText(lines)} at ${marked.rect}${marked.checked ? '' : ' (not read back)'}\n`,
    )
  }
  const step = ask.step === '' ? undefined : stepOf(dw, ask, lines, marked, markdown)
  if (ask.step !== '' && !step) return 1
  const about = await codeOf(dw, ask, lines, markdown, context)
  const staged = stageNote(dw, ask, {
    text,
    about,
    step,
    anchor: marked?.rect ?? ask.anchor,
    lines: lines && marked && { lines: `L${rangeText(lines)}`, linesChecked: marked.checked },
  })
  const { id, files } = staged
  // Once they are in place these names are gone
  const drop = (): void => void works(() => remove(staged.page, staged.json))
  const forget = dw.onExit(drop)
  try {
    // Taken before the Note is on screen: a clear of the code cache while the HUD confirms the Note wins over its read
    const generation = hasLinks(ask, text) && codePreviewsOn(dw) ? codeGeneration(dw) : ''
    preparedStepGate(dw)
    const pairs: ReadCode = {
      text: 'note',
      file: markdown,
      origin: `note-${id}`,
      locals: ask.locals,
      generation,
    }
    const hasPairs = ask.locals.length > 0 && generation !== ''
    // The --local pairs are kept before the Note is in place: a click on a dependency link opens the file this Note gave
    // from its first moment on, and no earlier Note's copy (issue 215)
    if (hasPairs) await readCode(dw, { ...pairs, mode: 'pairs' })
    if (!placeNote(dw, ask, staged, marked !== undefined || ask.anchor !== '')) return 1
    keepNote(dw, ask, text)
    const frame = await frameOnScreen(dw, files, id)
    if (frame === undefined) {
      dw.out('note: written, but the popup did not confirm it is on screen (HUD closed?)\n')
      return 3
    }
    // local.tsv takes the pairs before another Note can show: of two dw note the Note shown last gives the file
    if (hasPairs) await readCode(dw, { ...pairs, mode: 'shown' })
    const links = generation === '' ? undefined : { file: keepForLinks(dw, text), generation }
    return { id, frame, step: step?.run.written, links, marked: lines?.file }
  } finally {
    drop()
    forget()
  }
}

/** The bytes of the Note's text: standard input, a file, or the words themselves. Undefined when a file cannot be read. */
async function noteText(source: string, wasFile: boolean): Promise<Buffer | undefined> {
  if (source === '-') return readInput()
  if (!wasFile && !isFile(source)) return Buffer.from(`${source}\n`)
  let text: Buffer | undefined
  works(() => (text = readFileSync(source)))
  return text
}

/** A step of the run and what the Note's page draws of that run. */
interface NoteStep {
  run: WrittenRun
  stepper: StepperData
}

/** The run with this Note's step; undefined, with the reason said, when the run cannot take it. */
function stepOf(
  dw: Dw,
  ask: NoteAsk,
  lines: LinesToMark | undefined,
  marked: MarkedLines | undefined,
  markdown: string,
): NoteStep | undefined {
  const say = <Value>(given: Given<Value>): Value | undefined => {
    if ('value' in given) return given.value
    dw.err(`${given.refused}\n`)
    return undefined
  }
  const step: StepAsk = {
    name: ask.step,
    // The place is the lines dw marked, else what --place says
    place: placeOf(ask, lines),
    marked: marked && (marked.checked ? 'read' : 'unread'),
    key: ask.stepKey,
    first: ask.first,
    replace: ask.replace,
    planned: ask.planned,
  }
  const run = say(runWith(dw, step))
  const tooMuch = run && tooMuchText(dw, run, markdown)
  if (tooMuch !== undefined) dw.err(`${tooMuch}\n`)
  if (!run || tooMuch !== undefined) return undefined
  const stepper = say(stepperData(dw, run, markdown))
  if (stepper) return { run, stepper }
  dw.err(
    'dw: what the Stepper shows could not be put together: the step was not added, and no Note is shown\n',
  )
  return undefined
}

const placeOf = (ask: NoteAsk, lines: LinesToMark | undefined): string =>
  lines ? `${path.basename(lines.file)}:${rangeText(lines)}` : ask.place

/**
 * Which code the Note is about, for the card beside it (`explainedCode`): a file and its lines, `-` for code dw cannot
 * name, '' for none.
 */
async function codeOf(
  dw: Dw,
  ask: NoteAsk,
  lines: LinesToMark | undefined,
  markdown: string,
  context: NoteContext,
): Promise<string> {
  if (lines) return `${await inProject(dw, lines.file)}:${rangeText(lines)}`
  if (context.about) return context.about
  // A step of a run is code, explained in the order it runs, also when its text only talks about it
  if (/:[0-9]+(?:-[0-9]+)?$/.test(ask.place)) return ask.place
  return hasCode(markdown) ? '-' : ''
}

/** A file as its project names it (src/Cart.php), or as it was given outside a git checkout. */
async function inProject(dw: Dw, file: string): Promise<string> {
  const prefix = await dw.run(dw.tools.GIT_BIN, ['-C', path.dirname(file), 'rev-parse', '--show-prefix'], {
    stderr: 'ignore',
  })
  return prefix.status === 0 ? `${prefix.stdout.trimEnd()}${path.basename(file)}` : file
}

/** What `stageNote` writes besides the options. */
interface NoteContent {
  text: Buffer
  about: string
  step: NoteStep | undefined
  /** `X,Y,W,H`, '' for none */
  anchor: string
  /** The lines that dw marked, for the Note's own label: 未確認 when the IDE did not read them back */
  lines: { lines: string; linesChecked: boolean } | undefined
}

/** Writes the Note's page and its .json beside their places. Ends the command, with nothing left, when it cannot. */
function stageNote(dw: Dw, ask: NoteAsk, content: NoteContent): StagedNote {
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
function placeNote(dw: Dw, ask: NoteAsk, staged: StagedNote, hasPlace: boolean): boolean {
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
function keepNote(dw: Dw, ask: NoteAsk, text: Buffer): void {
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

/** The frame that the HUD reports once the Note is on screen, in words; undefined when no report came. */
async function frameOnScreen(dw: Dw, { shown }: NoteFiles, id: string): Promise<string | undefined> {
  for (let look = 0; look <= LOOKS; look++) {
    const report = readObject(shown)
    if (report?.['id'] === id) return frameText(report['frame'])
    if (look < LOOKS) await dw.sleep(50)
  }
  return undefined
}

function frameText(frame: unknown): string {
  const numbers = Array.isArray(frame) ? frame.map((one) => Math.floor(Number(one))) : []
  const [x, y, width, height] = numbers
  return numbers.length < 4 ? '' : `x=${x} y=${y} ${width}x${height}`
}

/** Whether there is something to read for the text: a pair, a link, or inline code that may name something plain. */
const hasLinks = (ask: NoteAsk, text: Buffer): boolean =>
  ask.locals.length > 0 || /https:\/\/github\.com\/|`/.test(text.toString('utf8'))

/**
 * Keeps the text for the read of its links, which goes on once the Notes' lock is let go: another Note can then replace
 * note.md. '' with the reason said when it cannot. It goes at the end of the call at the latest.
 */
function keepForLinks(dw: Dw, text: Buffer): string {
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
async function reportLinks(dw: Dw, ask: NoteAsk, { id, links, step, marked }: ShownNote): Promise<void> {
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
  })
  if (report !== '') dw.out(report.endsWith('\n') ? report : `${report}\n`)
}
