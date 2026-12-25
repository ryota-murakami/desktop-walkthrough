import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'

import type { Dw } from '../dw.ts'
import { contained, die, Exit } from '../exit.ts'
import { ensureHud } from '../hud/launch.ts'
import { runOnFile, runWith, stepperData, tooMuchText, type WrittenRun } from '../note/steps.ts'
import { isFile, works } from '../os/files.ts'
import { objectOf, textIn } from '../os/json.ts'
import { journal } from '../record/store.ts'
import { gate, yieldToUser } from '../session/gate.ts'
import { isAtPlace, type ExpectedPlace } from './pauseArguments.ts'
import { showPauseNote } from './pauseNote.ts'
import { dividePage, explainPause, hidePause, pagesHold, type PageBuild } from './pausePage.ts'
import { dropPicture, takePicture } from './picture.ts'
import { runDebug } from './program.ts'

const USAGE =
  'usage: dw debug show <name> --title "<title>" --meaning <file.md> [--values a,b.c,expr] [--shot <w-ID>|--no-shot] [--no-page] [--no-note] [--no-step]'

/** The statuses of a command that gave way: to a message or typing, to a card that is over, to Stop. */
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
}

/** How dw debug show ended. */
export interface ShownPause {
  status: number
  /** The id of the Note that it put on screen */
  note?: string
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
  return (await showPause(dw, showAsk(args))).status
}

function showAsk(args: readonly string[]): ShowAsk {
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
export async function showPause(dw: Dw, ask: ShowAsk, expected?: ExpectedPlace): Promise<ShownPause> {
  if (!isFile(ask.meaning)) die(`no such file: ${ask.meaning}`)
  await gate(dw)
  if (!(await ensureHud(dw))) throw new Exit(3)
  // It holds the paused file's text: it goes with the command however that ends, by a signal too
  let folder = ''
  if (!works(() => (folder = mkdtempSync(path.join(tmpdir(), 'dw-debug.')))))
    die('no scratch folder could be made (mktemp failed: is the disk full?): nothing changed')
  const drop = (): void => rmSync(folder, { recursive: true, force: true })
  const forget = dw.onExit(drop)
  try {
    // The position, the stack and the values, chosen and cut, each as it is and as a Handout shows it. In one word: a value
    // that begins with a dash is no option
    const values = ask.values === '' ? [] : [`--values=${ask.values}`]
    const read = await runDebug(dw, ['show', ask.session, '--scratch', folder, ...values])
    if (read.status !== 0) return { status: 1 }
    const pause = pauseIn(read.stdout)
    const place = `${pause.shownFile}:${pause.line}`
    const full = `${pause.file}:${pause.line}`
    if (expected && !isAtPlace(dw, ask.session, { place, full }, expected)) return { status: 4 }
    // Reading the IDE took a while. Measured against what the gate saw at the start: a message sent meanwhile counts
    yieldToUser(dw)
    const shown = await surfaces(dw, ask, pause, folder)
    if (GAVE_WAY.includes(shown.status)) return shown
    journal(dw, `⏸ 停止 ${pause.n}「${ask.title}」 ${place}（${ask.session}）`)
    dw.out(`debug show: pause ${pause.n} ${place}\n${holdLine(dw, ask.session, pause)}`)
    return shown
  } finally {
    drop()
    forget()
  }
}

function pauseIn(json: string): Pause {
  const { n, file, shownFile, line, since, holdUntil } = objectOf(JSON.parse(json)) ?? {}
  if (typeof n !== 'number' || typeof line !== 'number')
    return die('dw debug show: packages/debug gave no Pause')
  return {
    n,
    line,
    file: textIn(file),
    shownFile: textIn(shownFile),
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

/** Puts the Pause on its surfaces: the page, then the Note. */
async function surfaces(dw: Dw, ask: ShowAsk, pause: Pause, folder: string): Promise<ShownPause> {
  // Only the page holds the picture: without a page it would lie in the Record unseen
  const picture =
    ask.picture && ask.page ? await takePicture(dw, pause.n, ask.session, ask.window) : undefined
  const markdown = (step?: PauseStep): Promise<PauseText | undefined> =>
    writeMarkdown(dw, ask, folder, picture, step)
  let step = ask.step && ask.note ? stepOf(dw, ask, pause) : undefined
  let text: PauseText | undefined
  let page: PageBuild | undefined
  let status = 0
  // Until the page holds it, the picture goes with whatever ends the command
  const forget = dw.onExit(() => dropPicture(dw, picture))
  try {
    text = await markdown(step)
    // The Note's text is known now. A step that the run cannot take is none, and the page does not count it
    if (text && step && !canTake(dw, step.run, path.join(folder, 'note.md'))) {
      dw.err('debug show: this Pause is shown without a step (see the line above)\n')
      step = undefined
      text = await markdown()
    }
    if (!text) return dropped(dw, picture, 1)
    if (ask.page) {
      yieldToUser(dw)
      if (!dividePage(dw, folder)) return dropped(dw, picture, 1)
      const explained = await contained(async () => {
        const made = await explainPause(dw, folder, ask.title)
        page = made.page
        return made.status
      }, dw.err)
      // The user has sent a message or pressed Stop: nothing more is shown, and no Pause is in the journal
      if (GAVE_WAY.includes(explained)) return dropped(dw, picture, explained)
      status = explained
      // A page that was written (the HUD closed, the Record not written) keeps its picture
      if (status !== 0 && picture !== undefined && !pagesHold(dw, picture)) dropPicture(dw, picture)
    }
  } catch (error) {
    dropPicture(dw, picture)
    throw error
  } finally {
    forget()
  }
  if (page && !(await hidePause(dw, page))) status = 1
  if (!ask.note) return { status }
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
  if (GAVE_WAY.includes(shown.status)) return shown
  if (shown.status !== 0 && step && page && !holdsStep(dw, step)) {
    if (await markdown()) await withoutList(dw, ask, folder, page)
  }
  return { ...shown, status: status || shown.status }
}

/** Removes the picture of a page that was never made. */
function dropped(dw: Dw, picture: string | undefined, status: number): ShownPause {
  dropPicture(dw, picture)
  return { status }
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
  picture: string | undefined,
  step: PauseStep | undefined,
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
 * Shows the page of the Pause again without its list of steps: the Note could not add the step, and the Record must not
 * count one that the run never got.
 *
 * Only while the page still holds this Pause (issue 116). The correction leaves the panel as it is: another page may be in
 * front by now.
 */
async function withoutList(dw: Dw, { title }: ShowAsk, folder: string, page: PageBuild): Promise<void> {
  if (!dividePage(dw, folder)) return
  const status = await contained(async () => (await explainPause(dw, folder, title, page)).status, dw.err)
  if (status !== 0) return
  dw.err(
    "debug show: the Pause's step could not be added (see above): its page is shown again without the step list\n",
  )
}
