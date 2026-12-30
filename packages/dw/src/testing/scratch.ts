import { spawn, spawnSync } from 'node:child_process'
import {
  chmodSync,
  closeSync,
  constants,
  existsSync,
  mkdirSync,
  mkdtempSync,
  openSync,
  readdirSync,
  readFileSync,
  realpathSync,
  renameSync,
  rmSync,
  statSync,
  symlinkSync,
  utimesSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'

import { inject, onTestFinished } from 'vitest'

import { createDw, type Dw } from '../dw.ts'
import { hudProgram } from '../hud/program.ts'
import { errorCode } from '../os/files.ts'
import { signalAll } from '../os/process.ts'
import { statusOf } from '../os/run.ts'
import { StandInHud } from './hud.ts'

/** What a `dw` that a test started left. */
export interface Outcome {
  status: number
  stdout: string
  stderr: string
  /** Both streams, in the order of their chunks: what the agent reads. */
  output: string
}

/** How a test starts `dw`. */
export interface StartOptions {
  /** Over the environment of the scratch folder; undefined takes a variable away. */
  env?: Record<string, string | undefined>
  input?: string
  /** Its standard input is this file, as a heredoc is one, or stays open without a word (`open`). `input` counts for nothing */
  inputFrom?: 'open' | { file: string }
  cwd?: string
  /** It leads a process group of its own, as a prepared step does: the test ends the group with `-pid`. */
  ownGroup?: boolean
}

/** A `dw` that runs. */
export interface Running {
  pid: number
  /** Everything it has printed so far */
  output: () => string
  done: Promise<Outcome>
}

/**
 * Shell text that stands still while CONDITION holds, and no longer than the tests run.
 *
 * Why it exists: what a stand-in waits for, a file or the end of its folder, comes from the test. A run of the tests that
 * is killed never gives it and leaves the folder: a stand-in that asks for nothing else would run for good (issue 350).
 *
 * @param condition - A command of the shell: `[ ! -e may-end ]`.
 * @param turn - What it does each time around, with a pause in it.
 */
export function standWhile(condition: string, turn = 'sleep 0.02'): string {
  return `while ${condition} && kill -0 ${process.pid} 2> /dev/null; do ${turn}; done`
}

/** The session that owns the walkthrough of a scratch folder. */
export const SESSION = 'session-of-the-test'

/**
 * A state folder, a folder of Records and stand-ins for the programs, for one test. It goes with the test.
 *
 * Why it exists: a test starts the real `scripts/dw` and looks at its output, its exit status and its files. Only what
 * lies outside `dw` has a stand-in: the programs it starts (`program`) and the HUD (`hud`).
 */
export class Scratch {
  readonly folder = realpathSync(mkdtempSync(path.join(tmpdir(), 'dw-test-')))
  readonly state = path.join(this.folder, 'state')
  readonly config = path.join(this.folder, 'config')
  readonly records = path.join(this.config, 'walkthroughs')
  /** Stand-in programs: first on PATH, where scripts/test-tools looks. */
  readonly bin = path.join(this.folder, 'bin')
  /** The home folder `dw` sees: nothing of this Mac's user is read. */
  readonly home = path.join(this.folder, 'home')
  /** The plugin whose scripts/dw a test starts. One that needs another folder than `pluginWith`'s links puts it here */
  plugin = inject('plugin')
  env: Record<string, string | undefined>
  readonly #huds: StandInHud[] = []
  readonly #releases: (() => void)[] = []
  /** A command was started that leaves a process of its own behind. */
  #leavesBehind = false

  constructor() {
    for (const folder of [this.state, this.records, this.bin, this.home, path.join(this.folder, 'tmp')]) {
      mkdirSync(folder, { recursive: true })
    }
    // As a user who switched it on: `dw note` has tests of its own for the Note as installed, which is off (issue 354)
    writeFileSync(path.join(this.state, 'settings.json'), '{"note.on": 1}\n')
    this.env = {
      HOME: this.home,
      PATH: `${this.bin}:${process.env['PATH']}`,
      LANG: 'en_US.UTF-8',
      TMPDIR: path.join(this.folder, 'tmp'),
      DW_HOME: this.state,
      DW_CONFIG: this.config,
      DW_SKILL_DIR: this.plugin,
      DW_TOOLS: path.join(this.plugin, 'scripts/test-tools'),
      // Without it scripts/dw would ask the version manager of whoever runs the tests
      VP_NODE_VERSION: process.env['VP_NODE_VERSION'],
    }
    // No test reaches the network: one that needs an answer puts its own stand-in there
    this.program('curl', 'exit 22')
    this.program('gh', 'exit 1')
    // Nor the owner's screen or Claude Code: the real agent-desktop would open a session of its own
    this.program('agent-desktop', 'exit 1')
    this.program('claude', 'exit 1')
    // Nor builds the real HUD, which would then show on the screen of whoever runs the tests: `placeHud` gives a stand-in
    this.program('swiftc', 'exit 1')
    // The app around such a stand-in needs no signature, and every launch would wait for one
    this.program('codesign', 'exit 0')
  }

  /** The path of a file of the state folder. */
  at(...names: string[]): string {
    return path.join(this.state, ...names)
  }

  /** Writes a file of the state folder, its folder included. Gives its path. */
  write(name: string, text: string): string {
    return this.writeAt(this.at(name), text)
  }

  writeAt(file: string, text: string | Uint8Array): string {
    // The files of the tree are the plugin's own, which every other test reads
    if (!file.startsWith(`${this.folder}/`)) throw new Error(`a test may not write ${file}`)
    mkdirSync(path.dirname(file), { recursive: true })
    // By rename: a dw that runs meanwhile must not read an empty file. What is there, a link too, goes
    const part = path.join(this.folder, '.written')
    writeFileSync(part, text)
    renameSync(part, file)
    return file
  }

  /** The text of a file of the state folder; undefined when it is not there. */
  read(name: string): string | undefined {
    const file = this.at(name)
    try {
      return readFileSync(file, 'utf8')
    } catch (error) {
      // Not looked for first: a dw beside the test can take the file away, or write it anew, at any moment
      if (errorCode(error) === 'ENOENT' || !existsSync(file)) return undefined
      throw error
    }
  }

  /**
   * The pid that a program of the test writes into a file of the state folder, as soon as it is there.
   *
   * Why it exists: the file is there before the pid is in it. An empty text counts as a process that is gone, and a test that
   * waits for the end of one passed without having looked at it (issue 395).
   */
  pidIn(name: string): Promise<number> {
    return eventually(() => Number(this.read(name)) || undefined)
  }

  /** Dates a file: SECONDS ago. */
  age(name: string, seconds: number): void {
    const then = new Date(Date.now() - seconds * 1000)
    utimesSync(this.at(name), then, then)
  }

  /** Makes this session the owner of a walkthrough, as dw start leaves the folder. */
  own(session = SESSION): void {
    this.env['CLAUDE_CODE_SESSION_ID'] = session
    this.env['CLAUDE_PID'] = String(process.pid)
    this.write('bridge/owner', session)
    this.write('bridge/watch.gen', 'generation-1\n')
    this.write('owner.pid', String(process.pid))
  }

  /** A Record that the walkthrough is kept in, with its journal. Gives its folder. */
  record(name = 'demo'): string {
    const folder = path.join(this.records, name)
    this.writeAt(path.join(folder, 'journal.md'), `# 記録：${name}\n`)
    mkdirSync(path.join(folder, 'pages'), { recursive: true })
    this.write('record_dir', folder)
    return folder
  }

  journal(name = 'demo'): string {
    return readFileSync(path.join(this.records, name, 'journal.md'), 'utf8')
  }

  /**
   * Puts a stand-in for a program first on PATH. It notes its arguments (`calls`) and then runs BODY.
   *
   * @param body - Shell text: `echo '{"ok":true}'`. The arguments are in "$@".
   */
  program(name: string, body: string): void {
    const file = path.join(this.bin, name)
    const log = path.join(this.folder, `calls-${name}`)
    // A link to a program of this Mac must not be written through
    rmSync(file, { force: true })
    writeFileSync(file, `#!/bin/bash\n{ printf '%s\\037' "$@"; printf '\\036'; } >> '${log}'\n${body}\n`)
    chmodSync(file, 0o755)
  }

  /**
   * Gives `dw` a plugin folder of its own: this one's, by links, but for the files given. A folder of FILES holds them
   * alone. Gives the folder.
   *
   * @param files - Texts by their paths in the plugin, such as `hud/HUD.swift`.
   */
  pluginWith(files: Record<string, string>, name = 'plugin'): string {
    const folder = path.join(this.folder, name)
    const own = new Set(Object.keys(files).map((file) => path.dirname(file)))
    const link = (at: string): void => {
      mkdirSync(path.join(folder, at), { recursive: true })
      for (const entry of readdirSync(path.join(this.plugin, at))) {
        const place = path.join(at, entry)
        const holdsOwn = [...own].some((one) => one === place || one.startsWith(`${place}/`))
        if (!holdsOwn) symlinkSync(path.join(this.plugin, place), path.join(folder, place))
        else if (!own.has(place)) link(place)
      }
    }
    link('.')
    for (const [file, text] of Object.entries(files)) this.writeAt(path.join(folder, file), text)
    this.env['DW_SKILL_DIR'] = folder
    return folder
  }

  /**
   * Puts a stand-in for the HUD's program where `dw` keeps the HUD of the plugin's sources, with its digest: `dw` takes it
   * and builds nothing. It writes the files a HUD writes as it starts and ends when the quit file is there, or when its
   * folder or the tests are gone.
   *
   * @param body - Shell text it runs first: the windowless modes, for one. The arguments are in "$@".
   */
  placeHud(body = ''): string {
    const { dw } = this.call()
    const { file, digest } = hudProgram(dw)!
    this.writeAt(
      file,
      `#!/bin/bash
echo "$$ $*" >> '${path.join(this.folder, 'huds')}'
${body}
printf '%s' "$$" > "$1/.pid" && mv "$1/.pid" "$1/hud.pid"
${standWhile(
  '[ -d "$1" ] && [ ! -e "$1/quit" ]',
  `printf '%s %s' "$(date +%s)" "$$" > "$1/.alive" && mv "$1/.alive" "$1/hud.alive"
  sleep 0.05`,
)}
rm -f "$1/hud.pid"
`,
    )
    chmodSync(file, 0o755)
    this.writeAt(`${file}.sources`, `${digest}\n`)
    return file
  }

  /** The pid and the arguments of every start of the program that `placeHud` put there. */
  #hudStarts(): [pid: number, args: string][] {
    const log = path.join(this.folder, 'huds')
    const lines = existsSync(log) ? readFileSync(log, 'utf8').trimEnd().split('\n') : []
    return lines.map((line) => [Number(line.split(' ', 1)[0]), line.slice(line.indexOf(' ') + 1)])
  }

  /** The arguments of every start of the program that `placeHud` put there. */
  hudStarts(): string[] {
    return this.#hudStarts().map(([, args]) => args)
  }

  /** The arguments of every call of a stand-in program so far. */
  calls(name: string): string[][] {
    const log = path.join(this.folder, `calls-${name}`)
    if (!existsSync(log)) return []
    const records = readFileSync(log, 'utf8').split('\u001E').slice(0, -1)
    return records.map((record) => record.split('\u001F').slice(0, -1))
  }

  /**
   * Holds a lock file as another `dw` would. The function it gives lets the lock go; the end of the test does too.
   */
  hold(name: string): () => void {
    const file = this.at(name)
    mkdirSync(path.dirname(file), { recursive: true })
    const O_EXLOCK = 0x20
    const held = openSync(file, constants.O_RDWR | constants.O_CREAT | constants.O_NONBLOCK | O_EXLOCK, 0o644)
    let open = true
    const release = (): void => {
      if (open) closeSync(held)
      open = false
    }
    this.#releases.push(release)
    return release
  }

  /** Whether some process holds the lock file now. */
  isHeld(name: string): boolean {
    try {
      this.hold(name)()
      return false
    } catch {
      return true
    }
  }

  /** The text and the time of files of the state folder, for a test that says they were not touched. */
  stamps(...names: string[]): Record<string, string> {
    const stamp = (name: string): string =>
      existsSync(this.at(name))
        ? `${statSync(this.at(name), { bigint: true }).mtimeNs} ${this.read(name)}`
        : 'none'
    return Object.fromEntries(names.map((name) => [name, stamp(name)]))
  }

  /** A HUD that runs beside the test and answers `dw` through its files. It ends with the test. */
  hud(): StandInHud {
    const hud = new StandInHud(this.state)
    this.#huds.push(hud)
    return hud
  }

  /** Starts `dw` and gives it while it runs: for a test that does something meanwhile. */
  start(args: readonly string[], options: StartOptions = {}): Running {
    if (args[0] === 'go' || args[0] === 'build') this.#leavesBehind = true
    const env = { ...this.env, ...options.env } as NodeJS.ProcessEnv
    for (const [name, value] of Object.entries(env)) if (value === undefined) delete env[name]
    const { inputFrom } = options
    const file = typeof inputFrom === 'object' ? openSync(inputFrom.file, constants.O_RDONLY) : undefined
    const child = spawn(path.join(this.plugin, 'scripts/dw'), args, {
      env,
      cwd: options.cwd ?? this.folder,
      detached: options.ownGroup ?? false,
      stdio: [file ?? 'pipe', 'pipe', 'pipe'],
    })
    if (file !== undefined) closeSync(file)
    let stdout = ''
    let stderr = ''
    let output = ''
    child.stdout!.setEncoding('utf8').on('data', (text: string) => {
      stdout += text
      output += text
    })
    child.stderr!.setEncoding('utf8').on('data', (text: string) => {
      stderr += text
      output += text
    })
    child.stdin?.on('error', () => {})
    if (inputFrom !== 'open') child.stdin?.end(options.input ?? '')
    const done = new Promise<Outcome>((resolve, reject) => {
      child.on('error', reject)
      child.on('close', (code, signal) => resolve({ status: statusOf(code, signal), stdout, stderr, output }))
    })
    return { pid: child.pid!, output: () => output, done }
  }

  /** Runs `dw` to its end. */
  dw(...args: string[]): Promise<Outcome> {
    return this.start(args).done
  }

  /**
   * The object of a call on this folder, for a test that calls a function: an order of events, or a failure, that cannot
   * be made from outside. What it prints is in `printed`.
   */
  call(over: Partial<Dw> = {}): { dw: Dw; printed: () => string } {
    let printed = ''
    const note = (text: string): void => void (printed += text)
    return { dw: { ...createDw(this.env), out: note, err: note, ...over }, printed: () => printed }
  }

  /** Every HUD that dw started from `placeHud`'s program writes into the folder until it ends. */
  #endPlacedHuds(): void {
    signalAll(
      this.#hudStarts().map(([pid]) => pid),
      'SIGKILL',
    )
  }

  /**
   * The checks behind dw go, and a build that dw build left in the background, are no child of the test. One that outlives
   * the folder would make it again. `ps` shows the state folder in their environment.
   */
  #endBehind(): void {
    if (!this.#leavesBehind) return
    const args = ['-A', '-E', '-ww', '-o', 'pid=,command=']
    const { stdout } = spawnSync('/bin/ps', args, { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 })
    const pids = stdout
      .split('\n')
      .filter((line) => line.includes(`DW_HOME=${this.state} `))
      .map((line) => Number.parseInt(line, 10))
    signalAll(pids, 'SIGKILL')
  }

  remove(): void {
    this.#endBehind()
    for (const hud of this.#huds) hud.stop()
    for (const release of this.#releases) release()
    // A test may have locked a file as macOS does (chflags uchg): the folder could not go
    spawnSync('/usr/bin/chflags', ['-R', 'nouchg', this.folder], { stdio: 'ignore' })
    this.#endPlacedHuds()
    // What a program of the test writes while its folder goes is removed at the next try
    rmSync(this.folder, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 })
  }
}

/** A scratch folder for the test that calls it. */
export function makeScratch(): Scratch {
  const scratch = new Scratch()
  onTestFinished(() => scratch.remove())
  return scratch
}

/** Waits until LOOK gives something other than undefined or false, 15 s at most (a Mac under load). For what a `dw` beside the test does. */
export async function eventually<Found>(
  look: () => Found | undefined | false,
  limitMs = 15_000,
): Promise<Found> {
  const end = Date.now() + limitMs
  while (true) {
    const found = look()
    if (found !== undefined && found !== false) return found
    if (Date.now() > end) throw new Error(`nothing came within ${limitMs} ms: ${look.toString()}`)
    await new Promise((resolve) => setTimeout(resolve, 10))
  }
}
