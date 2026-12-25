import path from 'node:path'

import type { Dw } from '../dw.ts'
import { readJson, readText, replaceFile } from '../os/files.ts'
import { fieldsOf, textOf } from '../os/json.ts'
import { isPageNumber } from '../record/store.ts'

/** One page as explain/index.json lists it. */
export interface PanelPage {
  number: number
  title: string
  /** The section it was written in */
  section: string
  /** The page it lies over (dw explain --over) */
  over?: number
  /** What the reader selected there */
  asked?: string
  /** The name of that selection, `4.2` */
  selection?: string
}

/** What explain/index.json says: the pages of the Explainer and the one it shows. */
export interface Panel {
  /** The page it shows, 0 for none */
  current: number
  /** The entries as they stand in the file: one edited by hand can hold anything */
  entries: readonly unknown[]
}

/** The index of the Explainer's pages. The HUD reads it. */
export const indexFile = (dw: Dw): string => path.join(dw.paths.explain, 'index.json')

/** The name of a page's file without its ending, as the index and the HUD spell it: `pages/007`. */
const pageName = (number: number): string => `pages/${String(number).padStart(3, '0')}`

/** The Markdown of page N, kept beside its HTML. */
export const pageSource = (dw: Dw, number: number): string =>
  path.join(dw.paths.explain, `${pageName(number)}.md`)

/** The page N that the HUD loads. */
export const pageHtml = (dw: Dw, number: number): string =>
  path.join(dw.paths.explain, `${pageName(number)}.html`)

/** The index of the Explainer; undefined when it is not there or cannot be read as one. */
export function readPanel(dw: Dw): Panel | undefined {
  const { current, pages } = fieldsOf(readJson(indexFile(dw)))
  if (!Array.isArray(pages)) return undefined
  return { current: typeof current === 'number' ? current : 0, entries: pages }
}

/** An index without a page, as dw explain --clear and a first page write it. */
export const EMPTY_INDEX = '{"current":0,"pages":[]}\n'

/** The page that an entry of the index names, or undefined for an entry without a page number. */
export function panelPage(entry: unknown): PanelPage | undefined {
  const { n, title, step, over, asked, selection } = fieldsOf(entry)
  if (typeof n !== 'number' || !isPageNumber(n)) return undefined
  return {
    number: n,
    title: textOf(title),
    section: textOf(step),
    ...(typeof over === 'number' && { over }),
    ...(typeof asked === 'string' && { asked }),
    ...(typeof selection === 'string' && { selection }),
  }
}

/** Page N as the index lists it. */
export function listedPage(panel: Panel | undefined, number: number): PanelPage | undefined {
  return panel?.entries.map(panelPage).find((page) => page?.number === number)
}

/** The number an entry of the index is sorted by. */
const order = (entry: unknown): number => Number(fieldsOf(entry)['n'] ?? 0)

/**
 * Lists a page in the index, in place of the entry of its number, and makes CURRENT the page the panel shows.
 *
 * What else the file holds stays. Throws when the index cannot be read or written: the caller says which page it was.
 */
export function listPage(dw: Dw, page: PanelPage, current: number): void {
  const index = fieldsOf(readJson(indexFile(dw)))
  if (!Array.isArray(index['pages'])) throw new Error(`${indexFile(dw)} is no index of pages`)
  const entries: unknown[] = index['pages'].filter((entry) => fieldsOf(entry)['n'] !== page.number)
  const { number: n, title, section: step, over, asked, selection } = page
  const pages = [...entries, { n, title, step, file: `${pageName(n)}.html`, over, asked, selection }]
  const sorted = pages.toSorted((one, other) => order(one) - order(other))
  replaceFile(indexFile(dw), `${JSON.stringify({ ...index, pages: sorted, current }, null, 2)}\n`)
}

/**
 * The data that dw wrote into the HTML of page N: its number, title, text and build. No fields when it cannot be read.
 *
 * It says what the HUD draws, also while the index still lists the page as it was before.
 */
export function pageData(dw: Dw, number: number): Record<string, unknown> {
  return fieldsOf(parsed(dataLine(pageHtml(dw, number))))
}

/** The line of JSON in the `dw-data` element of a page of the Explainer or a Note, '' when there is none. */
export function dataLine(html: string): string {
  const lines = (readText(html) ?? '').split('\n')
  const at = lines.findIndex((line) => line.includes('<script id="dw-data"'))
  return at === -1 ? '' : (lines[at + 1] ?? '')
}

function parsed(line: string): unknown {
  try {
    return JSON.parse(line)
  } catch {
    return undefined
  }
}

/**
 * Whether page N still holds the build of that id. A later dw explain can use the number again.
 *
 * Called under the explainer's lock before a Pause is corrected, and before the page of a mark is saved.
 */
export function pageHoldsBuild(dw: Dw, number: number, build: string): boolean {
  const { n, buildId } = pageData(dw, number)
  return n === number && buildId === build
}
