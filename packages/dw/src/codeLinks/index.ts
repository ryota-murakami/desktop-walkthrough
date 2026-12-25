import path from 'node:path'

import type { Dw } from '../dw.ts'
import { die } from '../exit.ts'
import { filterMarkdown } from '../explain/filter.ts'
import { isFile, isReadable, readText } from '../os/files.ts'
import {
  codeGeneration,
  isKept,
  keepFile,
  keptFiles,
  rememberPairs,
  rememberPlace,
  type KeptFile,
} from './cache.ts'
import { rememberCheckouts, rememberKeptCheckouts } from './checkouts.ts'
import { candidates, originOf } from './clones.ts'
import { readFile } from './file.ts'
import { codeDeadline, codePreviewsOn } from './limits.ts'
import { codeLinks, hasControlCharacter, isCommit, type CodeLink } from './links.ts'
import { plainNames } from './names.ts'
import { plainNamesReport } from './namesReport.ts'
import type { Reading } from './reading.ts'
import { linksReport, type LinkOutcome } from './report.ts'

export { clearCode, codeGeneration } from './cache.ts'
export { codeDeadline, codePreviewsOn } from './limits.ts'
export { codeLinks, type CodeLink } from './links.ts'

/** One `--local <GitHub blob URL> <file>` pair of dw explain or dw note: the working copy that a link's file is. */
export interface LocalPair {
  /** `<owner>/<repo>@<ref>:<path>` of the link */
  key: string
  /** Absolute */
  file: string
}

/**
 * Checks one `--local` pair. Ends the call when it is none.
 *
 * Called for each pair before a page or a Note is written, and by the check of a prepared step. Only a link in the text
 * can use the file, and its path never becomes a part of the page, the Note, the Record or a Handout.
 */
export function localPair(_dw: Dw, url: string | undefined, file: string | undefined): LocalPair {
  if (!url || !/^https:\/\/github\.com\/[^]*\/blob\//.test(url)) {
    die('--local needs a GitHub blob URL and a local file')
  }
  if (hasControlCharacter(`${url}${file ?? ''}`)) {
    die('--local takes one URL and one path without control characters')
  }
  if (/\s/.test(url)) die('--local needs a GitHub blob URL with spaces encoded as %20')
  const [link] = codeLinks(url)
  if (!link || !file || !isFile(file) || !isReadable(file)) {
    die('--local needs a GitHub blob URL and a readable local file')
  }
  return { key: link.key, file: path.isAbsolute(file) ? file : `${process.cwd()}/${file}` }
}

/** What `readCode` reads, and for which text. */
export interface ReadCode {
  /** A page's number, or a Note */
  text: number | 'note'
  /** The file with its Markdown */
  file: string
  /**
   * `page-<n>` or `note-<id>`: whose `--local` pairs these are. Its table takes them, and goes when there are none. Left
   * out for a page that is built or restored again: the tables stay as they are
   */
  origin?: string
  /**
   * - `pairs`: keeps the pairs and reads nothing: before a page is listed and before a Note is in place. A Note's go into
   *   its own table alone, as it may never show
   * - `shown`: the same once a Note is on the screen, for local.tsv too
   * - `names`: reads the code, and the report ends with the names the text leaves plain: the agent has just written it
   * - left out: reads the code
   */
  mode?: 'pairs' | 'shown' | 'names'
  /** How the text is shown again, for the report on names: `text again`, `page again (--page 3)` */
  again?: string
  /** The file whose lines a Note marks: the clone it is in gives the code of the links, and its repository the names */
  markedFile?: string
  locals?: readonly LocalPair[]
  /** When the reading ends, in ms since 1970, for a command that reads several texts. `codeDeadline` when left out */
  deadline?: number
  /** The generation of the cache as the command began (`codeGeneration`): cleared since, nothing is read or kept */
  generation?: string
  /** `dw` wrote the text itself (dw debug show, a Diff page): no name in it is reported */
  byDw?: boolean
}

/**
 * Reads the code that the links of a page or a Note point at into explain/code/, where the HUD's Code preview finds it.
 *
 * Gives the report, line by line with its line breaks, '' when there is nothing to say: which links show no preview, which
 * point past the end of their file, and which names the text leaves as plain inline code. It never ends the command it
 * runs for: a file that cannot be read is a line of the report, and an error of its own is said on standard error.
 *
 * A page or a Note is on the screen before this runs, as gh can take its time. Called by dw explain, its --rebuild, dw
 * resume and dw note.
 */
export async function readCode(dw: Dw, read: ReadCode): Promise<string> {
  try {
    return await readLinks(dw, read)
  } catch (error) {
    const text = read.text === 'note' ? 'the Note' : `page ${read.text}`
    const why = error instanceof Error ? error.message : String(error)
    dw.err(`dw: note: the code of ${text}'s links was not read (${why})\n`)
    return ''
  }
}

