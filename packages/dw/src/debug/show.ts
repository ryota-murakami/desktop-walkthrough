import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'

import type { Dw } from '../dw.ts'
import { contained, die, Exit } from '../exit.ts'
import { ensureHud } from '../hud/launch.ts'
import type { ShownPage } from '../explain/show.ts'
import { runOnFile, runWith, stepperData, tooMuchText, type WrittenRun } from '../note/steps.ts'
import { isFile, readText, works } from '../os/files.ts'
import { objectOf, textOf } from '../os/json.ts'
import { readStandardInput } from '../os/stdin.ts'
import { journal } from '../record/store.ts'
import { gate, yieldToUser } from '../session/gate.ts'
import { offLine, SURFACE_OFF, type Surface, surfaceOn } from '../session/surfaces.ts'
import { isAtPlace, type ExpectedPlace } from './pauseArguments.ts'
import { showPauseNote, type ShownPause } from './pauseNote.ts'
import { dividePage, explainPause, hidePause, pagesHold, raisePause } from './pausePage.ts'
import { dropPicture, takePicture } from './picture.ts'
import { runDebug } from './program.ts'

const USAGE =
  'usage: dw debug show <name> --title "<title>" --meaning <file.md> [--values a,b.c,expr] [--shot <w-ID>|--no-shot] [--no-page] [--no-note] [--no-step]'

/** The statuses of a command that gave way: to a message or typing, to a Dialog that is over, to Stop. */
const GAVE_WAY: readonly number[] = [75, 76, 77, 130]

/** What dw debug show was asked. */
export interface ShowAsk {
  session: string
  title: string
  /** The file that says what the paused line does */
  meaning: string
  /** The values to show, by commas; '' lets packages/debug choose */
  values: string
  /** The window of the picture, '' for the Debug browser's */
  window: string
  /** The page holds a picture of the browser */
  picture: boolean
  page: boolean
  note: boolean
  /** The Pause is a step of the section's run: a Stepper on its Note, the list of steps on its page */
  step: boolean
  /** The page stays in front: the user has switched off the banner that would have stood beside the code */
  pageInFront?: boolean
}

/** The Pause as packages/debug read it from the IDE. */
interface Pause {
  n: number
  /** With its full path */
  file: string
  /** As the user reads it: relative to the session's project */
  shownFile: string
  line: number
  /** When it began, and when its Hold limit is over, in seconds since 1970 */
  since: number
  holdUntil: number | undefined
}

/** `dw debug show <name> --title "<title>" --meaning <file.md> …`. */
export async function show(dw: Dw, args: string[]): Promise<number> {
  return (await showPause(dw, showDialog(args))).status
}

function showDialog(args: readonly string[]): ShowAsk {
  const values = { '--title': '', '--meaning': '', '--values': '', '--shot': '' }
  const missing = { '--title': 'a value', '--meaning': 'a file', '--values': 'a list', '--shot': 'a w-ID' }
  const leftOut = new Set<string>()
  let session = ''
  for (let at = 0; at < args.length; at++) {
    const word = args[at]!
    if (word === '--title' || word === '--meaning' || word === '--values' || word === '--shot') {
      values[word] = args[++at] || die(`${word} needs ${missing[word]}`)
    } else if (['--no-shot', '--no-page', '--no-note', '--no-step'].includes(word)) leftOut.add(word)
    else session = word
  }
  const { '--title': title, '--meaning': meaning, '--values': listed, '--shot': window } = values
  if (session === '' || title === '' || meaning === '') die(USAGE)
  return {
    session,
    title,
    meaning,
    values: listed,
    window,
    picture: !leftOut.has('--no-shot'),
    page: !leftOut.has('--no-page'),
    note: !leftOut.has('--no-note'),
    step: !leftOut.has('--no-step'),
  }
}

/**
 * Shows the Pause that a session is at: a page of the Explainer (the meaning, the code around the line with its run-time
 * values, a picture of the browser) with the panel closed, then a Note with the meaning and the values.
 *
 * The page comes first, because a new page removes a Note. A session that is not paused is refused, and nothing is written.
 * Called by dw debug show and by dw pause.
 *
 * @param expected - The place that the explanation was written for: at another one nothing is shown, with status 4.
 */
