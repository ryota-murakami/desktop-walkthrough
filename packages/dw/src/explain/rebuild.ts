import { copyFileSync, mkdtempSync, readdirSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'

import { match } from 'ts-pattern'

import { codeDeadline, readCode } from '../codeLinks/index.ts'
import type { Dw } from '../dw.ts'
import { isFile, works } from '../os/files.ts'
import { holdLock } from '../os/lock.ts'
import { isPending, savePending } from '../record/pending.ts'
import { problemLines } from './filter.ts'
import { buildPage } from './page.ts'
import { indexFile, listedPage, pageSource, readPanel } from './panel.ts'

/**
 * `dw explain --rebuild`: builds every page again from the Markdown kept beside it, so that pages already shown take up a
 * change of the template. The HUD loads the page on screen again.
 *
 * The code that their links point at is read afterwards, which also fills the code cache of a walkthrough made before
 * there was one. Under the explainer's lock from the first look at the index to its last update: a page added meanwhile
 * would else drop out of the panel.
 */
export async function rebuildPages(dw: Dw): Promise<number> {
  const { explain } = dw.paths
  if (!isFile(indexFile(dw))) {
    dw.out('explainer: no pages to rebuild\n')
    return 0
  }
  const lock = await holdLock(dw, path.join(explain, '.dw-lock'))
  if (!lock) return 1
  // The Markdown each page was built from: another dw may replace a page before its code is read
  let snapshots = ''
  works(() => (snapshots = mkdtempSync(path.join(dw.env['TMPDIR'] || tmpdir(), 'dw-rebuild-'))))
  const drop = (): void =>
    void works(() => snapshots !== '' && rmSync(snapshots, { recursive: true, force: true }))
  const forget = dw.onExit(drop)
  const snapshot = (number: number): string => path.join(snapshots, `${number}.md`)
  const rebuilt: number[] = []
  let kept = 0
  let failed = 0
  try {
    try {
      // Saved while the panel still shows the build its mark names. After dw end only that build can be saved: while the
      // mark stays, nothing is built
      if ((await savePending(dw)) === 'unsaved' && isPending(dw)) {
        dw.err(
          'explainer: no page was rebuilt: record the page above with dw record first, then run dw explain --rebuild again\n',
        )
        return 1
      }
      for (const number of sourceNumbers(explain)) {
        const panel = readPanel(dw)
        const page = listedPage(panel, number)
        if (!panel || !page || page.title === '') continue
        const { title, section } = page
        const source = pageSource(dw, number)
        const built = buildPage(dw, { number, title, section, source, current: panel.current })
        const notBuilt = (): void => {
          dw.err(
            `explainer: page ${number} could not be rebuilt (its HTML or the index could not be written): it keeps its previous build\n`,
          )
          failed++
        }
        match(built)
          .with({ kind: 'built' }, () => {
            rebuilt.push(number)
            if (snapshots !== '') works(() => copyFileSync(source, snapshot(number)))
          })
          .with({ kind: 'markers' }, ({ problems }) => {
            dw.err(problemLines(`page ${number}`, problems))
            kept++
          })
          .with({ kind: 'htmlNotWritten' }, notBuilt)
          .with({ kind: 'indexNotWritten' }, notBuilt)
          .exhaustive()
      }
    } finally {
      lock.release()
    }
    dw.out(
      `explainer: ${rebuilt.length} page(s) rebuilt with the current template; the page on screen is loaded again\n`,
    )
    if (kept > 0) {
      dw.out(
        `explainer: ${kept} page(s) kept their previous build: fix their markers (dw explain <file> --page N)\n`,
      )
    }
    if (failed > 0) {
      dw.err(`explainer: ${failed} page(s) could not be rebuilt: run dw explain --rebuild again\n`)
    }
    // In page order, sharing one limit
    const deadline = codeDeadline(dw)
    for (const number of rebuilt) {
      const file = isFile(snapshot(number)) ? snapshot(number) : pageSource(dw, number)
      dw.out(await readCode(dw, { text: number, file, deadline }))
    }
    return failed > 0 ? 1 : 0
  } finally {
    drop()
    forget()
  }
}

/** The numbers of the pages whose Markdown is there, in order. */
function sourceNumbers(explain: string): number[] {
  let names: string[] = []
  works(() => (names = readdirSync(path.join(explain, 'pages'))))
  return names
    .filter((name) => /^[0-9]{3,9}\.md$/.test(name))
    .map((name) => Number(name.slice(0, -'.md'.length)))
    .toSorted((one, other) => one - other)
}
