import { chmodSync, linkSync, mkdirSync, readdirSync, renameSync, rmdirSync, writeFileSync } from 'node:fs'
import path from 'node:path'

import type { Dw } from '../dw.ts'
import { fileSize, isFile, partOf, readBody, readText, remove, works } from '../os/files.ts'
import { objectOf, readObject } from '../os/json.ts'

/*
 * A run of steps: code explained in the order it runs (issue 81).
 *
 * Why it exists: at the fifth Note of a Call Stack the reader could not tell where the explanation was. A Note shown with
 * --step is one step of a run, and its page draws the steps so far above its text (explainer/note.html), the current one
 * highlighted. A run is the steps of one section: dw step ends it, and so do dw start and dw end; dw note --clear takes the
 * Notes away and leaves the run, so the next step goes on counting. explain/steps holds it, under the Notes' lock and for
 * the owner alone: run.json, and <n>.md, the text of step n, which the page shows again when the reader presses that step.
 */

const MOST_STEPS = 40
/** The bytes that the text of one step may have, and those of a run's steps together. */
const MOST_TEXT = 32_768
const MOST_TEXTS = 409_600

/** One step of a run. */
export interface Step {
  /** From 1: a step is known by its number, as the same function explained twice is two steps */
  n: number
  name: string
  /** Where its code is: `Rule.php:53-59` */
  place?: string
  /** False when dw marked its lines and the IDE did not read them back */
  checked?: boolean
  /** A second call with the same key writes the step again: a Pause of the debugger */
  key?: string
}

/** The run as run.json holds it. */
export interface Run {
  section: string
  /** The names of every step of the run, when it was planned */
  planned: string[]
  steps: Step[]
  /** The step the run is at */
  current: number
}

/** A run with one more step, or one written again. */
export interface WrittenRun extends Run {
  /** That step */
  written: number
  /** The step whose lines the editor shows, null when that is not known */
  selection: number | null
}

/** What stands in explain/steps for the section of now. */
export type RunOnFile =
  | { kind: 'run'; run: Run }
  /** There is none, or an earlier section's, which is over */
  | { kind: 'none' }
  /** The file is no run: taken for "no run", the next step would be step 1 and the others' texts would go */
  | { kind: 'unreadable'; reason: string }

/** The step that a Note asks for. */
export interface StepAsk {
  name: string
  place: string
  /** How the lines of the place were marked: by dw and read back, not read back, or not by dw */
  marked: 'read' | 'unread' | undefined
  key: string
  first: boolean
  /** The number of the step to write again, '' for a new one */
  replace: string
  planned: string
}

/** What a function of a run gives when it can: a value, or the words that say why not. */
export type Given<Value> = { value: Value } | { refused: string }

const stepsFolder = (dw: Dw): string => path.join(dw.paths.explain, 'steps')
const runFile = (dw: Dw): string => path.join(stepsFolder(dw), 'run.json')
const textFile = (dw: Dw, n: number): string => path.join(stepsFolder(dw), `${n}.md`)

/** Reads the run of the current section. Called by dw note, and by the reading card that names its step. */
export function runOnFile(dw: Dw): RunOnFile {
  const file = runFile(dw)
  if (!isFile(file)) return { kind: 'none' }
  const run = runOf(readObject(file))
  if (!run) {
    return {
      kind: 'unreadable',
      reason: `dw: the run of steps on file cannot be read (${file}): nothing was changed. Start the run over with --first, or remove the folder ${stepsFolder(dw)}`,
    }
  }
  return run.section === sectionNow(dw) ? { kind: 'run', run } : { kind: 'none' }
}

const sectionNow = (dw: Dw): string => readBody(path.join(dw.paths.home, 'step'))

function runOf(value: Record<string, unknown> | undefined): Run | undefined {
  if (!value) return undefined
  const { section, planned = [], steps, current } = value
  if (typeof section !== 'string' || typeof current !== 'number') return undefined
  if (!Array.isArray(planned) || !planned.every((one) => typeof one === 'string')) return undefined
  if (!Array.isArray(steps)) return undefined
  const read = steps.map(stepOf)
  return read.every((one) => one !== undefined) ? { section, planned, steps: read, current } : undefined
}

