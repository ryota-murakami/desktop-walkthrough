import {
  appendFileSync,
  copyFileSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'

import type { Dw } from '../dw.ts'
import { die, Exit } from '../exit.ts'
import { digestOf, ensureLibraries, LIBRARIES, type Library } from '../explain/vendor.ts'
import { clockTime } from '../os/clock.ts'
import { isFile, isFolder, isLink, plainOrAbsent, readBody, reasonOf, works } from '../os/files.ts'
import { holdLock, type Lock } from '../os/lock.ts'
import { pageNames } from '../record/entries.ts'
import { recordDir, recordPages } from '../record/store.ts'
import { type ExportedRecord, refuseOddEntry, type StagedPages, stagePages } from './pages.ts'
import { buildLog, copyRenderer, handoutLog, publishLog, render, type RendererResult } from './renderer.ts'
import { printable, stopExport } from './stop.ts'
import {
  exportLock,
  isReplaced,
  refuseForeignFile,
  refuseTarget,
  snapshotOf,
  type Target,
  targetOf,
} from './target.ts'

/** How long a signal waits for the line of a renderer that has put its Handout in place: it still compares and reads. */
const LINE_WAIT_MS = 5000

/** What the renderer says of a Handout that is there. */
type Published = RendererResult & { ok: true }

/** The renderer's time limit for one page. packages/handout/src/constants.ts has both; scripts/check compares them. */
export const HANDOUT_PAGE_LIMIT_MS = 30_000
/** The renderer's time limit for the whole export. */
export const HANDOUT_RUN_LIMIT_MS = 600_000

/**
 * `dw handout [<record>] [--out <path>]`: writes the pages of a Record as one HTML file to share, in the order and with
 * the look of the Explainer.
 *
 * Why it exists: a colleague who did not watch the walkthrough reads its pages in any browser, checked for secrets,
 * pictures that are missing and diagrams that did not draw. The way: the Record's pages, each built for a Handout in a
 * scratch folder (`stagePages`); input.json; the renderer (handout/main.swift) with the builder (packages/handout), which
 * checks and publishes the file; its result as lines for the agent. Whatever stops an export has one line with a code
 * (references/handout.md) and leaves the target as it was. Called by the agent.
 *
 * @param libraries - Those of a test.
 */
export async function handout(
  dw: Dw,
  args: string[],
  libraries: readonly Library[] = LIBRARIES,
): Promise<number> {
  const { name, out } = readArguments(args)
  const record = exportedRecord(dw, name)
  if (isLink(path.join(record.folder, 'pages'))) {
    stopExport(
      dw,
      'HANDOUT_RECORD',
      `${record.name}'s pages/ is a symbolic link: put the Record's own pages folder in its place, then export again`,
    )
  }
  const target = targetOf(dw, record.folder, out)
  dw.out(`${printable(`handout: record ${record.name} (${record.folder})`)}\n`)
  refuseTarget(dw, target)
  await withCode(dw, record, () => publish(dw, record, target, libraries))
  return 0
}

/**
 * Runs the work of an export. What ends it without a code, as a disk that is full, gets one: references/handout.md promises
 * a code for every export that stops. Of such an error the paths are left out, which can hold the title of a page.
 */
async function withCode<Result>(
  dw: Dw,
  record: ExportedRecord,
  work: () => Promise<Result>,
): Promise<Result> {
  try {
    return await work()
  } catch (error) {
    if (error instanceof Exit) throw error
    return stopExport(
      dw,
      'HANDOUT_RECORD',
      `${record.name} could not be exported (${reasonOf(error)}): nothing was published. Put that right, then export again`,
    )
  }
}

/** Makes the Handout, puts it at the target and says so, one export of a Record and of a target at a time. */
async function publish(
  dw: Dw,
  record: ExportedRecord,
  target: Target,
  libraries: readonly Library[],
): Promise<void> {
  const locks = await lockExport(dw, record, target)
  try {
    // Another export may just have written it, or another program replaced it, during the wait
    refuseTarget(dw, target)
    refuseForeignFile(dw, target)
    const targetSnapshot = snapshotOf(target.file)
    refuseUnlistedPages(dw, record)
    await ensureLibraries({ ...dw, err: () => {} }, {}, libraries)
    let written: Promise<void> | undefined
    // A signal once the Handout is in its place, and before the renderer's line: nobody would hear of it. Looked at after the
    // scratch folder went, right before the end of dw stops the renderer
    dw.onExit(async () => {
      if (isReplaced(target, targetSnapshot)) await Promise.race([written, dw.sleep(LINE_WAIT_MS)])
    })
    await inScratchFolder(dw, async (scratch) => {
      copyLibraries(dw, scratch, libraries)
      const staged = await stagePages(dw, record, scratch)
      refuseMarkerErrors(dw, staged)
      const input = {
        v: 1,
        record: { name: record.name, dir: record.folder },
        explainDir: path.join(scratch, 'explain'),
        template: path.join(dw.paths.plugin, 'explainer/page.html'),
        out: target.file,
        log: path.join(scratch, 'handout.log'),
        limits: { pageMs: pageLimitMs(dw), runMs: HANDOUT_RUN_LIMIT_MS },
        // The renderer looks whether this process is there: once it is gone, nothing is published
        parentPid: process.pid,
        targetSnapshot,
        pages: staged.pages,
      }
      written = runRenderer(dw, scratch, input).then((result) =>
        sayWritten(dw, record, target, staged, result),
      )
      await written
    })
  } finally {
    for (const lock of locks) lock.release()
  }
}

function readArguments(args: readonly string[]): { name: string; out: string | undefined } {
  const asked = { name: '', out: undefined as string | undefined }
  for (let at = 0; at < args.length; at++) {
    const word = args[at]!
    if (word === '--out') asked.out = args[++at] || die('--out needs a path')
    else if (word.startsWith('-')) die('usage: dw handout [<record>] [--out <path>]')
    else asked.name = word
  }
  return asked
}

function exportedRecord(dw: Dw, name: string): ExportedRecord {
  if (name === '') {
    const folder = defaultRecord(dw) ?? die('there is no record to export yet (dw records lists them)')
    return { name: path.basename(folder), folder }
  }
  if (name.includes('/') || name.startsWith('.')) {
    die('a record name is a plain folder name (dw records lists them)')
  }
  const folder = path.join(dw.paths.records, name)
  if (!isFile(path.join(folder, 'journal.md'))) die(`no such record: ${folder} (dw records lists them)`)
  return { name, folder }
}

/**
 * The Record that is exported when none is named: the one of the walkthrough that runs, else the last one that was
 * started, resumed or named, else the one whose journal changed last (Records from before that pointer).
 */
function defaultRecord(dw: Dw): string | undefined {
  const running = recordDir(dw)
  if (running !== undefined) return running
  const last = readBody(path.join(dw.paths.home, 'last_record'))
  if (last !== '' && isFolder(last)) return last
  let names: string[] = []
  works(() => (names = readdirSync(dw.paths.records)))
  let newest: { folder: string; at: number } | undefined
  for (const name of names.toSorted()) {
    const folder = path.join(dw.paths.records, name)
    const journal = path.join(folder, 'journal.md')
    if (name.startsWith('.') || !isFile(journal)) continue
    const at = statSync(journal).mtimeMs
    if (!newest || at > newest.at) newest = { folder, at }
  }
  return newest?.folder
}

/**
 * One export at a time for a Record and for a target: always the Record's lock first, so two exports never wait for each
 * other in a circle.
 */
async function lockExport(dw: Dw, record: ExportedRecord, target: Target): Promise<Lock[]> {
  mkdirSync(path.join(dw.paths.home, 'locks'), { recursive: true })
  const options = { wait: 120, quiet: true }
  const ofRecord = await holdLock(dw, exportLock(dw, 'record', record.folder), options)
  if (!ofRecord) {
    stopExport(
      dw,
      'HANDOUT_RECORD',
      `another export of ${record.name} is already running: export again in a moment`,
    )
  }
  const ofTarget = await holdLock(dw, exportLock(dw, 'target', target.file), options)
  if (!ofTarget) {
    ofRecord.release()
    stopExport(
      dw,
      'HANDOUT_OUT_EXISTS',
      `another export is already writing ${target.shown}: export again in a moment`,
    )
  }
  return [ofTarget, ofRecord]
}

/** Ends the export for a page that no list holds, and for a Record without a page, in this order: one can hide the other. */
function refuseUnlistedPages(dw: Dw, record: ExportedRecord): void {
  if (pageNames(record.folder).some((name) => /^[0-9][^]*-[^]*\.md$/.test(name) && name.includes('\n'))) {
    stopExport(
      dw,
      'HANDOUT_RECORD',
      `a page file of ${record.name} has a line break in its name: rename it (pages/NN-title.md), then export again`,
    )
  }
  refuseOddEntry(dw, record)
  if (recordPages(dw, record.folder).length > 0) return
  stopExport(
    dw,
    'HANDOUT_EMPTY',
    `${record.name} has no pages: pages shown with dw explain while it records end up here`,
  )
}

/** Runs WORK with a scratch folder, which goes however the call ends: it holds copies of the pages. */
async function inScratchFolder<Result>(dw: Dw, work: (folder: string) => Promise<Result>): Promise<Result> {
  let folder = ''
  if (!works(() => (folder = mkdtempSync(path.join(dw.env['TMPDIR'] || tmpdir(), 'dw-handout.'))))) {
    stopExport(
      dw,
      'HANDOUT_RENDERER',
      'no scratch folder could be made (mktemp -d failed: is the disk full?): nothing was read or written',
    )
  }
  const cleanUp = (): void => {
    const log = path.join(folder, 'handout.log')
    // Ended while the renderer ran: how far it came
    if (isFile(log)) publishLog(dw, log)
    // A renderer that a signal left alone writes in it until it looks for dw, a second at most
    works(() => rmSync(folder, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 }))
  }
  const forget = dw.onExit(cleanUp)
  try {
    return await work(folder)
  } finally {
    cleanUp()
    forget()
  }
}

