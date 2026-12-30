import { appendFileSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { isUtf8 } from 'node:buffer'
import { randomUUID } from 'node:crypto'
import path from 'node:path'

import { match } from 'ts-pattern'

import { readCode } from '../codeLinks/index.ts'
import type { Dw } from '../dw.ts'
import { die, Exit } from '../exit.ts'
import { ensureHud } from '../hud/launch.ts'
import { markNarration } from '../narration/status.ts'
import { clearUnkeptNote } from '../note/shown.ts'
import { clockTime } from '../os/clock.ts'
import { fileSize, isFile, readBody, readJson, remove, replaceFile, works } from '../os/files.ts'
import { fieldsOf, textOf } from '../os/json.ts'
import { holdLock } from '../os/lock.ts'
import { shellWord } from '../os/shell.ts'
import { readStandardInput } from '../os/stdin.ts'
import { savePage } from '../record/page.ts'
import { isPending, markPending, recordAgain, savePending, unmarkPending } from '../record/pending.ts'
import { recordDir } from '../record/store.ts'
import { panelAtBegin, panelRefusal } from '../session/panel.ts'
import { preparedStepGate } from '../session/preparedStep.ts'
import { hiddenNote } from '../session/state.ts'
import { stopGate } from '../session/stop.ts'
import { offLine, surfaceOn, SURFACE_OFF } from '../session/surfaces.ts'
import type { PageRequest } from './arguments.ts'
import { filterMarkdown, firstHeading, problemLines } from './filter.ts'
import { numberedTitle } from './numberedTitle.ts'
import { buildPage, templateFile } from './page.ts'
import {
  EMPTY_INDEX,
  indexFile,
  listedPage,
  pageHoldsBuild,
  pageHtml,
  pageSource,
  panelPage,
  readPanel,
  type Panel,
} from './panel.ts'
import { pageOnScreen } from './reading.ts'
import { ensureLibraries } from './vendor.ts'

/** What dw explain says, and how it ends, for a page that is in the panel. */
export interface ShownPage {
  /**
   * 0: the reader has the page, or finds it when they open it again. 1: it has a problem, or its Record could not keep
   * it. 3: the panel did not say that it rendered
   */
  status: number
  number: number
  /** The id of its build */
  build: string
}

/** A page's place in the panel, found under the explainer's lock before anything is written. */
export interface PagePlace {
  number: number
  /** The page the panel showed, 0 for none */
  shown: number
  /** A page that is there is written again */
  rewrites: boolean
  /** The page it lies over */
  under?: number
  /** What it is stacked over for the first time */
  over?: { page: number; asked?: string; selection?: string }
  section: string
}

/** A page that is in the panel and, unless `recorded` is false, in its Record. */
interface PublishedPage extends PagePlace {
  title: string
  build: string
  /** The Record it goes into, undefined when the walkthrough is kept in none */
  record: string | undefined
  recorded: boolean
}

/**
 * Shows a long explanation as a page in the HUD's Explainer, keeps it in the Record, and waits until the panel says that
 * it rendered: a broken diagram is caught here, not by the reader.
 *
 * Pages are numbered and kept, so the reader can go back. Dies, with nothing changed, for a source that cannot be read,
 * audience markers that do not pair, a Record that is not the one being recorded, and a panel that another walkthrough
 * has taken. Called by dw explain, and by the commands whose result is a page: a Pause and dw diff show.
 */
export async function showPage(dw: Dw, request: PageRequest): Promise<ShownPage> {
  // Whose panel it is, before any wait
  const began = panelAtBegin(dw)
  const source = await readSource(dw, request.source)
  // A page takes no keyboard: it is shown also while the user types (issue 96)
  stopGate(dw)
  if (!(await ensureHud(dw))) throw new Exit(3)
  await ensureLibraries(dw)
  mkdirSync(path.join(dw.paths.explain, 'pages'), { recursive: true })
  // Each build has an id of its own, and its report a file: a call never waits for, or removes, the report of another
  // (issue 10). Its own goes however the call ends
  const build = randomUUID().toUpperCase()
  const dropReport = (): void => void works(() => remove(reportFile(dw, build)))
  const forget = dw.onExit(dropReport)
  try {
    // From the page's number to its place in the Record, one writer at a time: two calls at once would take the same
    // number and write over each other's page
    const lock = await holdLock(dw, path.join(dw.paths.explain, '.dw-lock'))
    if (!lock) throw new Exit(1)
    let page: PublishedPage
    try {
      page = await publishPage(dw, request, { text: source, build, began })
    } finally {
      lock.release()
    }
    const { number } = page
    // Read once the lock is let go, while the reader has the page: gh can be slow. What it found is said last
    const report = await readCode(dw, {
      text: number,
      file: pageSource(dw, number),
      mode: 'names',
      again: `page again (--page ${number})`,
      ...(request.byDw && { byDw: true }),
    })
    const status = page.recorded ? await confirmPage(dw, page) : sayNotRecorded(dw, page, request)
    dw.out(report)
    return { status, number, build }
  } finally {
    dropReport()
    forget()
  }
}

/**
 * The bytes of the page's source, read once, its audience markers checked: a marker without its partner, or written
 * another way, leaves the page, its build and the Record as they were.
 */
async function readSource(dw: Dw, source: string): Promise<Buffer> {
  const standardInput = source === '-' || source === '/dev/stdin'
  if (!standardInput && !isFile(source)) die(`no such file: ${source}`)
  if (!isFile(templateFile(dw))) die(`page template missing: ${templateFile(dw)}`)
  const label = standardInput ? '(standard input)' : source
  let bytes: Buffer | undefined
  if (standardInput) bytes = await readStandardInput()
  else works(() => (bytes = readFileSync(source)))
  // One that cannot be read is no empty page
  if (bytes === undefined) return die(`${label} could not be read: nothing changed`)
  if (!isUtf8(bytes)) die(`${label} is not UTF-8: nothing changed`)
  const { problems, failed } = filterMarkdown(bytes.toString('utf8'), 'hud')
  if (failed) {
    dw.err(problemLines(label, problems))
    die(
      'an audience marker without its partner or written another way (HANDOUT_MARKER): nothing changed; fix the markers and run the command again',
    )
  }
  return bytes
}

/** Dies when the page belongs to a Record that is not the one being recorded (--record). */
export function checkBoundRecord(record: string | undefined, running: string | undefined): void {
  if (record === undefined || (running !== undefined && path.basename(running) === record)) return
  die(
    `--record: this page belongs to the record ${shellWord(record)}, which is not the one being recorded now: nothing changed`,
  )
}

/**
 * Gives the page its number and puts it into the panel and then into the Record, all under the explainer's lock.
 *
 * The steps, in this order (the model of the explain protocol describes them): whose panel it is; the page an ended dw
 * explain left; the number; the Markdown; the mark; the build, which lists the page; the save in the Record; the mark goes.
 * Dies with nothing changed until the Markdown is written. Called by `showPage`, which holds the lock.
 */
export async function publishPage(
  dw: Dw,
  request: PageRequest,
  { text, build, began }: { text: Buffer; build: string; began: string },
): Promise<PublishedPage> {
  const { explain, home } = dw.paths
  // The Record first, then whose panel it is: dw end removes the two in the other order and without this lock, so a page
  // never goes on with no Record because its walkthrough is ending
  const record = recordDir(dw)
  // Before the mark is read: it is the walkthrough's that has the panel, too
  const refusal = panelRefusal(dw, began)
  if (refusal !== undefined) die(`${refusal}: nothing changed`)
  // One that could not be saved was named with its retry, and this page goes on. After dw end only the build that the
  // mark names can still be saved: while the mark stays, nothing changes
  if ((await savePending(dw)) === 'unsaved' && isPending(dw)) {
    die('nothing changed: record the page above with dw record first, then run this command again')
  }
  // Looked at before the panel was even started, and again here, where the answer can no longer change
  checkBoundRecord(request.record, record)
  const pointer = path.join(home, 'record_dir')
  if (record === undefined && fileSize(pointer) > 0) {
    die(
      `the Record being recorded, ${readBody(pointer)}, is gone: nothing changed. Put its folder back, or run dw record <new name> (it saves every page of the panel), then run this command again`,
    )
  }
  if (!isFile(indexFile(dw))) replaceFile(indexFile(dw), EMPTY_INDEX)
  const place = placePage(dw, request)
  const { number, shown, under } = place
  if (request.expectedBuild !== undefined && request.page !== undefined) {
    if (!pageHoldsBuild(dw, number, request.expectedBuild)) {
      die(`page ${number} no longer holds this Pause: leaving the page as it is`)
    }
  }
  // A prepared step gives way here for the last time: nothing is written yet
  preparedStepGate(dw)
  const markdown = pageSource(dw, number)
  const written = works(() => {
    // A dw explain --clear that had the lock before this one took the folder away
    mkdirSync(path.dirname(markdown), { recursive: true })
    replaceFile(markdown, text, 0o600)
  })
  if (!written) {
    die(`the page could not be written to ${markdown}: page ${number} stays as it was`)
  }
  const title = request.title ?? (firstHeading(text.toString('utf8'), 'hud') || numberedTitle(number))
  markNarration(dw)
  // A Note belongs to what the page before was about. Every Note stays under a Stacked page: the reader comes back to
  // where they were
  if (request.page === undefined && under === undefined) works(() => clearUnkeptNote(dw))
  // In place before the page is listed: the panel takes the page and steps behind the app in one moment
  if (request.back) works(() => writeFileSync(path.join(explain, 'visibility-request'), 'back'))
  // Before the page is listed too: the pairs of the page that had this number never answer for this one (issue 176)
  await readCode(dw, {
    text: number,
    file: markdown,
    origin: `page-${number}`,
    mode: 'pairs',
    locals: request.locals ?? [],
  })
  // Ended from here to the Record's answer, this command leaves the panel ahead of the Record: the mark says which page
  // to save
  if (record !== undefined) markPending(dw, { number, build, record })
  const built = buildPage(dw, {
    number,
    title,
    section: place.section,
    source: markdown,
    current: request.page !== undefined && shown !== 0 ? shown : number,
    buildId: build,
    ...(place.over && { over: place.over }),
  })
  match(built)
    .with({ kind: 'built' }, () => {})
    .with({ kind: 'indexNotWritten' }, () => {
      unmarkPending(dw)
      die(
        `page ${number} was built, but the explainer's index (${indexFile(dw)}) could not be updated: run the command again`,
      )
    })
    // Its markers were checked before the Markdown was written
    .with({ kind: 'htmlNotWritten' }, { kind: 'markers' }, () => {
      unmarkPending(dw)
      die(
        `page ${number} could not be built (its HTML could not be written in ${explain}/pages): the panel does not list it; run the command again`,
      )
    })
    .exhaustive()
  const line = `${clockTime(dw.now())} explain: page ${number} ${title}\n`
  works(() => appendFileSync(path.join(home, 'narration.log'), line))
  const given = request.title ?? ''
  const recorded =
    record === undefined || (await savePage(dw, { number, title, source: markdown, given, record }))
  unmarkPending(dw)
  return { ...place, title, build, record, recorded }
}

/**
 * The number that the page takes, and what the index says about it. Dies, with nothing changed, when it is to stand in
 * the place of a page that is not there, or over one.
 *
 * Under the explainer's lock: the pages, and what was selected on them, could be cleared until then.
 */
export function placePage(dw: Dw, request: PageRequest): PagePlace {
  const panel = readPanel(dw)
  if (!panel) {
    return die(
      `nothing changed: the explainer's index (${indexFile(dw)}) cannot be read. Fix: check its permissions, or run dw explain --clear (the pages' sources stay in ${dw.paths.explain}/cleared), then run this command again`,
    )
  }
  const { current: shown } = panel
  const replacesNewest = Boolean(request.replace) && shown !== 0
  const newest = Math.max(0, ...panel.entries.map((entry) => panelPage(entry)?.number ?? 0))
  const number = request.page ?? (replacesNewest ? shown : newest + 1)
  if (request.page !== undefined && !listedPage(panel, number)) die(`there is no page ${number}`)
  const over = request.over && stackPlace(dw, panel, request.over)
  // A Stacked page that is written again stays where it is
  const listed = listedPage(panel, number)
  const under = over?.page ?? listed?.over
  return {
    number,
    shown,
    rewrites: request.page !== undefined || replacesNewest,
    ...(under !== undefined && { under }),
    ...(over && { over }),
    section: sectionOf(dw, panel, request, number, under),
  }
}

/**
 * The section a page belongs to: a corrected page stays in its own, a Stacked page belongs to that of the page it
 * explains, any other to the one that is on (dw step).
 */
function sectionOf(
  dw: Dw,
  panel: Panel,
  request: PageRequest,
  number: number,
  under: number | undefined,
): string {
  if (request.page !== undefined) return listedPage(panel, number)?.section ?? ''
  if (under !== undefined) return listedPage(panel, under)?.section ?? ''
  return readBody(path.join(dw.paths.home, 'step'))
}

/** The page to stack over, and the words of the selection as the HUD wrote them at the press of Explain. */
function stackPlace(
  dw: Dw,
  panel: Panel,
  over: { page: number; selection?: string },
): { page: number; asked?: string; selection?: string } {
  if (!listedPage(panel, over.page)) {
    die(`nothing changed: there is no page ${over.page} to stack a page over`)
  }
  if (over.selection === undefined) return over
  const { page, asked } = fieldsOf(
    readJson(path.join(dw.paths.explain, 'selections', `${over.selection}.json`)),
  )
  const words = page === over.page ? textOf(asked).replace(/\p{Cc}+/gu, ' ') : ''
  if (words === '') {
    die(
      `nothing changed: there is no selection ${over.selection} (its pages were cleared, or the number is another one). Use --over ${over.page} for the page alone`,
    )
  }
  return { ...over, asked: [...words].slice(0, 200).join('') }
}

/**
 * The page is in the panel, and its Record could not keep it: names the command that records it. Running the same command
 * again would add another page.
 */
function sayNotRecorded(dw: Dw, { number, record }: PublishedPage, request: PageRequest): number {
  const retry = recordAgain(pageSource(dw, number), number, record ?? '', request.title ?? '')
  dw.out(
    `explainer: page ${number} is shown, but the record could not keep it (see above): record it with: ${retry}\n`,
  )
  return 1
}

const reportFile = (dw: Dw, build: string): string => path.join(dw.paths.explain, 'rendered', `${build}.json`)

/**
 * Waits until the panel reports the page's own build, 10 s at most, and says what came of it.
 *
 * A page rewritten where the reader does not have it before them, as the HUD says, is not waited for: nobody draws it.
 */
export async function confirmPage(dw: Dw, page: PublishedPage): Promise<number> {
  const { number, title, build, under, shown, rewrites, record } = page
  if (rewrites && number !== (pageOnScreen(dw, 'top') ?? shown)) {
    dw.out(`explainer: page ${number} rewritten (${title}); the reader sees it when they open it again\n`)
    return 0
  }
  const report = await waitForReport(dw, number, build)
  if (!report && !surfaceOn(dw, 'explainer')) {
    // Without a Record the page lies in the panel alone, and comes up there with the switch
    const where = record === undefined ? 'kept in the panel' : 'saved in the Record'
    dw.err(
      `${offLine(dw, 'dw explain', ['explainer'], `page ${number} is ${where} and is not on the screen`)}\n`,
    )
    return SURFACE_OFF
  }
  if (!report) {
    dw.out(
      `explainer: page ${number} written, but the panel did not confirm it rendered (HUD closed?): ${pageHtml(dw, number)}\n`,
    )
    return 3
  }
  const { diagrams, errors } = report
  const problems = Array.isArray(errors) ? errors : []
  hiddenNote(dw, 'the page')
  if (problems.length > 0) {
    dw.out(
      `explainer: page ${number} shown with ${problems.length} problem(s): fix the source, then dw explain <file> --page ${number}\n`,
    )
    for (const problem of problems) dw.out(`  - ${String(problem).replace(/\p{Cc}/gu, '')}\n`)
    return 1
  }
  const over = under === undefined ? '' : ` over page ${under}`
  dw.out(`explainer: page ${number} shown${over} (${title}; diagrams: ${Number(diagrams ?? 0)})\n`)
  return 0
}

/**
 * The panel's report of one build of a page; undefined when none came. Both the page and the build have to match, in the
 * build's own file, or in rendered.json, which is all that an older HUD writes.
 */
export async function waitForReport(
  dw: Dw,
  number: number,
  build: string,
): Promise<Record<string, unknown> | undefined> {
  const files = [reportFile(dw, build), path.join(dw.paths.explain, 'rendered.json')]
  for (let look = 0; look <= 200; look++) {
    if (look > 0) await dw.sleep(50)
    const report = files
      .map((file) => fieldsOf(readJson(file)))
      .find((one) => one['page'] === number && one['buildId'] === build)
    // Switched off meanwhile: it is not before the user, also when the panel has drawn it. The switch is read after the
    // report: read before it, a press between the two would leave a page that counts as shown (issue 377)
    if (!surfaceOn(dw, 'explainer')) return undefined
    if (report) return report
  }
  return undefined
}
