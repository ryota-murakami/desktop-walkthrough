import { isUtf8 } from 'node:buffer'
import { existsSync, lstatSync, mkdirSync, writeFileSync } from 'node:fs'
import path from 'node:path'

import { match } from 'ts-pattern'

import type { Dw } from '../dw.ts'
import { filterMarkdown, type PageProblem } from '../explain/filter.ts'
import { buildPage } from '../explain/page.ts'
import { EMPTY_INDEX } from '../explain/panel.ts'
import { isLink, isWritable, readPlain } from '../os/files.ts'
import { holdLock } from '../os/lock.ts'
import { oddEntry, pageNames } from '../record/entries.ts'
import { parseSections, recordedTitle, type Sections, stackedOver } from '../record/sections.ts'
import { type RecordPage, recordPages } from '../record/store.ts'
import { stopExport } from './stop.ts'

/** The Record that is exported. */
export interface ExportedRecord {
  /** The name of its folder */
  name: string
  folder: string
}

/** A page as input.json names it (`handoutPageSchema` in packages/handout/src/contract.ts). */
export interface HandoutPage {
  n: number
  title: string
  section: string
  /** What a reader of the Handout gets of its source, line for line: the scan for secrets reads this (issue 113) */
  markdown: string
  /** The page built for a Handout, from the explain folder of the export */
  built: string
}

/** What a reading of the Record gave. */
export interface StagedPages {
  pages: HandoutPage[]
  /** The numbers of the pages that explain a selection of another page: they are left out (issue 239) */
  stacked: number[]
  problems: { page: number; problem: PageProblem }[]
}

/** The pages of the Record as one moment held them. */
interface Snapshot {
  kind: 'whole'
  pages: { page: RecordPage; bytes: Buffer }[]
  sections: Sections
  listing: string
}

/** Two files have one number: both would become that page. */
interface Duplicate {
  kind: 'duplicate'
  number: number
}

/**
 * Ends the export when pages/ holds an entry of a page's number that no list holds: a link whose file is gone, a folder.
 *
 * The Handout would be a page short without a word. Said is the number alone: a name comes from the page's title, and
 * nothing of a page is printed before the builder has looked for secrets. Called before a Record is taken for an empty one,
 * and with every list of its pages: such an entry is in neither of the two lists that the export compares.
 */
export function refuseOddEntry(dw: Dw, { name, folder }: ExportedRecord): void {
  const odd = oddEntry(folder)
  if (!odd) return
  stopExport(
    dw,
    'HANDOUT_RECORD',
    `page ${odd.number} of ${name} is ${odd.what}: put the page's own file in pages/ or remove the entry, then export again`,
  )
}

/**
 * Reads every page of the Record and builds it for a Handout: `explain/pages/NNN.html` in the scratch folder of the export.
 * Pages that changed while they were read are read once more; the second time, the export ends.
 *
 * The title, the build and the scan for secrets all come from one read of a page: what is checked is what is shown,
 * however the page changes meanwhile.
 */
export async function stagePages(dw: Dw, record: ExportedRecord, scratch: string): Promise<StagedPages> {
  for (const folder of ['source', 'explain/pages']) {
    mkdirSync(path.join(scratch, folder), { recursive: true })
  }
  writeFileSync(path.join(scratch, 'explain/index.json'), EMPTY_INDEX)
  const readings = 2
  for (let reading = 1; reading <= readings; reading++) {
    const snapshot = await takeSnapshot(dw, record)
    if (snapshot.kind === 'duplicate') {
      const { number } = snapshot
      // Which of the two the colleague reads is not guessed. A page that is being rewritten has two for a moment
      if (reading === readings) {
        stopExport(
          dw,
          'HANDOUT_RECORD',
          `${record.name} has two files for page ${number} in pages/: keep one, then export again`,
        )
      }
      dw.err(`handout: two files for page ${number} (a page being rewritten?): reading the pages again\n`)
      continue
    }
    const staged = buildPages(dw, record, snapshot, scratch)
    // A page that was added, went, moved aside and back, or was saved again differs
    refuseOddEntry(dw, record)
    if (listingOf(record, recordPages(dw, record.folder)) === snapshot.listing) return staged
    if (reading < readings) dw.err('handout: the pages changed while they were read: reading them again\n')
  }
  return stopExport(
    dw,
    'HANDOUT_RECORD',
    `the pages of ${record.name} changed while they were read, twice: export again once no page is being written`,
  )
}

/** Reads the list, sections.tsv and every page while no `dw` writes them: under the Record's lock, when it can be locked. */
async function takeSnapshot(dw: Dw, record: ExportedRecord): Promise<Snapshot | Duplicate> {
  const folder = path.join(record.folder, 'pages')
  const canLock = isWritable(folder)
  const lock = canLock ? await holdLock(dw, path.join(folder, '.dw-lock'), { quiet: true }) : undefined
  if (canLock && !lock) {
    stopExport(
      dw,
      'HANDOUT_RECORD',
      `the pages of ${record.name} are being written by another dw: export again in a moment`,
    )
  }
  try {
    refuseOddEntry(dw, record)
    const pages = recordPages(dw, record.folder)
    const listing = listingOf(record, pages)
    refuseHiddenPage(dw, record)
    const sections = readSections(dw, record)
    // The pages are in the order of their numbers
    const twice = pages.find(({ number }, at) => pages[at + 1]?.number === number)
    if (twice) return { kind: 'duplicate', number: twice.number }
    const read = pages.map((page) => ({ page, bytes: readPage(dw, record, page) }))
    return { kind: 'whole', pages: read, sections, listing }
  } finally {
    lock?.release()
  }
}