/**
 * Copies the libraries that draw the pages into the scratch folder: WebKit loads no script through a link that leads out of
 * the folder it may read. The digest is taken of the copy, which is what the renderer loads.
 */
function copyLibraries(dw: Dw, scratch: string, libraries: readonly Library[]): void {
  mkdirSync(path.join(scratch, 'explain/vendor'), { recursive: true })
  for (const { name, url, sha256 } of libraries) {
    const copy = path.join(scratch, 'explain/vendor', name)
    works(() => copyFileSync(path.join(dw.paths.explain, 'vendor', name), copy))
    if (digestOf(copy) === sha256) continue
    stopExport(
      dw,
      'HANDOUT_VENDOR',
      `${name} is missing or not the version dw expects (from ${url}): check the network, then run dw doctor`,
    )
  }
}

/** Says every marker error of every page at once. A page is named by its number: its file name is made from its title. */
function refuseMarkerErrors(dw: Dw, { problems }: StagedPages): void {
  const errors = problems.filter(({ problem }) => problem.kind === 'error')
  if (errors.length === 0) return
  for (const { page, problem } of errors) {
    dw.out(`handout: HANDOUT_MARKER page ${page}:${problem.line}: ${problem.text}\n`)
  }
  throw new Exit(1)
}

/**
 * The time limit of one page. `DW_HANDOUT_PAGE_LIMIT_MS` stands over it for the checks, which render several at a time;
 * anything but a whole number from 1 with nine digits at most is no limit.
 */
