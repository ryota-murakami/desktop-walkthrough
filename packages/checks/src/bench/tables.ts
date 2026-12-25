import {
  collect,
  hundredths,
  inSeconds,
  percentiles,
  type RunSamples,
  type Sample,
  stagesOf,
} from './samples.ts'

/** The limit of each wait at the 95th percentile, in ms (issue 80). */
const LIMITS = { hud: 5000, 'first-page': 20000, 'next-prepared': 3000, next: 10000, question: 5000 } as const
type Row = keyof typeof LIMITS

/** A table: its lines, and whether every measured row keeps its limit. */
export interface Table {
  lines: string[]
  kept: boolean
}

/** The figures of a row: the count, then columns that each hold a time or `-`, and the limit. */
function figures(count: number | '-', columns: readonly string[], limit: number): string {
  const wide = columns.map((column) => column.padStart(9)).join(' ')
  return `${String(count).padStart(3)} ${wide} ${String(limit / 1000).padStart(4)} s`
}

const samplesLine = (sorted: readonly Sample[]): string =>
  `      samples: ${sorted.map(({ total }) => hundredths(total)).join(' ')}`

const byTotal = (one: Sample, other: Sample): number => one.total - other.total

const PRESSED_AS_FILE =
  "    次へ was written as a file, not pressed: its time is the bench's own, a few ms before the HUD would write it"

const SESSION_ROWS: readonly [Row, string][] = [
  ['hud', "the request → the bar's first drawing"],
  ['first-page', 'the request → the first page on screen'],
  ['next-prepared', '次へ → the next page, prepared'],
  ['next', '次へ → the next page, not prepared'],
  ['question', 'the question leaving the Mirror → the first text of its answer'],
]

/**
 * The table of the session mode.
 *
 * A row no run gave a sample to, while the other 次へ row has samples, is not measured: that is not a pass and not a
 * failure. dw + HUD over 1 s in any sample fails, and so does a row over its limit at the 95th percentile.
 *
 * @param asked.pages - The lines of the timing log that a run wrote for its pages (dw.tsv), by the run.
 */
export function sessionTable(
  measured: readonly RunSamples[],
  asked: {
    runs: number
    model: string
    effort: string
    press: 'click' | 'file'
    playground: boolean
    pages: (run: string) => string
  },
): Table {
  const { samples, warmUp, wrong } = collect(
    measured,
    Object.keys(LIMITS),
    // A run has one hud, one first page and one question, and two presses, which may both be the same row
    ['hud', 'first-page', 'question'],
  )
  const names = Array.from({ length: asked.runs }, (_, at) => `run-${at + 1}`)
  const of = (row: Row): Sample[] =>
    samples.filter(({ sample }) => sample.row === row).map(({ sample }) => sample)
  let kept = wrong.length === 0
  const lines = [
    `model ${asked.model}, effort ${asked.effort}; warm-up without a model, prompt cache state unknown`,
    `${'n'.padStart(3)} ${'median'.padStart(9)} ${'p95'.padStart(9)} ${'limit'.padStart(6)}`,
  ]
  for (const [row, words] of SESSION_ROWS) {
    const sorted = of(row).toSorted(byTotal)
    const found = percentiles(sorted)
    const limit = LIMITS[row]
    if (!found) {
      const other = row === 'next' ? 'next-prepared' : row === 'next-prepared' ? 'next' : undefined
      const empty = figures(0, ['-', '-'], limit)
      if (other && of(other).length > 0) {
        const why = row === 'next' ? 'every 次へ was prepared' : 'no 次へ was prepared'
        lines.push(`${empty}      not measured  ${words} (${why})`)
      } else {
        lines.push(`${empty}  ✗   ${words} (not measured)`)
        kept = false
      }
      continue
    }
    const { median, p95 } = found
    const ok = p95.total <= limit
    kept &&= ok
    const times = [inSeconds(median.total), inSeconds(p95.total)]
    lines.push(
      `${figures(sorted.length, times, limit)}  ${ok ? 'ok' : '✗ '}  ${words}`,
      `      ${'median'.padEnd(7)} ${stagesOf(median)}`,
      `      ${'p95'.padEnd(7)} ${stagesOf(p95)}`,
      samplesLine(sorted),
    )
    // A run counts only when its first 次へ, the one after Playground, was prepared (`whyNotCounted`)
    if (asked.playground && row === 'next-prepared') {
      const firsts = names.flatMap(
        (name) => samples.find(({ run, sample }) => run === name && sample.row === row) ?? [],
      )
      const after = firsts.map(({ sample }) => hundredths(sample.total)).join(' ')
      lines.push(`      the first 次へ of each run, after Playground: ${after}`)
    }
  }
  if (samples.length === 0) {
    lines.push('dw + HUD: not measured (no complete runs)')
    kept = false
  } else {
    const most = Math.max(...samples.map(({ sample }) => sample.dw))
    kept &&= most <= 1000
    lines.push(`dw + HUD: at most ${inSeconds(most)} in any sample (limit 1 s)  ${most <= 1000 ? 'ok' : '✗'}`)
  }
  // The page lines of each run's log. A run that did not count has no sample, and the log under its name can be an earlier
  // bench's (--out)
  const counted = names.filter((name) =>
    samples.some(({ run, sample }) => run === name && sample.row === 'hud'),
  )
  const pages = counted
    .flatMap((name) => asked.pages(name).split('\n'))
    .filter((line) => line.includes('\tdw.page\tfront'))
  const faulty = pages.filter((line) => line.endsWith('problem')).length
  lines.push(`pages that came up with a problem: ${faulty} of ${pages.length}`)
  if (warmUp.size > 0) {
    const waits = (['hud', 'first-page', 'next-prepared'] as const).flatMap((row) => {
      const sample = warmUp.get(row)
      return sample ? [`${row} ${inSeconds(sample.total)}`] : []
    })
    lines.push(`warm-up (no session): ${waits.join(', ')}`)
  }
  if (asked.press === 'file') lines.push(PRESSED_AS_FILE)
  lines.push(...wrong.map((what) => `  ✗ ${what}`))
  return { lines, kept }
}

