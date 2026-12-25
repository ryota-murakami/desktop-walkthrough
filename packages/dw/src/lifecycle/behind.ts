import path from 'node:path'

import { startBehind } from '../compose.ts'
import type { Dw } from '../dw.ts'
import { readRestoredCode } from '../explain/restore.ts'
import { firstLine, isFile, works } from '../os/files.ts'
import { fieldsOf, textOf } from '../os/json.ts'
import { timingPageShown } from '../session/timing.ts'
import { checkBehind } from './checks.ts'

/** The word after `dw go` that stands for the work of an earlier dw go. No Record that dw go takes begins with `--`. */
const BEHIND = '--behind'

/** What dw go leaves to a process of its own, so that the user sees the first step without waiting for it. */
export interface WorkBehind {
  /** The walkthrough's: once another one runs, nothing is written any more */
  generation: string
  /** The restored pages whose links are read, none for a new Record */
  pages: readonly number[]
  /** The code cache's generation as the walkthrough started */
  codeGeneration: string
  /** The build of the restored page that is on screen first, '' for none */
  build: string
}

/** Starts the work. Called by a start, under bridge.lock, as the last thing that dw go does there. */
export function leaveBehind(dw: Dw, work: WorkBehind): void {
  startBehind(dw, ['go', BEHIND, JSON.stringify(work)])
}

/** `dw go --behind <work>`: the checks, the timing of the restored page and the code of the restored pages, side by side. */
export async function workBehind(
  dw: Dw,
  { generation, pages, codeGeneration, build }: WorkBehind,
): Promise<number> {
  await Promise.all([
    checkBehind(dw, generation),
    build === '' ? undefined : timeRestoredPage(dw, generation, build),
    readRestoredCode(dw, pages, codeGeneration),
  ])
  return 0
}

/** The work in the arguments of a dw go; undefined for a dw go that the agent typed. */
export function workOf([word, text = '', ...more]: readonly string[]): WorkBehind | undefined {
  if (word !== BEHIND || more.length > 0) return undefined
  let work: unknown
  works(() => (work = JSON.parse(text)))
  const { generation, pages, codeGeneration, build } = fieldsOf(work)
  if (typeof generation !== 'string') return undefined
  return {
    generation,
    pages: Array.isArray(pages) ? pages.filter((page) => typeof page === 'number') : [],
    codeGeneration: textOf(codeGeneration),
    build: textOf(build),
  }
}

/**
 * Writes into the timing log when a restored page came on screen: the HUD reports it as it does a new one.
 *
 * It looks for 10 s, and only while the walkthrough is the same. A panel that the user closed stays closed: the HUD then
 * confirms the build without a mark, and a later visit is no first page (issue 80).
 */
export async function timeRestoredPage(dw: Dw, generation: string, build: string): Promise<void> {
  const mark = path.join(dw.paths.timing, 'pages', build)
  const report = path.join(dw.paths.explain, 'rendered', `${build}.json`)
  for (let look = 0; look < 200; look++) {
    if (firstLine(path.join(dw.paths.bridge, 'watch.gen')) !== generation) return
    // The HUD decides whether it marks the page before it confirms the build
    if (isFile(mark) || isFile(report)) return timingPageShown(dw, 'front', report, 0)
    await dw.sleep(50)
  }
}