function stepOf(value: unknown): Step | undefined {
  const { n, name, place, checked, key } = objectOf(value) ?? {}
  if (typeof n !== 'number' || typeof name !== 'string') return undefined
  return {
    n,
    name,
    ...(typeof place === 'string' ? { place } : {}),
    ...(typeof checked === 'boolean' ? { checked } : {}),
    ...(typeof key === 'string' ? { key } : {}),
  }
}

/**
 * The run as it would be with the step that was asked for. Writes nothing.
 *
 * Called by dw note, which writes it with `commitStep`, and by dw debug show for the page of a Pause, before the Note.
 */
export function runWith(dw: Dw, ask: StepAsk): Given<WrittenRun> {
  // --first starts over, else the section's run goes on
  const found = ask.first ? { kind: 'none' as const } : runOnFile(dw)
  if (found.kind === 'unreadable') return { refused: found.reason }
  const run = found.kind === 'run' ? found.run : { section: '', planned: [], steps: [], current: 0 }
  const plan = ask.planned === '' ? { value: run.planned } : plannedNames(ask.planned, run)
  if ('refused' in plan) return plan
  const base = { ...run, section: sectionNow(dw), planned: plan.value }
  const { steps } = run
  const step = {
    name: ask.name,
    ...(ask.place === '' ? {} : { place: ask.place, checked: ask.marked !== 'unread' }),
    ...(ask.key === '' ? {} : { key: ask.key }),
  }
  const wrote = (n: number, all: Step[], current: number): Given<WrittenRun> => ({
    value: { ...base, steps: all, current, written: n, selection: ask.marked === undefined ? null : n },
  })
  if (ask.replace !== '') {
    const n = Number(ask.replace)
    const old = steps.find((one) => one.n === n)
    if (!old) return { refused: `dw: there is no step ${n} in this run (it has ${steps.length})` }
    // A rewritten step keeps its place unless a new one is given, and the run stays where it is
    const { name: _name, ...kept } = old
    return wrote(
      n,
      steps.map((one) => (one === old ? { ...kept, ...step, n } : one)),
      run.current,
    )
  }
  const same = ask.key === '' ? undefined : steps.find(({ key }) => key === ask.key)
  if (same) {
    return wrote(
      same.n,
      steps.map((one) => (one === same ? { ...step, n: same.n } : one)),
      same.n,
    )
  }
  if (steps.length >= MOST_STEPS) {
    return {
      refused: `dw: a run holds ${MOST_STEPS} steps at most: start a new section (dw step), or a new run with --first`,
    }
  }
  const n = steps.length + 1
  return wrote(n, [...steps, { ...step, n }], n)
}

/** The names of a plan, one a line. It goes with the first step of a run. */
function plannedNames(file: string, run: Run): Given<string[]> {
  if (!isFile(file)) {
    return {
      refused: `dw: no such file: ${file} (--planned takes a file with the run's step names, one a line)`,
    }
  }
  if (run.steps.length > 0) {
    return {
      refused:
        'dw: --planned goes with the first step of a run (this run has steps already): start a new one with --first, or leave it out',
    }
  }
  // A plan that cannot be read must not pass as a run without one
  const text = readText(file)
  if (text === undefined)
    return { refused: `dw: ${file} could not be read: the run got no plan, and no step was added` }
  const names = text
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => line !== '')
  return names.length > 0
    ? { value: names }
    : { refused: `dw: ${file} names no step (one name a line, every step of the run in order)` }
}

/**
 * Why the run cannot hold the Markdown file as the text of the step it was written for; undefined when it can.
 *
 * Only the texts that the run keeps count: those of a run that is over go when this one is written. Called by dw note
 * before it marks anything in the IDE, and by dw debug show before it shows a page that lists the step.
 */
export function tooMuchText(dw: Dw, run: WrittenRun, markdownFile: string): string | undefined {
  const size = fileSize(markdownFile)
  if (size > MOST_TEXT) {
    return `dw: the text of a step is ${size} bytes: ${MOST_TEXT} at most (a Note is a few sentences; the long version goes on a page)`
  }
  let all = size
  for (const { n } of run.steps) if (n !== run.written) all += fileSize(textFile(dw, n))
  return all <= MOST_TEXTS
    ? undefined
    : `dw: the steps of this run hold ${all} bytes of text: ${MOST_TEXTS} at most; start a new section (dw step), or a new run with --first`
}