export async function showPause(dw: Dw, asked: ShowAsk, expected?: ExpectedPlace): Promise<ShownPause> {
  if (!isFile(asked.meaning)) die(`no such file: ${asked.meaning}`)
  await gate(dw)
  if (!(await ensureHud(dw))) throw new Exit(3)
  // It holds the paused file's text: it goes with the command however that ends, by a signal too
  let folder = ''
  if (!works(() => (folder = mkdtempSync(path.join(tmpdir(), 'dw-debug.')))))
    die('no scratch folder could be made (mktemp failed: is the disk full?): nothing changed')
  const drop = (): void => rmSync(folder, { recursive: true, force: true })
  const forget = dw.onExit(drop)
  try {
    const whole = await withMeaningOnFile(asked, folder)
    // The position, the stack and the values, chosen and cut, each as it is and as a Handout shows it. In one word: a value
    // that begins with a dash is no option
    const values = whole.values === '' ? [] : [`--values=${whole.values}`]
    const read = await runDebug(dw, ['show', whole.session, '--scratch', folder, ...values])
    if (read.status !== 0) return { status: 1 }
    const pause = pauseIn(read.stdout)
    const place = `${pause.shownFile}:${pause.line}`
    const full = `${pause.file}:${pause.line}`
    if (expected && !isAtPlace(dw, whole.session, { place, full }, expected)) return { status: 4 }
    // Reading the IDE took a while. Measured against what the gate saw at the start: a message sent meanwhile counts
    yieldToUser(dw)
    // The user's switches go before what the agent asked for (issue 354). Read now: they may have moved meanwhile
    const page = asked.page && surfaceOn(dw, 'explainer')
    const note = asked.note && surfaceOn(dw, 'banner')
    if (!page && !note && (asked.page || asked.note)) return await tellPause(dw, whole, place, folder)
    const ask = { ...whole, page, note, pageInFront: page && whole.note && !note }
    const shown = await surfaces(dw, ask, pause, folder)
    // Switched off while it was shown: the Pause still reaches the user, by the agent's words
    if (shown.status === SURFACE_OFF) return await tellPause(dw, whole, place, folder)
    journal(dw, `⏸ 停止 ${pause.n}「${ask.title}」 ${place}（${ask.session}）`)
    dw.out(`debug show: pause ${pause.n} ${place}\n${holdLine(dw, ask.session, pause)}`)
    return shown
  } finally {
    drop()
    forget()
  }
}

/**
 * Gives the agent the Pause to write on the screen itself, when the user has switched off every surface it would go to: the
 * place, the meaning and the values on standard output, and status 78.
 */
async function tellPause(dw: Dw, asked: ShowAsk, place: string, folder: string): Promise<ShownPause> {
  if (!(await writeMarkdown(dw, asked, folder))) return { status: 1 }
  dw.out(`paused: ${place}\n${readText(path.join(folder, 'note.md')) ?? ''}\n`)
  const wanted: Surface[] = [
    ...(asked.page ? (['explainer'] as const) : []),
    ...(asked.note ? (['banner'] as const) : []),
  ]
  const off = wanted.filter((surface) => !surfaceOn(dw, surface))
  dw.err(`${offLine('dw debug show', off, 'the Pause is printed above and is not on the screen')}\n`)
  return { status: SURFACE_OFF }
}

/** The same with a meaning that comes on standard input kept in FOLDER: the page and the Note each read it, once or twice. */
async function withMeaningOnFile(ask: ShowAsk, folder: string): Promise<ShowAsk> {
  if (ask.meaning !== '/dev/stdin' && ask.meaning !== '/dev/fd/0') return ask
  const text = await readStandardInput()
  if (text === undefined) return die(`${ask.meaning} could not be read: nothing changed`)
  const meaning = path.join(folder, 'meaning.md')
  writeFileSync(meaning, text)
  return { ...ask, meaning }
}

function pauseIn(json: string): Pause {
  const { n, file, shownFile, line, since, holdUntil } = objectOf(JSON.parse(json)) ?? {}
  if (typeof n !== 'number' || typeof line !== 'number')
    return die('dw debug show: packages/debug gave no Pause')
  return {
    n,
    line,
    file: textOf(file),
    shownFile: textOf(shownFile),
    since: typeof since === 'number' ? since : 0,
    holdUntil: typeof holdUntil === 'number' ? holdUntil : undefined,
  }
}

