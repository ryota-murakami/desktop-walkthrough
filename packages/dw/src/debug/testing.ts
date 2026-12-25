import { spawn, type ChildProcess } from 'node:child_process'
import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs'
import path from 'node:path'

import { onTestFinished } from 'vitest'

import { startStandInIde, type StandIn } from '../../../../fixtures/debug/stand-in-ide.mjs'
import type { StandInHud } from '../testing/hud.ts'
import { htmlData, report } from '../testing/panel.ts'
import {
  makeScratch,
  type Outcome,
  type Running,
  type Scratch,
  type StartOptions,
} from '../testing/scratch.ts'

const REPOSITORY = path.resolve(import.meta.dirname, '../../../..')

/** The page that the tests debug, and the name of its run configuration. */
export const PAGE = 'http://localhost:3457/'
export const PAGE_CONFIG = 'dw debug: http://localhost:3457'
/** The last folder of the profile on which PhpStorm opens the Chrome of that page. */
export const PROFILE = 'JavascriptDebugType_dw_debug__http___localhost_3457'
/** Where dw keeps that run configuration in a project. */
export const CONFIG_FILE = '.idea/runConfigurations/dw_debug_page.xml'
/** An address at which nothing listens. */
export const NO_IDE = 'http://127.0.0.1:9/stream'
/** A text in the shape of a GitHub personal access token, put together here so that no file holds one. */
export const TOKEN = ['ghp_', 'a1B2c3D4e5F6', 'a1B2c3D4e5F6', 'a1B2c3D4e5F6'].join('')

/** Ten lines. Line 3 names `count` and `apiKey`. */
const SOURCE = `export function submit(cart: Cart) {
  const count = cart.items.length
  send(count, apiKey)
  return count
}

function send(count: number, key: string) {
  post({ count, key })
}
// end
`

/** The scene that drives the stand-in IDE (fixtures/debug/stand-in-ide.mjs lists its keys). */
export interface Scene {
  sessions?: Record<string, SceneSession>
  breakpoints?: { id: string; file: string; line: number; owner: string }[]
  frames?: unknown[]
  runConfigurations?: string[]
  [name: string]: unknown
}

interface SceneSession {
  state: string
  position?: { filePath: string; line: number } | null
  config?: string
}

/** What the stand-in IDE received. */
export interface IdeRequest {
  method: string
  tool?: string
  arguments?: Record<string, unknown>
  sessionHeader: string | null
  headers: Record<string, string>
}

/** A Debug session's record in debug/sessions.json. */
export interface SessionJson {
  sessionId: string | null
  breakpoints: { id: string; file: string; line: number }[]
  pause: { n: number; line: number; since: number } | null
  [name: string]: unknown
}

/** A Chrome that a stand-in for ps and lsof lists. */
interface ListedChrome {
  pid: number
  port: number
  profile: string
  url?: string
}

/** A stand-in IDE that runs in the test, and how the test changes what it does. */
export class DebugIde {
  readonly #folder: string
  readonly #server: StandIn
  /** Called as a client opens its MCP session, before the IDE answers. */
  onInitialize: (() => void) | undefined
  /** Called as the IDE takes a call of a tool. A promise holds the IDE's answer until it is settled. */
  onTool: ((tool: string) => void | Promise<void>) | undefined

  private constructor(folder: string, server: StandIn) {
    this.#folder = folder
    this.#server = server
  }

  /** Starts one. It ends with the test. */
  static async start(folder: string, scene: Scene = {}): Promise<DebugIde> {
    mkdirSync(folder, { recursive: true })
    const files = { sceneFile: path.join(folder, 'scene.json'), requestsFile: path.join(folder, 'requests') }
    writeFileSync(files.sceneFile, JSON.stringify(scene))
    writeFileSync(files.requestsFile, '')
    let ide: DebugIde | undefined
    const server = await startStandInIde({
      ...files,
      toolsFile: path.join(REPOSITORY, 'fixtures/debug/tools-list.json'),
      onInitialize: () => ide?.onInitialize?.(),
      onTool: (tool) => ide?.onTool?.(tool),
    })
    onTestFinished(() => server.close())
    ide = new DebugIde(folder, server)
    return ide
  }

