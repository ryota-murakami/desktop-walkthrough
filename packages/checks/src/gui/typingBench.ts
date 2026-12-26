import { spawn, spawnSync, type ChildProcess } from 'node:child_process'
import { once } from 'node:events'
import { copyFileSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'

import { readBody, readText } from '../../../dw/src/os/files.ts'
import { statusOf } from '../../../dw/src/os/run.ts'
import { ROOT } from '../lib/root.ts'
import { unlessEnded } from '../lib/signals.ts'
import { buildHudProgram } from './library.ts'
import { heldBy, type GuiLock } from './lock.ts'
import { print, writeAll } from './print.ts'

/** What scripts/hud-typing-bench was asked to measure. */
export interface Bench {
  /** The checkout whose HUD and Mirror page it measures. */
  tree: string
  /** The tree has the HUD's own Input box (hud/InputBox.swift). */
  ownBox: boolean
  box: 'page' | 'native'
  keys: number
  rows: number
  shape: 'walkthrough' | 'tables'
  typing: 'plain' | 'japanese'
  cores: number
  /** Busy threads in the busy rows. */
  load: number
  check: boolean
  idleOnly: boolean
  keep: boolean
  notes: boolean
}

/** One row: what it is called, how often the Transcript is rewritten in a second, and the busy threads beside it. */
interface Row {
  label: string
  updates: 0 | 4
  busy: number
}

/** What a run of a row said in its line. A number that cannot be read is undefined. */
export interface Measured {
  median: number | undefined
  p95: number | undefined
  lost: number | undefined
  textIsRight: boolean
}

const SETTINGS = {
  'ask.notify': 0,
  'ask.sound': 0,
  'explain.visible': 0,
  'feedback.effects': 0,
  'feedback.sound': 0,
  'hud.toggleKey': 0,
  'keycast.show': 0,
  'layout.applied': 1,
  'mirror.summonKey': 0,
  'mirror.visible': 1,
  'sound.volume': 0,
  'side.askKey': 0,
  'stop.hotkey': 0,
}

/** The runs of the bench: its program, one scratch state folder a row, and the load beside it. */
export class TypingBench {
  readonly #bench: Bench
  readonly #lock: GuiLock
  readonly #work = mkdtempSync(path.join(tmpdir(), 'tmp.'))
  readonly #program = path.join(this.#work, 'hud-typing-bench')
  #load: ChildProcess | undefined
  /** Where the run that is on leaves the id of the user's input source, until it has put it back. */
  #inputSource = ''
  #count = 0

  constructor(bench: Bench, lock: GuiLock) {
    this.#bench = bench
    this.#lock = lock
  }

  /** The HUD of the tree as a library, and the bench against it. False, with the compiler's errors said, when it fails. */
  async build(): Promise<boolean> {
    let said = ''
    const { tree } = this.#bench
    const say = (text: string): void => void (said += text)
    if (await buildHudProgram({ name: 'typing-bench', program: this.#program, tree, say })) return true
    writeAll(2, `hud-typing-bench: the build failed; the compiler's errors follow\n${said}`)
    return false
  }

  /** Ends the load and takes the scratch folders away, unless they are to stay. Also what a signal does to a run. */
  end(): void {
    this.#load?.kill()
    this.#putInputSourceBack()
    if (!this.#bench.keep) rmSync(this.#work, { recursive: true, force: true })
  }

  /** A run that ended before it could put the input source back left its id. */
  #putInputSourceBack(): void {
    const source = this.#inputSource === '' ? '' : readBody(this.#inputSource)
    if (source !== '') spawnSync(this.#program, ['--select-input', source], { stdio: 'inherit' })
    this.#inputSource = ''
  }

  /** Measures the rows of the bench, idle and busy. Gives the status of the last one that failed, or 0. */
  async everyRow(): Promise<number> {
    const { box, ownBox, load, idleOnly } = this.#bench
    // The older message box is hidden while the page is shown: no page, so nothing is rewritten for it
    const beside = box === 'page' || ownBox
    const name = box === 'page' ? "page's box" : ownBox ? 'Input box' : "HUD's older box, no page"
    const idle: Row[] = [
      { label: `${name}, idle`, updates: 0, busy: 0 },
      { label: `${name}, Transcript rewritten 4 times a second`, updates: 4, busy: 0 },
    ]
    const busy: Row[] = [
      { label: `${name}, machine busy`, updates: 0, busy: load },
      { label: `${name}, rewritten 4 times a second, machine busy`, updates: 4, busy: load },
    ]
    let failed = 0
    for (const row of idleOnly ? idle : [...idle, ...busy]) {
      if (row.updates > 0 && !beside) continue
      failed = (await this.#row(row)) || failed
    }
    return failed
  }

  /**
   * One row, and with --check its limits when it is an idle one: no key lost, the right text at the end, a median of 50 ms
   * and a 95th percentile of 100 ms at most. Gives the program's own status, or 1 when the row is over a limit.
   */
  async #row(row: Row): Promise<number> {
    const first = await this.#runRow(row)
    if (first.status !== 0 || !this.#bench.check || row.busy > 0) return first.status
    const verdict = await judge(first.measured, async () => {
      const again = await this.#runRow(row)
      return again.status === 0 ? again.measured : again.status
    })
    if (typeof verdict === 'number') return verdict
    if (verdict.runs.length > 1) {
      const which = verdict.within ? 'the last run' : 'no run'
      print(
        `hud-typing-bench: measured again (${row.label}), median/95th percentile in ms: ${verdict.runs.join(' ')}: ${which} within both limits`,
      )
    }
    if (verdict.over === '') return 0
    print(`hud-typing-bench: over the limit of an idle row (${row.label}):${verdict.over}`)
    return 1
  }

  /** One run of a row: a scratch state folder, the stand-ins of a Bridge, then the program. Prints its line. */
  async #runRow({ label, updates, busy }: Row): Promise<{ status: number; measured: Measured }> {
    const { box, ownBox, tree, keys, rows, shape, typing, notes } = this.#bench
    const scratch = path.join(this.#work, `state-${this.#count++}`)
    const at = (name: string): string => path.join(scratch, name)
    mkdirSync(at('bridge'), { recursive: true })
    mkdirSync(at('mirror'))
    writeFileSync(at('bridge/owner'), 'typing-bench-session')
    writeFileSync(at('bridge/state.json'), '{"busy": true}\n')
    writeFileSync(at('status.txt'), 'The typing bench is running')
    // The page and a Transcript make the HUD show the page. Only the older message box is measured without it: that HUD
    // hides its box while the page is shown
    if (box === 'page' || ownBox) {
      copyFileSync(path.join(tree, 'packages/mirror/dist/index.html'), at('mirror/index.html'))
    }
    writeFileSync(at('settings.json'), `${JSON.stringify(SETTINGS, undefined, 2)}\n`)
    const run = `${Math.floor(Date.now() / 1000)}-${process.pid}-${this.#count}`
    writeFileSync(at('.hud-typing-bench'), `${run}\n`)
    if (busy > 0) {
      // The load of a Mac that many apps keep busy (runLoad in the program), up before the HUD starts
      const streams = heldBy(this.#lock, 'ignore', 'ignore')
      this.#load = spawn(this.#program, ['--load-only', String(busy)], { stdio: streams })
      await unlessEnded(() => sleep(1000))
    }
    const { DW_CLAUDE_WINDOW: _window, DW_OWNER_PID: _owner, ...env } = process.env
    const asked = Object.entries({ box, keys, updates, rows, shape, typing, label })
    this.#inputSource = at('input-source')
    const said = await this.#output(
      [scratch, ...asked.flatMap(([option, value]) => [`--${option}`, String(value)])],
      { ...env, HUD_TYPING_BENCH_RUN: run },
      at('bench.log'),
    )
    print(said.line)
    this.#putInputSourceBack()
    // The run's own notes (the HUD's windows as the window server counts them) follow its row when asked for
    if (notes) {
      for (const note of (readText(at('bench.log')) ?? '').split('\n').slice(0, -1)) print(`    ${note}`)
    }
    await this.#endLoad()
    return { status: said.status, measured: readRow(said.line) }
  }

  /** Ends the load and waits for it: the next row is an idle one, or begins with a load of its own. */
  async #endLoad(): Promise<void> {
    const load = this.#load
    if (!load) return
    this.#load = undefined
    const gone = once(load, 'exit')
    if (load.exitCode === null && load.signalCode === null && load.kill()) await gone
  }

  /** Runs the program and gives its status and what it printed; what it says on standard error goes into LOG. */
  #output(args: string[], env: NodeJS.ProcessEnv, log: string): Promise<{ status: number; line: string }> {
    const start = (resolve: (said: { status: number; line: string }) => void): void => {
      const stdio = heldBy(this.#lock, 'pipe', 'pipe')
      const child = spawn(this.#program, args, { cwd: ROOT, env, stdio })
      let line = ''
      let errors = ''
      child.stdout?.setEncoding('utf8').on('data', (text: string) => (line += text))
      child.stderr?.setEncoding('utf8').on('data', (text: string) => (errors += text))
      child.on('error', (error) => {
        writeFileSync(log, error.message)
        resolve({ status: 127, line: '' })
      })
      child.on('close', (code, signal) => {
        writeFileSync(log, errors)
        resolve({ status: statusOf(code, signal), line: line.trimEnd() })
      })
    }
    return unlessEnded(() => new Promise(start))
  }
}

/** Reads the line of a run: `<label>⇥box=native⇥…⇥median=12 ms⇥p95=…⇥lost=0⇥text=ok⇥…`. */
export function readRow(line: string): Measured {
  const number = (name: string): number | undefined => {
    const found = new RegExp(`.*\\s${name}=([0-9]+)`, 's').exec(line)?.[1]
    return found === undefined ? undefined : Number(found)
  }
  return {
    median: number('median'),
    p95: number('p95'),
    lost: number('lost'),
    textIsRight: line.includes('\ttext=ok\t'),
  }
}

/** What --check says of an idle row. */
export interface Verdict {
  /** The median and the 95th percentile of each run, as `<median>/<p95>`. */
  runs: string[]
  /** The last run is within both limits. */
  within: boolean
  /** What the row breaks, each part behind a blank; '' for a row that passes. */
  over: string
}

/** What a run breaks that no second run may excuse: a key that was lost, a text that is wrong. */
function broken({ lost, textIsRight }: Measured): string {
  return `${lost === 0 ? '' : ` lost=${lost ?? 'unread'}`}${textIsRight ? '' : ' text'}`
}

const overLimit = (name: string, value: number | undefined, limit: number): string =>
  value !== undefined && value <= limit ? '' : ` ${name}=${value ?? 'unread'}>${limit}`

/** The times of a run over their limits: 50 ms (median) and 100 ms (95th percentile). */
function slow({ median, p95 }: Measured): string {
  return overLimit('median', median, 50) + overLimit('p95', p95, 100)
}

/**
 * Judges an idle row, and measures it again when its times alone are over: up to three times in all. It passes with the
 * first run within both limits. A status is what a run of its own ended with.
 *
 * A time over its limit can be a slow moment of the machine: a busy runner of CI adds time and takes none away. Its two
 * failures on 2026-12-24 had the usual median of 8 to 11 ms, and 95th percentiles of 177, 48, 211 and 103, 65, 217 ms
 * (issue 276). A HUD that got slow is slow in every run. Each run is judged by its own pair of numbers: the median of one
 * run and the 95th percentile of another are no run anybody measured. A lost key or a wrong text is never measured again.
 */
export async function judge(
  first: Measured,
  again: () => Promise<Measured | number>,
): Promise<Verdict | number> {
  const pair = ({ median, p95 }: Measured): string => `${median}/${p95}`
  const unread = ({ median, p95 }: Measured): boolean => median === undefined || p95 === undefined
  const runs = [pair(first)]
  const firstSlow = slow(first)
  if (broken(first) !== '' || firstSlow === '' || unread(first)) {
    // The times count only for a row that is whole
    return { runs, within: firstSlow === '', over: broken(first) || firstSlow }
  }
  while (runs.length < 3) {
    const run = await again()
    if (typeof run === 'number') return run
    // A run that lost a key, shows a wrong text or cannot be read ends it there: no third run excuses it
    const over = broken(run) + (unread(run) ? ' times=unread' : '')
    if (over !== '') return { runs: [], within: false, over }
    runs.push(pair(run))
    if (slow(run) === '') return { runs, within: true, over: '' }
  }
  return { runs, within: false, over: ` 3 of 3 runs over a limit (the first:${firstSlow})` }
}
