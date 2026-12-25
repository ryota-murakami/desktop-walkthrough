/** A wait of `dw timing --tsv`: the row it belongs to, and where its time went, in ms. */
export interface Sample {
  row: string
  total: number
  commands: number
  outside: number
  dw: number
  webkit: number
  tools: number
  model: number
  answering: number
}

/** The samples of one run. */
export interface RunSamples {
  /** `run-<n>`, or `warm-up`. */
  run: string
  /** What dw timing --tsv printed. */
  tsv: string
}

/** Reads a line of `dw timing --tsv`, or gives why it is no measurement. */
export function readSample(run: string, line: string): Sample | string {
  const [row = '', ...figures] = line.split('\t')
  if (figures.length !== 8 || !figures.every((figure) => /^[0-9]{1,9}$/.test(figure))) {
    return `a line that is no measurement: ${run}\t${line}`
  }
  const [total = 0, commands = 0, outside = 0, dw = 0, webkit = 0, tools = 0, model = 0, answering = 0] =
    figures.map(Number)
  if (commands + outside !== total) return `${run} ${row}: ${commands} + ${outside} is not ${total}`
  if (dw + webkit + tools + model !== total) return `${run} ${row}: the stages are not ${total}`
  return { row, total, commands, outside, dw, webkit, tools, model, answering }
}

const linesOf = (tsv: string): string[] => tsv.split('\n').filter((line) => line !== '')

/**
 * Why the samples of a session run do not count; undefined when they do: one hud, one first-page, one question and two
 * 次へ.
 *
 * With --playground the first 次へ, the one after Playground, must be prepared (dw timing prints the rows in the order the
 * waits ended); the second may be either row, as without it.
 */
export function whyNotCounted(tsv: string, playground: boolean): string | undefined {
  const rows = linesOf(tsv).map((line) => line.split('\t', 1)[0]!)
  const count = (row: string): number => rows.filter((one) => one === row).length
  const presses = rows.filter((row) => row === 'next' || row === 'next-prepared')
  if (count('hud') !== 1 || count('first-page') !== 1 || count('question') !== 1 || presses.length !== 2) {
    return 'dw timing --tsv did not have one hud, one first-page, one question and two next samples'
  }
  return playground && presses[0] !== 'next-prepared'
    ? 'the first 次へ, after Playground, was not prepared'
    : undefined
}

/** `1.23 s`, as C prints it: half a hundredth goes to the even one. */
export function inSeconds(ms: number): string {
  return `${hundredths(ms)} s`
}

export function hundredths(ms: number): string {
  // The only thousandths that a binary fraction holds as exactly half a hundredth
  const half = ms % 500 === 125
  return (half ? Math.floor(ms / 10) / 100 : ms / 1000).toFixed(2)
}

/** The stages of a wait: where its time went. */
export function stagesOf(sample: Sample): string {
  const { model, tools, webkit, dw } = sample
  return `model ${inSeconds(model)}  other tools ${inSeconds(tools)}  WebKit ${inSeconds(webkit)}  dw + HUD ${inSeconds(dw)}`
}

/** The samples of a run that did not count, one a line, for the log of what it got to. */
export function partialSamples(tsv: string): string[] {
  return linesOf(tsv).flatMap((line) => {
    const sample = readSample('', line)
    return typeof sample === 'string'
      ? []
      : [`    ${sample.row} ${inSeconds(sample.total)}   ${stagesOf(sample)}`]
  })
}

/** What the lines of the runs hold: the samples of each run, those of the warm-up, and what is wrong with a line. */
export interface Collected {
  samples: { run: string; sample: Sample }[]
  warmUp: Map<string, Sample>
  wrong: string[]
}

/**
 * Reads the lines of every run.
 *
 * @param rows - The rows of the table. Another one is left out.
 * @param once - Those that a run has once. A second one is a mistake.
 */
export function collect(
  runs: readonly RunSamples[],
  rows: readonly string[],
  once: readonly string[],
): Collected {
  const found: Collected = { samples: [], warmUp: new Map(), wrong: [] }
  for (const { run, tsv } of runs) {
    for (const line of linesOf(tsv)) {
      const sample = readSample(run, line)
      if (typeof sample === 'string') found.wrong.push(sample)
      else if (run === 'warm-up') found.warmUp.set(sample.row, sample)
      else if (rows.includes(sample.row)) {
        const twice = found.samples.some((one) => one.run === run && one.sample.row === sample.row)
        if (twice && once.includes(sample.row)) found.wrong.push(`${run} measured ${sample.row} twice`)
        else found.samples.push({ run, sample })
      }
    }
  }
  return found
}

/** The median and the 95th percentile (nearest rank: of ten samples, the largest) of samples sorted by their total. */
export function percentiles(sorted: readonly Sample[]): { median: Sample; p95: Sample } | undefined {
  const median = sorted[Math.floor(sorted.length / 2)]
  const p95 = sorted[Math.max(1, Math.ceil((95 * sorted.length) / 100)) - 1]
  return median && p95 ? { median, p95 } : undefined
}