/** What is left of the Hold limit now, after the picture and the page took their time; '' without a limit. */
function holdLine(dw: Dw, session: string, { holdUntil }: Pause): string {
  if (holdUntil === undefined) return ''
  const left = holdUntil - Math.floor(dw.now() / 1000)
  return left > 0
    ? `hold: resume ${session} within ${left} s\n`
    : `hold: the Hold limit of ${session} is over: resume it now (what it held may have timed out)\n`
}

/** The Pause as a step of the section's run (issue 81). */
interface PauseStep {
  /**
   * Names the Pause by its session, its number and the second it began, as the numbers start over once every session has
   * ended: a second show of the same Pause writes its step again.
   */
  key: string
  place: string
  /** The run with this step, worked out before the page, so that the page's list and the Note's Stepper agree */
  run: WrittenRun
}

/** The step that the Pause becomes; undefined, with the reason said, when the run cannot take another one. */
function stepOf(dw: Dw, { session, title }: ShowAsk, pause: Pause): PauseStep | undefined {
  const key = `pause:${session}:${pause.n}:${pause.since}`
  const place = `${path.basename(pause.shownFile)}:${pause.line}`
  const none = { first: false, replace: '', planned: '', marked: undefined }
  const run = runWith(dw, { name: title, place, key, ...none })
  if ('value' in run) return { key, place, run: run.value }
  dw.err(`${run.refused}\n`)
  return undefined
}

/**
 * Puts the Pause on its surfaces: the page, then the Note.
 *
 * Ends the command, with the reason said, when it gave way to the user or the texts could not be made: nothing more is shown,
 * and no Pause comes into the journal.
 */
async function surfaces(dw: Dw, ask: ShowAsk, pause: Pause, folder: string): Promise<ShownPause> {
  const { status, text, step, page, picture } = await pageOfPause(dw, ask, pause, folder)
  // Beside a Note the page waits behind the Explainer button. In its place it is what the user reads
  const hidden = page === undefined || ask.pageInFront || (await hidePause(dw, page))
  // A page that the user switched off meanwhile is no failure while the Note says it all
  const ofPage = status === SURFACE_OFF && ask.note ? 0 : status
  const sofar = hidden ? ofPage : 1
  if (!ask.note) return { status: sofar, ...(ask.pageInFront && { isPageAlone: true }) }
  if (text.isLong) {
    dw.err(`debug show: the Note is long (${text.bytes} bytes): a Note is a few sentences\n`)
  }
  yieldToUser(dw)
  const shown = await showPauseNote(dw, {
    file: path.join(folder, 'note.md'),
    session: ask.session,
    title: ask.title,
    place: `${pause.shownFile}:${pause.line}`,
    step,
  })
  if (GAVE_WAY.includes(shown.status)) throw new Exit(shown.status)
  if (shown.status !== 0 && step && page && !holdsStep(dw, step)) {
    // The Note could not add the step, and the Record must not count one that the run never got
    if (await writeMarkdown(dw, ask, folder, { picture })) await correctPage(dw, ask.title, folder, page)
  }
  // The banner went meanwhile: the page behind the Explainer button is all the user has
  if (shown.status === SURFACE_OFF && page && (await raisePause(dw, page.number))) {
    return { status: sofar, isPageAlone: true }
  }
  return { ...shown, status: sofar || shown.status }
}

/** The texts of a Pause, and its page. */
interface PausePage {
  /** 0 also when no page was asked for */
  status: number
  text: PauseText
  /** The step that the page lists and the Note will be */
  step?: PauseStep
  /** The page once the HUD has drawn it without a problem */
  page?: ShownPage
  /** The file name of the picture that the page holds */
  picture?: string
}

