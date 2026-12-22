import { DIFF_PAGE_BEGIN, DIFF_PAGE_END, EXPLAINER_PAGE, readText, scriptBetween } from './pages'

/** One file of an action, as `diff_page_data` of scripts/dw writes it into a ```diff-page block. */
export type DiffPageFile = {
  path: string
  /** The path before a rename, else null. */
  previous: string | null
  additions: number
  deletions: number
  role: string
  /** An earlier action already counted this file. */
  again: boolean
  /** The file at the pull request's head commit; null for a file the pull request removes. */
  link: string | null
  /** The file in the pull request's Diff on GitHub. */
  url: string
  /** At most 400 lines of the diff; null when GitHub sent none. */
  lines: string[] | null
  above: number
  below: number
  /** Index in `lines` of the line to show first. */
  focus: number
}

/** The JSON of a ```diff-page block. */
export type DiffPageData = {
  title: string
  spec: string
  total: number
  before: number
  excluded: number
  /** Milliseconds since the epoch. */
  startedAt: number
  /** Seconds per file. */
  pace: number
  files: DiffPageFile[]
}

/** What the script between the `hud: diff page` markers of explainer/page.html defines. */
export type PageDiff = {
  diffFilesOut(data: Pick<DiffPageData, 'startedAt' | 'pace' | 'files'>, now: number): number
  diffPage(source: string, options?: { handout?: boolean }): { section: HTMLElement; start(): void }
}

/**
 * Load the Diff page's functions from between their markers in `explainer/page.html`.
 *
 * Why it exists: the page ships them as a classic inline script that only a web view runs; the specs
 * run that very text. Called by diffPage.spec.ts.
 *
 * @returns `{ diffFilesOut, diffPage }`.
 * @throws When `page.html` holds no script between its `hud: diff page` markers.
 */
export function loadDiffPage(): PageDiff {
  const script = scriptBetween(readText(EXPLAINER_PAGE), DIFF_PAGE_BEGIN, DIFF_PAGE_END)
  return new Function(`${script}\nreturn { diffFilesOut, diffPage }`)() as PageDiff
}