async function readLinks(dw: Dw, read: ReadCode): Promise<string> {
  const { origin, mode, markedFile, locals = [] } = read
  // Its table of before goes: it would name a file for this text's links once Code previews are on again
  const forget = async (): Promise<void> => {
    if (origin !== undefined) await rememberPairs(dw, origin, new Map())
  }
  if (!codePreviewsOn(dw)) {
    await forget()
    return ''
  }
  const markdown = shownText(read)
  const links = codeLinks(markdown)
  const names = mode === 'names' && !read.byDw ? plainNames(markdown) : []
  if (links.length === 0 && locals.length === 0) {
    await forget()
    if (names.length === 0) return ''
  }
  const generation = codeGeneration(dw)
  if (read.generation !== undefined && read.generation !== generation) return ''
  const deadline = read.deadline ?? codeDeadline(dw)
  const reading = await startReading(dw, generation, deadline, links.length > 0 ? markedFile : undefined)
  // Also when the code was kept already: a pair still names the file to open
  await keepPairs(reading, read, links)
  if (mode === 'pairs' || mode === 'shown') return ''

  const outcomes = await readFiles(reading, links)
  await rememberKeptCheckouts(reading, links)
  const where = read.text === 'note' ? 'note' : `explainer: page ${read.text}`
  const report = linksReport(where, links, outcomes)
  if (names.length === 0) return report
  const asked = { where, again: read.again ?? 'text again', markedFile }
  return report + (await plainNamesReport(reading, names, links, asked))
}

/** The text as the HUD shows it: a link that only a Handout shows is left out. A Note has no audience markers. */
function shownText({ text, file }: ReadCode): string {
  const source = readText(file) ?? ''
  return text === 'note' ? source : filterMarkdown(source, 'hud').text
}

async function startReading(
  dw: Dw,
  generation: string,
  deadline: number,
  markedFile: string | undefined,
): Promise<Reading> {
  const reading: Reading = {
    dw,
    generation,
    deadline,
    marked: [],
    markedUrl: '',
    clones: new Map(),
    around: undefined,
    checkouts: new Map(),
    asked: new Set(),
    commits: new Map(),
    lockMissed: false,
  }
  if (markedFile === undefined) return reading
  const marked = await candidates(reading, path.dirname(markedFile))
  return { ...reading, marked, markedUrl: marked[0] === undefined ? '' : await originOf(reading, marked[0]) }
}

/** Keeps the `--local` pairs that a link of the text uses, and says which are used by none. */
async function keepPairs(
  reading: Reading,
  { origin, mode, locals = [] }: ReadCode,
  links: readonly CodeLink[],
): Promise<void> {
  const { dw, generation } = reading
  const isNote = origin?.startsWith('note-') ?? false
  // The read after the Note is shown says it, once
  const isQuiet = isNote && mode !== 'names'
  // The last pair of a key counts, in the place of the first
  const pairs = new Map<string, string>()
  for (const { key, file } of locals) {
    if (!links.some((link) => link.key === key)) {
      if (!isQuiet) dw.err(`dw: --local ignored: no matching link for ${key}\n`)
      continue
    }
    // Texts that gave no pair take their file from local.tsv. A Note's go there in its own turn (`shown`): before it is on
    // the screen it may never show, and once it let the next Note go on, that one may have given its own (issue 215)
    if (!isNote || mode === 'shown') await rememberPlace(reading, 'local.tsv', key, file)
    pairs.set(key, file)
  }
  if (origin !== undefined) await rememberPairs(dw, origin, pairs, generation)
}

/** Reads each file of the links once, in the order of its first link, unless the index has an answer that stays. */
async function readFiles(reading: Reading, links: readonly CodeLink[]): Promise<Map<string, LinkOutcome>> {
  const { dw, deadline } = reading
  const kept = keptFiles(dw)
  const outcomes = new Map<string, LinkOutcome>()
  for (const link of links) {
    if (outcomes.has(link.key)) continue
    const known = kept.get(link.key)
    if (known && stays(dw, link, known)) outcomes.set(link.key, known)
    else if (dw.now() >= deadline) outcomes.set(link.key, 'budget')
    else {
      const { read, clone } = await readFile(reading, link)
      if (clone !== undefined) await rememberCheckouts(reading, clone, link)
      outcomes.set(link.key, await keepFile(reading, link.key, read))
    }
  }
  return outcomes
}

/** Whether an answer stays: one for a commit does, unless nothing could read the file or its copy is gone. */
function stays(dw: Dw, { ref }: CodeLink, { status, file }: KeptFile): boolean {
  if (!isCommit(ref) || status === 'unread' || status === '') return false
  return status !== 'ok' || isKept(dw, file)
}