  get url(): string {
    return this.#server.url
  }

  get scene(): Scene {
    return JSON.parse(readFileSync(path.join(this.#folder, 'scene.json'), 'utf8')) as Scene
  }

  /** Changes the scene, as an IDE's state changes under a session. */
  change(over: Scene | ((scene: Scene) => Scene)): void {
    const scene = typeof over === 'function' ? over(this.scene) : { ...this.scene, ...over }
    writeFileSync(path.join(this.#folder, 'scene.json'), JSON.stringify(scene))
  }

  /** Changes one of its debugger sessions. */
  changeSession(id: string, over: Partial<SceneSession>): void {
    const { sessions = {} } = this.scene
    this.change({ sessions: { ...sessions, [id]: { state: 'running', ...sessions[id], ...over } } })
  }

  requests(): IdeRequest[] {
    return linesOf<IdeRequest>(path.join(this.#folder, 'requests'))
  }

  /** The arguments of every call of a tool. */
  calls(tool: string): Record<string, unknown>[] {
    return this.requests().flatMap((one) => (one.tool === tool ? [one.arguments ?? {}] : []))
  }

  /** Holds the answer to every call of a tool from now on. The function that it gives lets them go. */
  hold(tool: string): () => void {
    let letGo = (): void => {}
    const held = new Promise<void>((resolve) => (letGo = resolve))
    this.onTool = (called) => (called === tool ? held : undefined)
    return letGo
  }

  /** The names of the tools that were called, in order. */
  tools(): string[] {
    return this.requests().flatMap(({ tool }) => tool ?? [])
  }

  /** What it received so far is no longer counted. */
  forget(): void {
    writeFileSync(path.join(this.#folder, 'requests'), '')
  }

  /** The breakpoints that dw set and that are still there. */
  ownBreakpoints(): string[] {
    const own = (this.scene.breakpoints ?? []).filter(({ owner }) => owner === 'agent')
    return own.map(({ file, line }) => `${path.basename(file)}:${line}`)
  }
}

/** One object for each line of a file. */
export function linesOf<Line>(file: string): Line[] {
  const lines = readFileSync(file, 'utf8').split('\n')
  return lines.filter((line) => line !== '').map((line) => JSON.parse(line) as Line)
}

/**
 * A walkthrough of this session with dw debug: a project `web` with the file a.ts, a stand-in IDE, a HUD that shows what
 * it is given, and stand-ins for the programs that reach the screen and the processes.
 *
 * The windows are those of a Chrome (w-7, and w-6 which is not on screen) and of PhpStorm (w-9), on a display of 1728 x
 * 1117 points whose Dock hides itself. No window moves: agent-desktop only notes what it is told.
 */
export class DebugWalkthrough {
  readonly scratch: Scratch
  readonly hud: StandInHud
  readonly ide: DebugIde
  /** The project's folder */
  readonly project: string
  /** The file that says what the paused line does */
  readonly meaning: string
  /** The Record's folder */
  readonly record: string
  /** The process that stands in for the Chrome whose windows agent-desktop lists: it does nothing */
  readonly chrome: number
  /** The Note is on screen, whole or cut; undefined for a HUD that shows none */
  noteIsWhole: boolean | undefined = true
  /** Called as the HUD draws a build of a page, before it tells dw so. */
  whenDrawn: ((page: number) => void | Promise<void>) | undefined
  readonly #drawn = new Set<unknown>()
  readonly #chromes: ListedChrome[] = []

  private constructor(scratch: Scratch, ide: DebugIde) {
    this.scratch = scratch
    this.ide = ide
    this.project = path.join(scratch.folder, 'web')
    scratch.writeAt(path.join(this.project, 'a.ts'), SOURCE)
    this.meaning = scratch.writeAt(path.join(scratch.folder, 'm.md'), 'カートの中身をサーバーに送る行。\n')
    this.chrome = runningProcess('/bin/sleep', ['600']).pid!
    scratch.own()
    this.record = scratch.record('debug-check')
    // As a walkthrough that has shown a page or a Note leaves it: the bash dw makes no step of a Pause without the folder
    mkdirSync(scratch.at('explain'))
    scratch.env['DW_DEBUG_MCP_URL'] = ide.url
    scratch.env['DW_DEBUG_JETBRAINS_CACHES'] = this.caches()
    this.#standIns()
    this.hud = scratch.hud().also(() => {
      this.#showNote()
      void this.#drawPage()
    })
  }

  static async start(scene: Scene = { runConfigurations: ['X'] }): Promise<DebugWalkthrough> {
    const scratch = makeScratch()
    const ide = await DebugIde.start(path.join(scratch.folder, 'ide'), scene)
    return new DebugWalkthrough(scratch, ide)
  }

  /** The same with the session `s` of the run configuration X attached: `sess-1` in the IDE, which has heard nothing since. */
  static async attached(...more: string[]): Promise<DebugWalkthrough> {
    const debugging = await DebugWalkthrough.start()
    await debugging.succeeds('attach', 's', ...debugging.config('X'), ...more)
    debugging.ide.forget()
    return debugging
  }

  /** The same with that session paused at a.ts:3, which dw has seen. */
  static async paused(...more: string[]): Promise<DebugWalkthrough> {
    const debugging = await DebugWalkthrough.attached(...more)
    debugging.pauses()
    await debugging.succeeds('wait')
    return debugging
  }

  /** The arguments of dw debug attach for a run configuration of the project. */
  config(name: string, project = this.project): string[] {
    return ['--ide', 'phpstorm', '--project', project, '--config', name]
  }

  /** The arguments of dw debug attach for a page. */
  page(url = PAGE, project = this.project): string[] {
    return [...this.config('@chrome', project), '--url', url]
  }

  /** Starts dw debug. The user has said yes to a demonstration, as the commands that move windows need one. */
  start(args: string[], options: StartOptions = {}): Running {
    this.hud.approve()
    return this.scratch.start(['debug', ...args], options)
  }

  /** Runs dw debug to its end. */
  debug(...args: string[]): Promise<Outcome> {
    return this.start(args).done
  }

  /** Runs a dw debug that has to end with 0, for the arrangement of a test. */
  async succeeds(...args: string[]): Promise<Outcome> {
    const outcome = await this.debug(...args)
    if (outcome.status !== 0)
      throw new Error(`dw debug ${args.join(' ')} ended with ${outcome.status}: ${outcome.output}`)
    return outcome
  }

  /** Attaches a session to a page whose Chrome its IDE opens on a profile of its own. */
  async attachPage(name = 'fe', ...more: string[]): Promise<Outcome> {
    this.openChrome({ pid: this.chrome, port: 41234, profile: this.profile() })
    return this.succeeds('attach', name, ...this.page(), ...more)
  }

  /** A debugger session of the IDE pauses at a line, in a frame that holds `count` and `apiKey`. */
  pauses(session = 'sess-1', { file = `${this.project}/a.ts`, line = 3 } = {}): void {
    const filePath = `file://${file}`
    const presentation = `submit(), ${path.basename(file)}:${line}`
    this.ide.changeSession(session, { state: 'paused', position: { filePath, line } })
    this.ide.change({
      frames: [{ presentation, index: 0, file: filePath, line, isCurrent: true }],
      frameValues: `├─ count = 3 {number}\n└─ apiKey = "${TOKEN}"`,
    })
  }

  /** The user pressed Resume in the IDE. */
  runsOn(session = 'sess-1'): void {
    this.ide.changeSession(session, { state: 'running', position: null })
  }

  /** The folder in which packages/debug looks for the caches of the JetBrains IDEs. */
  caches(...names: string[]): string {
    return path.join(this.scratch.folder, 'caches', ...names)
  }

  /** The profile of a page's Chrome among the caches of an IDE that packages/debug does not look through: they were moved. */
  profile(name = PROFILE, caches = 'moved'): string {
    return path.join(this.scratch.folder, 'ide caches', caches, 'JavaScriptDebugger/chrome-profiles/1', name)
  }

  /** The profile of that page's Chrome in the caches of PhpStorm 2026.3. */
  phpStormProfile(name = PROFILE): string {
    return this.caches('PhpStorm2026.3/JavaScriptDebugger/chrome-profiles/17301dde', name)
  }

  /** Has ps and lsof list a Chrome that listens on its debugging port, and writes that port into its profile. */
  openChrome(chrome: ListedChrome): void {
    const { port, profile } = chrome
    this.scratch.writeAt(path.join(profile, 'DevToolsActivePort'), `${port}\n/devtools/browser/abc\n`)
    this.#chromes.push(chrome)
    this.#listChromes()
  }

  /** ps and lsof list no Chrome any more. */
  closeChromes(): void {
    this.#chromes.length = 0
    this.#listChromes()
  }

  /**
   * Starts a process that stands in for a Chrome on a profile of PhpStorm's: its command line names the profile, and the
   * profile's lock names it. It does what Chrome does not when `ignoresTerm`: it stays.
   */
  chromeOn(profile: string, options: { ignoresTerm?: boolean } = {}): ChildProcess {
    const script = `${options.ignoresTerm ? '$SIG{TERM} = "IGNORE"; ' : ''}$| = 1; print "ready"; sleep 600`
    const chrome = runningProcess('/usr/bin/perl', ['-e', script, '--', `--user-data-dir=${profile}`])
    this.lockProfile(profile, chrome.pid!)
    return chrome
  }

  /** Leaves the lock of a Chrome in its profile, as a Chrome that was killed does. */
  lockProfile(profile: string, pid: number): void {
    mkdirSync(profile, { recursive: true })
    symlinkSync(`my-mac.local-${pid}`, path.join(profile, 'SingletonLock'))
  }

  /** The records of the Debug sessions; none without a file. */
  sessions(): Record<string, SessionJson> {
    return JSON.parse(this.scratch.read('debug/sessions.json') ?? '{}') as Record<string, SessionJson>
  }

  /** Changes the record of a session by hand. */
  editSession(name: string, over: Record<string, unknown>): void {
    const sessions = this.sessions()
    const session = { ...sessions[name], ...over }
    this.scratch.write('debug/sessions.json', JSON.stringify({ ...sessions, [name]: session }))
  }

  /** A second session `t` that is paused where `s` is, with a debugger session of its own. */
  async secondPaused(): Promise<void> {
    this.editSession('t', { ...this.sessions()['s'], sessionId: 'sess-2' })
    this.pauses('sess-2')
    this.pauses()
    await this.succeeds('wait', 's')
    await this.succeeds('wait', 't')
  }

  /** A JSON file of dw debug's state. */
  state(name: 'browser' | 'layout' | 'counter'): Record<string, unknown> | undefined {
    const text = this.scratch.read(`debug/${name}.json`)
    return text === undefined ? undefined : (JSON.parse(text) as Record<string, unknown>)
  }

  /** The run configuration that the IDE wrote for a page; undefined when it is not there. */
  configFile(): string | undefined {
    const file = path.join(this.project, CONFIG_FILE)
    return existsSync(file) ? readFileSync(file, 'utf8') : undefined
  }

  /** The names of the files in a folder of the Record. */
  kept(folder: 'pages' | 'images' | 'notes'): string[] {
    const at = path.join(this.record, folder)
    return existsSync(at) ? readdirSync(at).toSorted() : []
  }

  /** The Markdown of the newest page in the Record. */
  newestPage(): string {
    const newest =
      this.kept('pages')
        .filter((name) => name.endsWith('.md'))
        .at(-1) ?? ''
    return readFileSync(path.join(this.record, 'pages', newest), 'utf8')
  }

  /** The Note is on the screen. */
  noteIsThere(): boolean {
    return existsSync(this.scratch.at('explain/note.json'))
  }

  /** What agent-desktop was told to do with windows, a text for each call. */
  moves(): string[] {
    const calls = this.scratch.calls('agent-desktop').map((call) => call.join(' '))
    return calls.filter((call) => /^(?:move|resize)-window/.test(call))
  }

  /** Has agent-desktop list other windows. */
  listWindows(windows: object[]): void {
    this.scratch.write('windows', JSON.stringify({ ok: true, data: windows }))
  }

  #listChromes(): void {
    const program = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'
    const processes = this.#chromes.map(
      ({ pid, profile, url = PAGE }) =>
        ` ${pid} ${program} --user-data-dir=${profile} --remote-debugging-port=0 ${url}\n`,
    )
    this.scratch.write('processes', processes.join(''))
    this.scratch.write('listeners', this.#chromes.map(({ pid, port }) => `${port} ${pid}\n`).join(''))
  }

  #standIns(): void {
    const { scratch } = this
    this.#listChromes()
    const chrome = { app_name: 'Google Chrome', pid: this.chrome }
    this.listWindows([
      // Listed first, as agent-desktop lists one for a real Chrome
      { ...chrome, id: 'w-6', visible: false, bounds: { x: 0, y: 617, width: 500, height: 500 } },
      { ...chrome, id: 'w-7', visible: true, bounds: { x: 0, y: 33, width: 725, height: 694 } },
      {
        id: 'w-9',
        app_name: 'PhpStorm',
        pid: 555,
        visible: true,
        bounds: { x: 725, y: 33, width: 1003, height: 1084 },
      },
    ])
    scratch.program(
      'agent-desktop',
      `case "$1" in
  list-windows) cat "$DW_HOME/windows" ;;
  list-displays) echo '{"data":[{"is_primary":true,"bounds":{"width":1728,"height":1117}}]}' ;;
esac`,
    )
    scratch.program('defaults', '[ "$3" != autohide ] || echo 1')
    scratch.program('screencapture', 'printf png > "${!#}"')
    scratch.program('lsof', `port=\${2#-iTCP:}; sed -n "s/^$port //p" "$DW_HOME/listeners"`)
    scratch.program(
      'ps',
      `case "$1" in
  -axww) cat "$DW_HOME/processes" ;;
  -ww) sed -n "s/^ *$5 //p" "$DW_HOME/processes" ;;
  *) exec /bin/ps "$@" ;;
esac`,
    )
    scratch.program('osascript', 'exit 1')
    // No HUD of the plugin is built, and so none shown, should dw ever miss the one of the test
    scratch.program('swiftc', 'exit 1')
  }

  /** The page that the Explainer shows, 0 for none. */
  currentPage(): number {
    try {
      return (JSON.parse(this.scratch.read('explain/index.json') ?? '') as { current: number }).current
    } catch {
      // None yet, or the bash dw writes its first one at this moment
      return 0
    }
  }

  /** The HUD draws the page on screen and reports each of its builds once. */
  async #drawPage(): Promise<void> {
    const page = this.currentPage()
    const html = `explain/pages/${String(page).padStart(3, '0')}.html`
    if (page === 0 || !existsSync(this.scratch.at(html))) return
    const { buildId } = htmlData(this.scratch, page)
    if (buildId === undefined || this.#drawn.has(buildId)) return
    this.#drawn.add(buildId)
    await this.whenDrawn?.(page)
    report(this.scratch, page, buildId)
  }

  /** The HUD reports the frame of the Note, and whether all of it is shown. */
  #showNote(): void {
    const note = this.scratch.read('explain/note.json')
    if (this.noteIsWhole === undefined || note === undefined) return
    const { id } = JSON.parse(note) as { id: string }
    if (this.scratch.read('explain/note-shown.json')?.includes(id)) return
    const shown = { id, frame: [10, 20, 460, 236], whole: this.noteIsWhole }
    const part = this.scratch.write('explain/.note-shown', JSON.stringify(shown))
    renameSync(part, this.scratch.at('explain/note-shown.json'))
  }
}

/** A process that runs until the test ends. */
export function runningProcess(program: string, args: string[]): ChildProcess {
  const child = spawn(program, args, { stdio: 'ignore' })
  onTestFinished(() => void child.kill('SIGKILL'))
  return child
}

/** Whether a process that the test started still runs. */
export const runs = (child: ChildProcess): boolean => child.exitCode === null && child.signalCode === null
