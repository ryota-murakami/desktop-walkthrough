import { localPair, type LocalPair } from '../codeLinks/index.ts'
import type { Dw } from '../dw.ts'
import { die } from '../exit.ts'
import { isPageNumber } from '../record/store.ts'

/** What the HUD does with the Explainer: in front, behind the app's window like any other window, or closed. */
export type Visibility = 'show' | 'hide' | 'back'

/** A page that dw explain is asked to show. */
export interface PageRequest {
  /** Its Markdown: a file, or `-` for standard input */
  source: string
  /** The title given with --title; the page's heading is its title when left out */
  title?: string
  /** Rewrite the newest page instead of adding one */
  replace?: boolean
  /** Rewrite this page in place */
  page?: number
  /** Add the page stacked over that one; `selection` names what the reader selected there, `4.2` */
  over?: { page: number; selection?: string }
  /** Only while the Record of this name is the one being recorded */
  record?: string
  /** Add the page behind the app's window */
  back?: boolean
  /** The files of this Mac that its code links open */
  locals?: readonly LocalPair[]
  /** Rewrite `page` only while it holds the build of this id: a Pause corrects its own page alone */
  expectedBuild?: string
  /** The text is dw's own (a Pause, the diff of an action): no name in it is reported as one without a link */
  byDw?: boolean
}

/** What one call of dw explain is asked to do. */
export type ExplainRequest =
  | { kind: 'page'; page: PageRequest }
  /** Only the panel moves; `record` as for a page */
  | { kind: 'visibility'; visibility: Visibility; record?: string }
  | { kind: 'clear' }
  | { kind: 'clearCode' }
  | { kind: 'progress' }
  | { kind: 'rebuild' }

const USAGE =
  'usage: dw explain <file.md|-> [--title "<title>"] [--local <GitHub-blob-URL> <file>] [--replace] [--back] [--over <page>[.<selection>]] [--page N [--record <name>]] | dw explain --back|--show|--hide|--clear'

/** What an option that takes a value says without one. */
const VALUES = {
  '--title': 'needs a value',
  '--page': 'needs a number',
  '--over': 'needs a page, or a selection of it (4.2)',
  '--record': 'needs a record name',
}

/** Whether a word is an option that takes the next word as its value, whatever that word looks like. */
const takesValue = (word: string): word is keyof typeof VALUES => Object.hasOwn(VALUES, word)

/** Reads the arguments of dw explain. Dies, before anything changes, on one that cannot be. */
export function explainRequest(dw: Dw, args: readonly string[]): ExplainRequest {
  const values: Partial<Record<keyof typeof VALUES, string>> = {}
  const locals: LocalPair[] = []
  let source = ''
  let replace = false
  let visibility: Visibility | undefined
  for (let at = 0; at < args.length; at++) {
    const word = args[at]!
    if (takesValue(word)) {
      values[word] = args[++at] || die(`${word} ${VALUES[word]}`)
    } else if (word === '--local') {
      locals.push(localPair(dw, args[at + 1], args[at + 2]))
      at += 2
    } else if (word === '--replace') replace = true
    else if (word === '--hide') visibility = 'hide'
    else if (word === '--show') visibility = 'show'
    else if (word === '--back') visibility = 'back'
    // These do their work at once, whatever else stands beside them
    else if (word === '--clear') return { kind: 'clear' }
    else if (word === '--clear-code') return { kind: 'clearCode' }
    else if (word === '--progress') return { kind: 'progress' }
    else if (word === '--rebuild') return { kind: 'rebuild' }
    else source = word
  }
  const { '--title': title, '--page': page, '--over': over, '--record': record } = values
  const request: Omit<PageRequest, 'source'> = {
    ...(title !== undefined && { title }),
    ...(page !== undefined && { page: pageOf(page) }),
    ...(over !== undefined && { over: overOf(over, page !== undefined || replace) }),
    ...(record !== undefined && { record }),
    replace,
    back: visibility === 'back',
    locals,
  }
  if (source !== '') return { kind: 'page', page: { source, ...request } }
  if (visibility !== undefined) {
    return { kind: 'visibility', visibility, ...(record !== undefined && { record }) }
  }
  return die(USAGE)
}

/** The number after --page as a decimal one: 010 is page 10, for the look in the index and for the files alike. */
function pageOf(text: string): number {
  if (!/^[0-9]+$/.test(text)) die('--page needs a page number (digits only, from 1): nothing changed')
  if (text.length > 9 || !isPageNumber(Number(text))) {
    die('--page needs a page number between 1 and 999999999: nothing changed')
  }
  return Number(text)
}

/**
 * The page after --over, and with `4.2`, as the HUD's message says it, the second selection of page 4.
 *
 * @param rewrites - --page or --replace stands beside it.
 */
function overOf(text: string, rewrites: boolean): { page: number; selection?: string } {
  if (!/^[1-9][0-9]{0,8}(?:\.[1-9][0-9]{0,8})?$/.test(text)) {
    die("--over needs a page number, or a selection as the HUD's message names it (4.2): nothing changed")
  }
  if (rewrites) {
    die('--over adds a page: correct a stacked page with --page N alone, it stays where it is')
  }
  const page = Number(text.split('.', 1)[0])
  return text.includes('.') ? { page, selection: text } : { page }
}

/**
 * Whether the arguments of dw explain ask for a page, and where it goes: `back` for one behind the app's window. Undefined
 * when they ask for no page.
 *
 * It reads the options as `explainRequest` does, and never dies. Called for the timing log before the command runs.
 */
export function pagePlace(args: readonly string[]): 'front' | 'back' | undefined {
  let place: 'front' | 'back' = 'front'
  let shows = false
  for (let at = 0; at < args.length; at++) {
    const word = args[at]!
    if (takesValue(word)) at++
    // A URL and a file, either of which may look like an option
    else if (word === '--local') at += 2
    else if (word === '--back') place = 'back'
    else if (!word.startsWith('--')) shows = true
  }
  return shows ? place : undefined
}
