import { isUtf8 } from 'node:buffer'
import { readFileSync } from 'node:fs'
import path from 'node:path'

import { codeGeneration, codePreviewsOn, readCode, type ReadCode } from '../codeLinks/index.ts'
import type { Dw } from '../dw.ts'
import { die } from '../exit.ts'
import { markLines, type MarkedLines } from '../mark/mark.ts'
import type { LinesToMark } from '../mark/prepare.ts'
import { rangeText } from '../mark/text.ts'
import { markAction } from '../narration/status.ts'
import { isFile, remove, replaceFile, works } from '../os/files.ts'
import { readStandardInput } from '../os/stdin.ts'
import { readObject } from '../os/json.ts'
import { preparedStepGate } from '../session/preparedStep.ts'
import type { NoteFiles } from './files.ts'
import { hasLinks, keepForLinks, type ShownNote } from './links.ts'
import type { NoteAsk } from './options.ts'
import { keepNote, placeNote, stageNote, type NoteStep } from './place.ts'
import { hasCode } from './shown.ts'
import { runWith, stepperData, tooMuchText, type Given, type StepAsk } from './steps.ts'

/** How long the HUD has to say that the Note is on screen: 80 looks, 50 ms apart. */
const LOOKS = 80

/** What a caller inside dw adds to the words of dw note. */
export interface NoteContext {
  /** The code the Note is about, for a Pause: its line, though the text is a sentence and a list of values */
  about?: string
  /** The text is dw's own around the agent's words: no name in it is reported as one without a link */
  byDw?: boolean
}

/**
 * Puts the Note on screen and waits for the HUD's report of it. Gives the status when it is not shown.
 *
 * Called by `note` under the Notes' lock.
 */
export async function showNote(
  dw: Dw,
  ask: NoteAsk,
  wasFile: boolean,
  lines: LinesToMark | undefined,
  context: NoteContext,
): Promise<ShownNote | number> {
  const markdown = path.join(dw.paths.explain, 'note.md')
  const text = await noteText(ask.source, wasFile)
  const unread = (): never =>
    die(`the Note is not shown: its text could not be read or is empty (${ask.source})`)
  if (!text || !/\S/.test(text.toString('utf8'))) return unread()
  // JSON has U+FFFD in place of a byte that is no UTF-8: the panel would show another text than the Record keeps
  if (!isUtf8(text)) die(`the Note is not shown: its text is not UTF-8 (${ask.source})`)
  if (!works(() => replaceFile(markdown, text))) return unread()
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
  if (source === '-') return readStandardInput()
  if (!wasFile && !isFile(source)) return Buffer.from(`${source}\n`)
  let text: Buffer | undefined
  works(() => (text = readFileSync(source)))
  return text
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
