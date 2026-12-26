import { readdirSync } from 'node:fs'
import path from 'node:path'

import type { Dw } from '../dw.ts'
import { die } from '../exit.ts'
import { isFolder } from '../os/files.ts'
import { recordDir } from '../record/store.ts'
import { timingLines } from '../session/timing.ts'
import { measure, rowOf, type Measurement, type Wait } from './measure.ts'

const WAITS: readonly Wait[] = [
  'hud',
  'first-page',
  'next-prepared',
  'next',
  'question',
  'side',
  'side-lookup',
]

/**
 * `dw timing [<record>] [--tsv]`: where the time of a walkthrough went (issue 80).
 *
 * Reads the walkthrough that runs, else the newest log of a Record (a folder, or a name dw records lists). `--tsv` prints
 * the measurements themselves for scripts/dw-bench. Ends with 1 when there is no log.
 */
export function timing(dw: Dw, args: string[]): number {
  const tsv = args.includes('--tsv')
  const named = args.findLast((word) => word !== '--tsv')
  const folder = named
    ? newestLog(isFolder(named) ? named : path.join(dw.paths.records, named))
    : runningLog(dw)
  if (folder === undefined || !isFolder(folder)) {
    die(
      'there is no timing log here: it is written while a walkthrough runs (dw go to dw end) and kept in its record under timing/',
    )
  }
  const measured = measure(timingLines(folder))
  dw.out(tsv ? measured.map(tsvLine).join('') : timingTable(measured))
  return 0
}

const runningLog = (dw: Dw): string | undefined =>
  isFolder(dw.paths.timing) ? dw.paths.timing : newestLog(recordDir(dw))

/** The folder of the newest log a Record keeps (<record>/timing/<when it began>). */
function newestLog(record: string | undefined): string | undefined {
  if (record === undefined || !isFolder(path.join(record, 'timing'))) return undefined
  const logs = readdirSync(path.join(record, 'timing'), { withFileTypes: true }).filter((entry) =>
    entry.isDirectory(),
  )
  const newest = logs
    .map((entry) => entry.name)
    .toSorted()
    .at(-1)
  return newest === undefined ? undefined : path.join(record, 'timing', newest)
}

function tsvLine(one: Measurement): string {
  const { wait, total, commands, outside, dw, webkit, tools, model, answering } = one
  return `${[wait, total, commands, outside, dw, webkit, tools, model, answering].join('\t')}\n`
}

const seconds = (ms: number): string => `${(ms / 1000).toFixed(1)} s`
const columns = (n: string, figures: readonly string[], limit: string, ok: string, words: string): string =>
  `${n.padStart(3)} ${figures.map((figure) => figure.padStart(9)).join(' ')} ${limit.padStart(6)}  ${ok}  ${words}\n`

/**
 * The table of dw timing: for each wait how often it was measured, the median with its own split, what 95 of 100 stay
 * under, and the worst.
 *
 * The median is a measurement that was made: the upper of two middle ones. The words come last, as they hold wide
 * characters, which no column width counts right.
 */
export function timingTable(measured: readonly Measurement[]): string {
  let table = columns(
    'n',
    ['median', '95 of 100', 'worst', 'commands', 'outside', 'dw+HUD', 'WebKit', 'answering'],
    'limit',
    '  ',
    'from → to',
  )
  for (const wait of WAITS) {
    const { limit, words } = rowOf(wait)
    const all = measured.filter((one) => one.wait === wait).toSorted((one, other) => one.total - other.total)
    const median = all[Math.floor(all.length / 2)]
    const worst = all.at(-1)
    if (!median || !worst) {
      table += columns('0', Array<string>(8).fill('-'), `${limit / 1000} s`, '  ', words)
      continue
    }
    const { total, commands, outside, dw, webkit, answering } = median
    // The nearest rank: of 20 measurements the 19th
    const most = all[Math.ceil(all.length * 0.95) - 1] ?? worst
    const figures = [total, most.total, worst.total, commands, outside, dw, webkit, answering].map(seconds)
    table += columns(
      String(all.length),
      figures,
      `${limit / 1000} s`,
      worst.total <= limit ? 'ok' : '✗ ',
      words,
    )
  }
  return table
}