/** Writes the page's and the Note's Markdown, with a picture of the browser, and shows the page. */
async function pageOfPause(dw: Dw, ask: ShowAsk, pause: Pause, folder: string): Promise<PausePage> {
  // Only the page holds the picture: without a page it would lie in the Record unseen
  const picture =
    ask.picture && ask.page ? await takePicture(dw, pause.n, ask.session, ask.window) : undefined
  // The gate or a failure can end this before the page is written. One that was written keeps its picture, also when a dw
  // explain --clear has put the page into the archive of its Record since
  let isShown = false
  const dropUnheld = (): void => {
    if (picture !== undefined && !isShown && !pagesHold(dw, picture)) dropPicture(dw, picture)
  }
  const forget = dw.onExit(dropUnheld)
  try {
    const markdown = (of?: PauseStep): Promise<PauseText | undefined> =>
      writeMarkdown(dw, ask, folder, { picture, step: of })
    let step = ask.step && ask.note ? stepOf(dw, ask, pause) : undefined
    let text = await markdown(step)
    // The Note's text is known now. A step that the run cannot take is none, and the page does not count it
    if (text && step && !canTake(dw, step.run, path.join(folder, 'note.md'))) {
      dw.err('debug show: this Pause is shown without a step (see the line above)\n')
      step = undefined
      text = await markdown()
    }
    if (!text) throw new Exit(1)
    const made = { text, ...(step && { step }) }
    if (!ask.page) return { status: 0, ...made }
    yieldToUser(dw)
    if (!dividePage(dw, folder)) throw new Exit(1)
    let page: ShownPage | undefined
    const status = await contained(async () => {
      page = await explainPause(dw, folder, ask.title, ask.pageInFront ? 'front' : 'behind')
      return page.status
    }, dw.err)
    isShown = status === 0
    if (GAVE_WAY.includes(status)) throw new Exit(status)
    return {
      status,
      ...made,
      ...(picture !== undefined && { picture }),
      ...(status === 0 && page && { page }),
    }
  } finally {
    forget()
    dropUnheld()
  }
}

/** What packages/debug says of the text that it wrote. */
interface PauseText {
  /** The agent's meaning is longer than a Note should be */
  isLong: boolean
  bytes: number
}

/** Has packages/debug write page.md and note.md into FOLDER. Undefined when it could not. */
async function writeMarkdown(
  dw: Dw,
  { title, meaning }: ShowAsk,
  folder: string,
  { picture, step }: { picture?: string | undefined; step?: PauseStep | undefined } = {},
): Promise<PauseText | undefined> {
  const steps = path.join(folder, 'steps.json')
  if (step) writeFileSync(steps, `${JSON.stringify(step.run)}\n`)
  const made = await runDebug(dw, [
    'show-markdown',
    '--scratch',
    folder,
    `--title=${title}`,
    `--meaning=${meaning}`,
    ...(picture === undefined ? [] : [`--picture=${picture}`]),
    ...(step ? [`--steps=${steps}`] : []),
  ])
  if (made.status !== 0) return undefined
  const { noteIsLong, meaningBytes } = objectOf(JSON.parse(made.stdout)) ?? {}
  return { isLong: noteIsLong === true, bytes: Number(meaningBytes ?? 0) }
}

/** Whether the run can hold the text of the step, and the Note's page can be made with it. Says why not. */
function canTake(dw: Dw, run: WrittenRun, text: string): boolean {
  let refusal = tooMuchText(dw, run, text)
  if (refusal === undefined) {
    const stepper = stepperData(dw, run, text)
    if ('refused' in stepper) refusal = stepper.refused
  }
  if (refusal !== undefined) dw.err(`${refusal}\n`)
  return refusal === undefined
}

function holdsStep(dw: Dw, { key }: PauseStep): boolean {
  const found = runOnFile(dw)
  return found.kind === 'run' && found.run.steps.some((one) => one.key === key)
}

/**
 * Shows the page of the Pause again as FOLDER has it now, without its list of steps.
 *
 * Only while the page still holds this Pause (issue 116). The correction leaves the panel as it is: another page may be in
 * front by now.
 */
async function correctPage(dw: Dw, title: string, folder: string, page: ShownPage): Promise<void> {
  if (!dividePage(dw, folder)) return
  const quiet = { ...dw, out: (): void => {} }
  const correct = async (): Promise<number> => (await explainPause(quiet, folder, title, page)).status
  const status = await contained(correct, dw.err)
  if (status !== 0) return
  dw.err(
    "debug show: the Pause's step could not be added (see above): its page is shown again without the step list\n",
  )
}