/**
 * What the files of a list are right now: each one's inode, size and time to the nanosecond, sections.tsv too.
 *
 * `dw` saves a page as a new file under its name, and an editor's save changes the time: a page saved again differs.
 */
function listingOf(record: ExportedRecord, pages: readonly RecordPage[]): string {
  return [...pages.map(({ file }) => file), path.join(record.folder, 'pages/sections.tsv')]
    .map((file) => {
      const entry = lstatSync(file, { bigint: true, throwIfNoEntry: false })
      return entry ? `${file} ${entry.ino} ${entry.size} ${entry.mtimeNs}` : `gone: ${file}`
    })
    .join('\n')
}

/**
 * Ends the export for a page that a `dw` was replacing or clearing when it stopped: it has a hidden name that no list
 * reads, and the Handout would be a page short, or without that save.
 */
function refuseHiddenPage(dw: Dw, record: ExportedRecord): void {
  const hidden = pageNames(record.folder).find(
    (name) =>
      /^\.[0-9][^]*\.(?:aside|clearing)\./.test(name) && existsSync(path.join(record.folder, 'pages', name)),
  )
  if (hidden === undefined) return
  stopExport(
    dw,
    'HANDOUT_RECORD',
    `a page of ${record.name} was being replaced or cleared when a dw stopped (pages/${hidden}): rename it back to pages/NN-title.md or delete it, then export again`,
  )
}

/** The index of the Record's sections; none is a Record without sections. One that cannot be read would lose every title. */
function readSections(dw: Dw, record: ExportedRecord): Sections {
  const found = readPlain(path.join(record.folder, 'pages/sections.tsv'))
  const refuse = (why: string): never => stopExport(dw, 'HANDOUT_RECORD', why)
  return match(found)
    .with({ kind: 'read' }, ({ bytes }) => parseSections(bytes.toString('utf8')))
    .with({ kind: 'absent' }, () => parseSections(''))
    .with({ kind: 'notPlain' }, () =>
      refuse(
        `${record.name}'s pages/sections.tsv is not a plain file: replace it with the file dw wrote, then export again`,
      ),
    )
    .with({ kind: 'unreadable' }, () =>
      refuse(
        `${record.name}'s pages/sections.tsv could not be read (check its permissions): the pages' sections and titles would be lost`,
      ),
    )
    .exhaustive()
}

function readPage(dw: Dw, record: ExportedRecord, { number, file }: RecordPage): Buffer {
  // It would publish whatever file it points to, from outside the Record
  if (isLink(file)) {
    stopExport(
      dw,
      'HANDOUT_RECORD',
      `page ${number} of ${record.name} is a symbolic link: put the page's own file in pages/, then export again`,
    )
  }
  const found = readPlain(file)
  if (found.kind === 'read') return found.bytes
  return stopExport(
    dw,
    'HANDOUT_RECORD',
    `page ${number} of ${record.name} could not be read: check its permissions, then export again`,
  )
}

function buildPages(dw: Dw, record: ExportedRecord, snapshot: Snapshot, scratch: string): StagedPages {
  const staging: Dw = { ...dw, paths: { ...dw.paths, explain: path.join(scratch, 'explain') } }
  const staged: StagedPages = { pages: [], stacked: [], problems: [] }
  for (const { page, bytes } of snapshot.pages) {
    const { number: n } = page
    if (stackedOver(record.folder, snapshot.sections, n)) {
      staged.stacked.push(n)
      continue
    }
    if (!isUtf8(bytes)) {
      stopExport(
        dw,
        'HANDOUT_RECORD',
        `page ${n} of ${record.name} could not be built for the Handout: it holds bytes that are no UTF-8 text. Save it as UTF-8, then export again`,
      )
    }
    const text = bytes.toString('utf8')
    const title = recordedTitle({ ...page, text }, snapshot.sections, 'handout')
    const section = snapshot.sections.get(n)?.section ?? ''
    const name = String(n).padStart(3, '0')
    const source = path.join(scratch, 'source', `${name}.md`)
    writeFileSync(source, bytes)
    const build = buildPage(staging, { number: n, title, section, source, current: n, audience: 'handout' })
    if (build.kind === 'htmlNotWritten' || build.kind === 'indexNotWritten') {
      stopExport(
        dw,
        'HANDOUT_RECORD',
        `page ${n} of ${record.name} could not be built for the Handout: export again`,
      )
    }
    staged.problems.push(...build.problems.map((problem) => ({ page: n, problem })))
    // A page whose markers do not pair is read whole: its error ends the export
    const read = filterMarkdown(text, 'handout', { keepLines: true })
    const markdown = read.failed ? text : read.text
    staged.pages.push({ n, title, section, markdown, built: `pages/${name}.html` })
  }
  return staged
}