/**
 * The table of the commands' share: every sample, the median and the 95th percentile against the limit of issue 80. A
 * sample is the whole wait. Rows the bench cannot measure print `-`.
 */
export function commandTable(
  measured: readonly RunSamples[],
  asked: { runs: number; press: 'click' | 'file'; pause: boolean },
): Table {
  const prepared = asked.pause
    ? '次へ → the prepared Pause Note, idle'
    : '次へ → the next Note or page, prepared'
  const rows: readonly [Row, string][] = [
    ['hud', '/desktop-walkthrough → the HUD on screen'],
    ['first-page', '/desktop-walkthrough → the first page or Note'],
    ['next-prepared', prepared],
  ]
  const ids = rows.map(([row]) => row)
  const { samples, warmUp, wrong } = collect(measured, ids, ids)
  const names = Array.from({ length: asked.runs }, (_, at) => `run-${at + 1}`)
  let kept = wrong.length === 0
  const head = ['n'.padStart(3), ...['median', 'p95', 'warm-up'].map((word) => word.padStart(9))]
  const lines = [
    `${head.join(' ')} ${'limit'.padStart(6)}      the whole wait with no model in it: from → to`,
  ]
  for (const [row, words] of rows) {
    const mine = samples.filter(({ sample }) => sample.row === row)
    const absent = names.filter((name) => !mine.some(({ run }) => run === name))
    const limit = LIMITS[row]
    const sorted = mine.map(({ sample }) => sample).toSorted(byTotal)
    const found = percentiles(sorted)
    if (absent.length > 0 || !found) {
      const runs = absent.map((name) => name.replace('run-', '')).join(', ')
      const empty = figures(sorted.length, ['-', '-', '-'], limit)
      lines.push(`${empty}  ✗   ${words} (not measured by run ${runs})`)
      kept = false
      continue
    }
    const { median, p95 } = found
    const ok = p95.total <= limit
    kept &&= ok
    const warm = warmUp.get(row)
    const times = [median, p95, warm].map((sample) => (sample ? inSeconds(sample.total) : '-'))
    lines.push(
      `${figures(sorted.length, times, limit)}  ${ok ? 'ok' : '✗ '}  ${words}`,
      `      median  ${stagesOf(median)}`,
      `      p95     ${stagesOf(p95)}`,
      samplesLine(sorted),
    )
  }
  const needsModel = '(needs a model: dw timing on a real walkthrough)'
  const none = ['-', '-', '-']
  lines.push(
    `${figures('-', none, LIMITS.next)}      次へ → the next Note or page, not prepared ${needsModel}`,
    `${figures('-', none, LIMITS.question)}      a Mirror question → the first line of the answer ${needsModel}`,
  )
  if (asked.press === 'file') lines.push(PRESSED_AS_FILE)
  lines.push(...wrong.map((what) => `  ✗ ${what}`))
  return { lines, kept }
}
