import { randomUUID } from 'node:crypto'
import { copyFileSync, mkdirSync, readdirSync, writeFileSync } from 'node:fs'
import path from 'node:path'

import { codeDeadline, readCode } from '../codeLinks/index.ts'
import type { Dw } from '../dw.ts'
import { isFile, isLink, isThere, readPlain, readText, remove, replaceFile, works } from '../os/files.ts'
import { parseSections, recordedTitle, stackedOver, type Sections } from '../record/sections.ts'
import { recordPages, type RecordPage } from '../record/store.ts'
import { problemLines } from './filter.ts'
import { numberedTitle } from './numberedTitle.ts'
import { buildPage, type PageBuild } from './page.ts'
import { EMPTY_INDEX, indexFile, listPage, pageSource } from './panel.ts'
import { ensureLibraries } from './vendor.ts'

/** The panel of a Record that was taken up again. */
export interface RestoredPanel {
  /** The pages that came back as they were, in order. One that shows a stand-in is not among them */
  pages: number[]
  /** The number of the Record's last page, 0 for none: a new page takes the next one */
  last: number
  /** The id of the last page's build, '' for none: that page is on the screen first */
  build: string
}

/**
 * Puts the pages of a Record back into the Explainer under their numbers, the newest one current, with what the reader had
 * marked as read.
 *
 * A page that cannot be built, as its audience markers do not pair, shows a stand-in under its number that says so: no new
 * page takes the number, which would replace the page in the Record. Called by a start for dw resume, on an empty panel
 * under the explainer's lock, before the HUD starts: it takes the pages that are there at its launch for read, and leaves
 * the panel open or closed.
 */
export async function restorePanel(dw: Dw, record: string): Promise<RestoredPanel> {
  await ensureLibraries(dw)
  const { explain } = dw.paths
  mkdirSync(path.join(explain, 'pages'), { recursive: true })
  replaceFile(indexFile(dw), EMPTY_INDEX)
  const sections = sectionsOf(dw, record)
  const restored: RestoredPanel = { pages: [], last: 0, build: '' }
  for (const page of recordPages(dw, record)) {
    const { number } = page
    const build = randomUUID()
    if (restorePage(dw, record, page, sections, build)) restored.pages.push(number)
    else {
      dw.err(
        `dw: resume: page ${number} shows a stand-in until its markers are fixed (dw explain <file> --page ${number})\n`,
      )
    }
    restored.last = number
    restored.build = build
  }
  const progress = path.join(record, 'progress.json')
  if (isFile(progress)) works(() => copyFileSync(progress, path.join(explain, 'progress.json')))
  return restored
}

/** The Record's sections and given titles, read once: without them the pages come back under their own headings. */
function sectionsOf(dw: Dw, record: string): Sections {
  const file = path.join(record, 'pages/sections.tsv')
  const found = readPlain(file)
  if (found.kind === 'notPlain' || found.kind === 'unreadable') {
    dw.err(
      `dw: resume: ${file} is not a plain file or cannot be read: the pages come back without their sections and given titles\n`,
    )
  }
  return parseSections(found.kind === 'read' ? found.bytes.toString('utf8') : '')
}

/** Builds one page of the Record in the panel. False when a stand-in has its place. */
function restorePage(
  dw: Dw,
  record: string,
  { number, file }: RecordPage,
  sections: Sections,
  buildId: string,
): boolean {
  const source = pageSource(dw, number)
  const isCopied = works(() => copyFileSync(file, source))
  const over = stackedOver(record, sections, number)
  const page: PageBuild = {
    number,
    title: recordedTitle({ number, file, text: readText(file) ?? '' }, sections, 'hud'),
    section: sections.get(number)?.section ?? '',
    source,
    current: number,
    buildId,
    ...(over && { over }),
  }
  if (isCopied) {
    const { kind, problems } = buildPage(dw, page)
    if (kind === 'built') return true
    // Named by its number: a file's name comes from the page's title, which is not printed unread
    dw.err(problemLines(`page ${number}`, problems))
  }
  showStandIn(dw, page)
  return false
}

/** Shows what is wrong in the place of a page. Its title is in the index alone: a given one may hold a marker itself. */
function showStandIn(dw: Dw, page: PageBuild): void {
  const { number, title, section } = page
  const standIn = path.join(dw.paths.explain, 'pages', `.stand-in.${process.pid}`)
  const text = `# ${numberedTitle(number)}

このページは、目印（\`<!-- hud-only -->\` など）の対応が崩れているため表示できません。直したページを \`dw explain <file> --page ${number}\` で表示し直します。
`
  const isShown =
    works(() => writeFileSync(standIn, text)) && buildPage(dw, { ...page, source: standIn }).kind === 'built'
  works(() => remove(standIn))
  // Not even that: the number is listed all the same
  if (!isShown) works(() => listPage(dw, { number, title, section }, number))
}

/**
 * Puts the pictures of the Record's Pauses back into the Explainer, whose copies dw end removed: the HUD draws the page it
 * finds at its launch.
 *
 * No link is followed, neither a picture nor images/ itself, and nothing that stands at the destination is written over or
 * written through. A picture that could not be copied leaves no part, so the next resume tries it again. Called by a start
 * for dw resume, under bridge.lock: before that a dw end that still held it would remove them again.
 */
export function restorePictures(dw: Dw, record: string): void {
  const from = path.join(record, 'images')
  const to = path.join(dw.paths.explain, 'images')
  let names: string[] = []
  if (!isLink(from)) works(() => (names = readdirSync(from).toSorted()))
  let failed = 0
  for (const name of names.filter((one) => /^pause-.*\.png$/.test(one))) {
    const [picture, place] = [path.join(from, name), path.join(to, name)]
    if (!isFile(picture) || isLink(picture) || isThere(place)) continue
    const isCopied =
      !isLink(to) &&
      works(() => mkdirSync(to, { recursive: true })) &&
      works(() => copyFileSync(picture, place))
    if (isCopied) continue
    if (!isLink(to)) works(() => remove(place))
    failed++
  }
  if (failed === 0) return
  dw.err(
    `dw: ${failed} of the Pauses' pictures could not be put back into the Explainer (${to}): their pages show no picture\n`,
  )
}

/**
 * Reads the code that the links of the restored pages point at, all of them within one limit.
 *
 * Called once the HUD is up, which waits for none of it: by dw resume, and behind dw go.
 *
 * @param generation - The code cache's as the walkthrough started: cleared since, nothing is read.
 */
export async function readRestoredCode(dw: Dw, pages: readonly number[], generation?: string): Promise<void> {
  const deadline = codeDeadline(dw)
  for (const number of pages) {
    const file = pageSource(dw, number)
    dw.out(
      await readCode(dw, { text: number, file, deadline, ...(generation !== undefined && { generation }) }),
    )
  }
}