/** One row of the Stepper. */
interface StepperRow {
  n: number
  name: string
  place: string
  checked: boolean
  state: 'current' | 'explained' | 'planned'
  /** The step's text, which a press shows; a planned step has none */
  markdown?: string
}

/** What a Note's page draws of a run. */
export interface StepperData {
  current: number
  /** The step whose text the page shows first: the one this Note is for, which after --replace is not the current one */
  view: number
  selection: number | null
  /** Null when it is not known */
  total: number | null
  rows: StepperRow[]
}

/**
 * What a Note's page draws of the run: a row for each step that was explained, with its text, and the planned ones after.
 *
 * @param markdownFile - The text of the step that is written: it is not in the run's folder yet.
 */
export function stepperData(dw: Dw, run: WrittenRun, markdownFile: string): Given<StepperData> {
  const rows: StepperRow[] = []
  for (const { n, name, place = '', checked = true } of run.steps) {
    const file = n === run.written ? markdownFile : textFile(dw, n)
    const markdown = readText(file)
    // A step without its text would show an empty Note at a press: said, not passed over
    if (markdown === undefined) {
      return {
        refused: `dw: the text of step ${n} is missing (${file}): start the run over with --first`,
      }
    }
    rows.push({ n, name, place, checked, state: n === run.current ? 'current' : 'explained', markdown })
  }
  const done = rows.length
  for (const [at, name] of run.planned.slice(done).entries()) {
    rows.push({ n: done + at + 1, name, place: '', checked: true, state: 'planned' })
  }
  return {
    value: {
      current: run.current,
      view: run.written,
      selection: run.selection,
      total: run.planned.length >= done && run.planned.length > 0 ? run.planned.length : null,
      rows,
    },
  }
}

/** A step that is on file, until its Note is on screen. */
export interface CommittedStep {
  /** Puts the run and the step's text back as they were: the Note could not be put in place */
  undo: () => void
  /** The Note is in place: what was there before goes, and so do the texts of steps that the run no longer holds */
  settle: () => void
}

/**
 * Writes the run and the step's text. Undefined, with nothing changed, when they cannot be written.
 *
 * What was there stays beside them under another name until the Note is in place. Called by dw note under the Notes' lock.
 */
export function commitStep(dw: Dw, run: WrittenRun, text: Uint8Array): CommittedStep | undefined {
  const folder = stepsFolder(dw)
  const swaps: Swap[] = []
  const undo = (): void => {
    for (const swap of swaps.toReversed()) works(swap.undo)
    // A run that had no step before this one leaves no folder
    works(() => rmdirSync(folder))
  }
  const written = works(() => {
    mkdirSync(folder, { recursive: true, mode: 0o700 })
    chmodSync(folder, 0o700)
    // What a dw note that was ended in the middle left
    for (const name of readdirSync(folder)) if (name.startsWith('.')) remove(path.join(folder, name))
    swaps.push(swapIn(textFile(dw, run.written), text))
    swaps.push(swapIn(runFile(dw), `${JSON.stringify(run, null, 2)}\n`))
  })
  if (!written) {
    undo()
    return undefined
  }
  const settle = (): void => {
    for (const swap of swaps) works(swap.settle)
    const kept = new Set(run.steps.map(({ n }) => `${n}.md`))
    works(() => {
      for (const name of readdirSync(folder)) {
        if (/^[0-9].*\.md$/.test(name) && !kept.has(name)) remove(path.join(folder, name))
      }
    })
  }
  return { undo, settle }
}

/** A file that was replaced, with what was there before still at hand. */
interface Swap {
  undo: () => void
  settle: () => void
}

/** Puts TEXT in the place of a file, for the owner alone. What was there keeps a second name. Throws with nothing changed. */
function swapIn(file: string, text: string | Uint8Array): Swap {
  const old = `${partOf(file)}.old`
  const part = partOf(file)
  const had = isFile(file)
  try {
    if (had) linkSync(file, old)
    writeFileSync(part, text, { flag: 'wx', mode: 0o600 })
    renameSync(part, file)
  } catch (error) {
    remove(old, part)
    throw error
  }
  return {
    undo: () => (had ? renameSync(old, file) : remove(file)),
    settle: () => remove(old),
  }
}
