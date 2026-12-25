import { spawnSync } from 'node:child_process'
import {
  appendFileSync,
  closeSync,
  cpSync,
  existsSync,
  mkdirSync,
  openSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import path from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'

import { readText } from '../../../dw/src/os/files.ts'
import type { Tools } from '../../../dw/src/os/tools.ts'
import { heldBy, type GuiLock } from '../gui/lock.ts'
import { complain } from '../gui/print.ts'
import { ROOT } from '../lib/root.ts'
import { Hand } from './hand.ts'
import type { BenchOptions } from './options.ts'
import { supervise, type Supervised } from './supervise.ts'

/** The longest one command of a run may take: dw go of the warm-up run builds the HUD's program. */
const COMMAND_LIMIT_S = 300

/** What a run of the bench gave: its status (3: a page did not render) and what dw timing --tsv printed. */
export interface RunResult {
  status: number
  tsv: string
}

/**
 * What the runs of the bench share: its state folder and its results, the programs it starts, and their end.
 *
 * Every program holds the lock of this desktop, runs under a limit in a process group of its own, and is ended with what
 * it started when the bench ends. Nothing of the session that started the bench is inherited.
 */
export class Stage {
  readonly options: BenchOptions
  readonly tools: Tools
  readonly scratch: string
  /** The state folder of the bench's dw. */
  readonly state: string
  /** The folder of the results. It stays. */
  readonly out: string
  readonly hand: Hand
  readonly dwProgram = path.join(ROOT, 'scripts/dw')
  /** The log of the run that is on. What its programs print goes there. */
  log = ''
  /** The records folder of the bench's dw. A session run has one of its own. */
  config: string
  /** Variables that a mode adds for every program (the stand-in IDE of --pause). */
  readonly env: Record<string, string> = {}
  readonly #lock: GuiLock
  readonly #running = new Set<Supervised>()
  /** What the end of a walkthrough still needs: the stand-in IDE. */
  readonly #lasting = new Set<Supervised>()
  /** The bench ends: what a run would still start does not start. */
  #closing: Promise<void> | undefined

  constructor(options: BenchOptions, tools: Tools, lock: GuiLock, scratch: string, out: string) {
    this.options = options
    this.tools = tools
    this.#lock = lock
    this.scratch = scratch
    this.out = out
    this.state = path.join(scratch, 'state')
    this.config = path.join(scratch, 'config')
    for (const folder of [this.state, this.config]) mkdirSync(folder, { recursive: true })
    this.hand = new Hand(
      this.state,
      options.press === 'file'
        ? undefined
        : { press: (label) => this.#click([label], 2), type: (text) => this.#click(['--input', text], 20) },
    )
  }

  /** Where the helper that clicks is built (fixtures/bench/press.swift). */
  get helper(): string {
    return path.join(this.scratch, 'press')
  }

  async #click(args: string[], seconds: number): Promise<boolean> {
    const [hud] = this.huds()
    if (hud === undefined) return false
    return (await this.run(this.helper, [hud, ...args], { seconds })) === 0
  }

  /** Writes a line into the log of the run. */
  note(line: string): void {
    if (this.log !== '') appendFileSync(this.log, `${line}\n`)
  }

  /** The environment of the bench's programs. */
  environment(): Record<string, string | undefined> {
    const {
      CLAUDE_CODE_SESSION_ID: _session,
      CLAUDECODE: _inside,
      DW_DEBUG_MCP_HEADERS_FILE: _headers,
      DW_DEBUG_MCP_URL: _url,
      ...env
    } = process.env
    return { ...env, DW_HOME: this.state, DW_CONFIG: this.config, ...this.env }
  }

  /**
   * Starts a program whose output goes into the run's log.
   *
   * @param options.keep - Its standard input and output are the caller's.
   * @param options.lasting - It goes last: dw end still talks to it.
   */
  start(
    program: string,
    args: readonly string[],
    options: { seconds?: number; env?: Record<string, string>; keep?: boolean; lasting?: boolean } = {},
  ): Supervised {
    if (this.#closing) return NEVER
    const running = this.#launch(program, args, options)
    // Whoever waits for a program that the end of the bench ended waits until this process is gone, too: its status would
    // read as a failure of the run
    return { ...running, done: running.done.then((status) => (this.#closing ? NEVER.done : status)) }
  }

  #launch(
    program: string,
    args: readonly string[],
    options: { seconds?: number; env?: Record<string, string>; keep?: boolean; lasting?: boolean },
  ): Supervised {
    const log = this.log === '' ? 'ignore' : openSync(this.log, 'a')
    const streams = heldBy(this.#lock, options.keep ? 'pipe' : log, log)
    if (options.keep) streams[0] = 'pipe'
    const running = supervise(options.seconds ?? COMMAND_LIMIT_S, program, args, {
      cwd: ROOT,
      env: { ...this.environment(), ...options.env },
      stdio: streams,
    })
    if (log !== 'ignore') closeSync(log)
    const those = options.lasting ? this.#lasting : this.#running
    those.add(running)
    void running.done.then(() => those.delete(running))
    return running
  }

  /** Runs a program to its end and gives its status. */
  run(
    program: string,
    args: readonly string[],
    options: { seconds?: number; env?: Record<string, string> } = {},
  ): Promise<number> {
    return this.start(program, args, options).done
  }

  dw(...args: string[]): Promise<number> {
    return this.run(this.dwProgram, args)
  }

  /** What `dw timing --tsv` prints for the walkthrough that runs; undefined when it fails. */
  async measure(): Promise<string | undefined> {
    const timing = this.start(this.dwProgram, ['timing', '--tsv'], { seconds: 60, keep: true })
    let tsv = ''
    timing.stdin?.end()
    const read = new Promise((resolve) => timing.stdout?.on('close', resolve) ?? resolve(undefined))
    timing.stdout?.setEncoding('utf8').on('data', (text: string) => (tsv += text))
    const status = await timing.done
    await read
    return status === 0 ? tsv : undefined
  }

  /** Whether the turns' lines of the timing log hold the prompt that ran the skill. */
  turnsHoldTheSkill(): boolean {
    return this.turnFiles().some((text) => text.includes('prompt\tskill'))
  }

  /** The texts of the timing log's files of turns: what the Bridge wrote. */
  turnFiles(): string[] {
    const timing = path.join(this.state, 'timing')
    if (!existsSync(timing)) return []
    return readdirSync(timing)
      .filter((name) => /^turn-.*\.tsv$/.test(name))
      .map((name) => readText(path.join(timing, name)) ?? '')
  }

  /** Keeps the timing log of a run in the results, before dw end archives it into the state folder, which goes. */
  saveTiming(name: string): void {
    const timing = path.join(this.state, 'timing')
    if (!existsSync(timing)) return
    const kept = path.join(this.out, `${name}-timing`)
    rmSync(kept, { recursive: true, force: true })
    try {
      cpSync(timing, kept, { recursive: true })
    } catch {
      this.note('could not save the timing log')
    }
  }

  /**
   * The ids of the bench's own HUDs: the processes of the HUD's program in the bench's state folder, whether or not one has
   * written hud.pid yet.
   */
  huds(): string[] {
    const program = `^${this.state}/bin/[0-9a-f]+/StatusHUD`
    const { stdout } = spawnSync(this.tools.PGREP_BIN, ['-f', program], { encoding: 'utf8' })
    return (stdout ?? '').split('\n').filter((pid) => pid !== '')
  }

  /**
   * Ends the walkthrough of a run and its HUD, and sees every HUD of the bench gone. False when dw end failed (what it
   * would have closed may still be open) or a HUD still runs after 5 s; what went wrong is in the run's log.
   */
  endHud(): Promise<boolean> {
    return this.#closing ? new Promise(() => {}) : this.#endHud((line) => this.note(line))
  }

  async #endHud(say: (line: string) => void): Promise<boolean> {
    if (!existsSync(path.join(this.state, 'bridge/owner')) && this.huds().length === 0) return true
    const ended = await this.#launch(this.dwProgram, ['end'], { seconds: 60 }).done
    if (ended !== 0) say(`dw-bench: dw end failed (status ${ended})`)
    for (let look = 0; this.huds().length > 0; look++) {
      if (look === 20) this.#signalHuds('SIGTERM')
      if (look === 40) this.#signalHuds('SIGKILL')
      if (look >= 50) {
        say(`dw-bench: the bench's HUD still runs (pid ${this.huds().join(' ')})`)
        return false
      }
      await sleep(100)
    }
    return ended === 0
  }

  #signalHuds(signal: NodeJS.Signals): void {
    for (const pid of this.huds()) {
      try {
        process.kill(Number(pid), signal)
      } catch {
        // Gone already
      }
    }
  }

  /**
   * The end of the bench, however it comes: what still runs is ended and seen gone, then the HUD, and only then the scratch
   * folder is removed. The results stay.
   */
  close(): Promise<void> {
    return (this.#closing ??= this.#close())
  }

  async #close(): Promise<void> {
    await Promise.all([...this.#running].map((one) => one.end()))
    this.log = ''
    const gone = await this.#endHud(complain)
    await Promise.all([...this.#lasting].map((one) => one.end()))
    if (gone) rmSync(this.scratch, { recursive: true, force: true })
    else complain(`dw-bench: the bench's state stays in ${this.scratch}`)
  }

  /** Writes the settings of the bench's HUD. */
  writeSettings(settings: Record<string, number>): void {
    writeFileSync(path.join(this.state, 'settings.json'), `${JSON.stringify(settings)}\n`)
  }
}

const NEVER: Supervised = {
  pid: undefined,
  stdin: null,
  stdout: null,
  done: new Promise(() => {}),
  end: () => Promise.resolve(),
  runs: () => false,
}