function pageLimitMs(dw: Dw): number {
  const asked = dw.env['DW_HANDOUT_PAGE_LIMIT_MS'] ?? ''
  return /^[0-9]{1,9}$/.test(asked) && Number(asked) > 0 ? Number(asked) : HANDOUT_PAGE_LIMIT_MS
}

/** Hands the renderer its input and gives what it published. Ends the export, with its reasons said, when it did not. */
async function runRenderer(
  dw: Dw,
  scratch: string,
  input: { log: string; pages: readonly unknown[] },
): Promise<Published> {
  const file = path.join(scratch, 'input.json')
  writeFileSync(file, JSON.stringify(input))
  const program = path.join(scratch, 'HandoutRenderer')
  if (!(await copyRenderer(dw, program))) {
    stopExport(
      dw,
      'HANDOUT_RENDERER',
      `the renderer could not be built or copied: see ${buildLog(dw)} (dw doctor checks swiftc)`,
    )
  }
  dw.err(`handout: checking and rendering ${input.pages.length} page(s)…\n`)
  const { status, result } = await render(dw, program, file, input.log)
  const isPublished = publishLog(dw, input.log)
  if (isPublished) works(() => rmSync(input.log))
  if (!result) {
    stopExport(
      dw,
      'HANDOUT_RENDERER',
      `the renderer ended without a result (exit ${status}): see ${handoutLog(dw)}`,
    )
  }
  if (result.ok) return result
  for (const { code, message } of result.diagnostics) dw.out(`${printable(`handout: ${code} ${message}`)}\n`)
  if (result.diagnostics.some(({ code }) => code === 'HANDOUT_RENDERER')) {
    dw.out(`  log: ${isPublished ? handoutLog(dw) : result.log}\n`)
  }
  throw new Exit(1)
}

/** Says what was written, with every warning, and writes the journal's line. The Handout is there by now: nothing fails. */
function sayWritten(
  dw: Dw,
  record: ExportedRecord,
  { shown }: Target,
  staged: StagedPages,
  result: Published,
): void {
  const warnings = [
    ...staged.problems.map(
      ({ page, problem: { line, text } }) =>
        `page ${page}:${line}: HUD wording in text a Handout shows: 「${text}」`,
    ),
    ...result.warnings.map(({ page, message }) =>
      printable(page === undefined ? message : `page ${page}: ${message}`),
    ),
  ]
  const journal = path.join(record.folder, 'journal.md')
  const line = `- ${clockTime(dw.now())} 📤 Handout → ${shown}\n`
  // A journal that is a link is not written through: the line would land in another file
  const isNoted = isFile(journal) && plainOrAbsent(journal) && works(() => appendFileSync(journal, line))
  if (!isNoted) warnings.push(`${journal} could not be written: the export is not in the journal`)
  if (staged.stacked.length > 0) {
    dw.out(
      `handout: left out, as each explains a selection of another page: page ${staged.stacked.join(', ')} (dw explain <its Markdown> makes it a page of its own)\n`,
    )
  }
  const { pages, diagrams } = result
  dw.out(`handout: written ${shown} (${pages} pages, ${diagrams} diagrams, ${warnings.length} warnings)\n`)
  for (const warning of warnings) dw.out(`  warning: ${warning}\n`)
}
