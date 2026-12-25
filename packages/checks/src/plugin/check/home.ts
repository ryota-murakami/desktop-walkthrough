import { spawn, type ChildProcess } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import {
  appendFileSync,
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs'
import path from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'

import { readJson, readText } from '../../../../dw/src/os/files.ts'
import { onPath } from '../../gui/check.ts'
import { ROOT } from '../../lib/root.ts'
import { unlessEnded } from '../../lib/signals.ts'
import { call, linesOf, type Outcome } from './cases.ts'
import { link, writeProgram } from './github.ts'

type Entry = Record<string, unknown>

/** What a session of Claude Code loaded and ran, by what it sent and what its start called. */
export interface Session {
  /** This plugin's folders, by Claude Code's own init event. */
  loaded: string
  /** The dw that the skill's text names. */
  skillDw: string
  /** The bodies of its requests to the Messages API, one a line. */
  requests: string
  /** What its start ran of the stand-in programs. */
  calls: string
}

/** A walkthrough from its section to its end. */
export interface Walk {
  /** `<status of dw step> <of dw explain> <of dw end> <owner at the end>`, and what is left of it that should not be. */
  went: string
}

/**
 * The HUD's stand-in: until it is told to quit it says that it lives, and that the newest page rendered, as the HUD does.
 * A walkthrough's swiftc puts it where the program goes, so dw builds, names and starts it as its own.
 */
const HUD = `#!/bin/bash
echo $$ > "$1/hud.pid"
until [ -e "$1/quit" ]; do
  printf '%s %s\\n' "$(date +%s)" $$ > "$1/hud.alive"
  page=$(ls -t "$1"/explain/pages/*.html 2>/dev/null | head -n 1)
  build=$([ -z "$page" ] || grep -oE '"buildId": ?"[^"]+"' "$page" | head -n 1 | cut -d '"' -f 4)
  if [ -n "$build" ]; then
    printf '{"page":%d,"buildId":"%s","diagrams":0,"errors":[]}\\n' "$((10#$(basename "$page" .html)))" "$build" > "$1/explain/rendered.part" &&
      mv "$1/explain/rendered.part" "$1/explain/rendered.json"
  fi
  sleep 0.1
done
rm -f "$1/hud.pid" "$1/quit"
`

/**
 * A user's home of a run: Claude Code's folder, the state folder, the notes and the checkout are all in it. Nothing of the
 * user's own Claude Code is read or changed, and nothing goes to Anthropic: the API is the stand-in's address, the key is
 * none.
 */
export class ScratchHome {
  readonly home: string
  readonly state: string
  readonly config: string
  /** Where Claude Code keeps its copies of the plugin, one folder a version. */
  readonly cache: string
  readonly checkout: string
  /** The programs of Claude Code and of scripts/plugin-update: the real ones, but for those that must not reach this Mac. */
  readonly bin: string
  /** The programs of a walkthrough. */
  readonly walkBin: string
  readonly calls: string
  readonly #scratch: string
  readonly #requests: string
  readonly #running = new Set<ChildProcess>()
  #port = '9'

  constructor(scratch: string) {
    this.#scratch = scratch
    this.home = path.join(scratch, 'home')
    this.state = path.join(this.home, '.local/state/desktop-walkthrough')
    this.config = path.join(this.home, '.config/desktop-walkthrough')
    this.cache = path.join(this.home, '.claude/plugins/cache/desktop-walkthrough/desktop-walkthrough')
    this.checkout = path.join(this.home, 'repository/desktop-walkthrough')
    this.bin = path.join(scratch, 'bin')
    this.walkBin = path.join(scratch, 'walk-bin')
    this.calls = path.join(scratch, 'calls.log')
    this.#requests = path.join(scratch, 'requests.jsonl')
    const folders = [path.dirname(this.checkout), this.project, this.config, this.bin, this.walkBin]
    for (const folder of folders) mkdirSync(folder, { recursive: true })
    // A fact about the Mac, as a session writes it
    writeFileSync(path.join(this.config, 'notes.md'), 'In PhpStorm, plugin-check-fact opens the terminal.\n')
    writeFileSync(this.calls, '')
    this.#makePrograms()
  }

  get project(): string {
    return path.join(this.home, 'project')
  }

  /**
   * Programs that must not reach this Mac: each writes its call into calls.log. swiftc and curl fail, so a build and a
   * download show there and make nothing. A walkthrough has a gh and a claude that fail too, and a node that runs dw's own
   * bundle alone: with another one, the look at the IDEs that begins with it would call a PhpStorm that runs on this Mac.
   */
  #makePrograms(): void {
    const note = (program: string): string => `#!/bin/bash\necho "${program} $*" >> "${this.calls}"\n`
    for (const program of ['swiftc', 'curl', 'gh', 'claude', 'agent-desktop', 'osascript', 'screencapture']) {
      const status = ['agent-desktop', 'osascript', 'screencapture'].includes(program) ? 0 : 1
      const file = path.join(this.walkBin, program)
      writeProgram(file, `${note(program)}exit ${status}\n`)
      if (program !== 'gh' && program !== 'claude') link(file, path.join(this.bin, program))
    }
    writeProgram(
      path.join(this.walkBin, 'node'),
      `${note('node')}case "$1" in */packages/dw/dist/dw.mjs) exec "${process.execPath}" "$@" ;; esac\nexit 1\n`,
    )
    // node can be a launcher that reads the user's home: the program behind it is linked
    link(process.execPath, path.join(this.bin, 'node'))
    const jq = onPath('jq')
    if (jq !== undefined) link(jq, path.join(this.walkBin, 'jq'))
  }

  /** From here on a walkthrough's swiftc builds the HUD's stand-in. */
  buildStandInHud(): void {
    const hud = path.join(this.#scratch, 'hud')
    writeFileSync(hud, HUD)
    writeProgram(
      path.join(this.walkBin, 'swiftc'),
      `#!/bin/bash
echo "swiftc $*" >> "${this.calls}"
while [ "$1" != -o ]; do shift; done
cp "${hud}" "$2" && chmod +x "$2"
`,
    )
  }

  /** Runs a program in that home, with nothing of this session's environment. */
  run(
    program: string,
    args: readonly string[],
    options: { env?: Record<string, string>; cwd?: string; seconds?: number } = {},
  ): Promise<Outcome> {
    return call(program, args, {
      cwd: options.cwd ?? ROOT,
      env: { ...this.#environment(), ...options.env },
      seconds: options.seconds ?? 400,
    })
  }

  /**
   * The value of PATH with other folders before that home's own. Without Vite+'s: its programs are launchers that set up a
   * version manager in whatever home they find, and Node's own program is linked in that home's.
   */
  path(...folders: string[]): string {
    const users = (process.env['PATH'] ?? '').split(':').filter((folder) => !folder.includes('/.vite-plus/'))
    return [...folders, this.bin, ...users].join(':')
  }

  #environment(): Record<string, string> {
    return {
      ...this.#bare(this.path()),
      TERM: 'dumb',
      GIT_CONFIG_GLOBAL: process.env['GIT_CONFIG_GLOBAL'] ?? '',
      GIT_CONFIG_NOSYSTEM: '1',
      DISABLE_TELEMETRY: '1',
      DISABLE_ERROR_REPORTING: '1',
      DISABLE_AUTOUPDATER: '1',
      CLAUDE_CODE_DISABLE_OFFICIAL_MARKETPLACE_AUTOINSTALL: '1',
      ANTHROPIC_API_KEY: 'none',
      ANTHROPIC_BASE_URL: `http://127.0.0.1:${this.#port}`,
      DW_TOOLS: path.join(ROOT, 'scripts/test-tools'),
    }
  }

  #bare(programs: string): Record<string, string> {
    return {
      PATH: programs,
      HOME: this.home,
      USER: process.env['USER'] ?? '',
      TMPDIR: process.env['TMPDIR'] ?? '/tmp',
      LANG: 'en_US.UTF-8',
    }
  }

  pluginUpdate(env: Record<string, string> = {}): Promise<Outcome> {
    return this.run('scripts/plugin-update', [], { env })
  }

  /** Starts scripts/plugin-update with its output in a file, for a case that does something meanwhile. */
  startPluginUpdate(output: string): Promise<number> {
    const start = (resolve: (code: number) => void): void => {
      const command = ['-c', 'exec scripts/plugin-update > "$1" 2>&1', '_', output]
      const child = spawn('/bin/bash', command, { cwd: ROOT, env: this.#environment(), stdio: 'ignore' })
      this.#running.add(child)
      child.on('exit', (code) => {
        this.#running.delete(child)
        resolve(code ?? 1)
      })
    }
    return unlessEnded(() => new Promise(start))
  }

  /** What Claude Code lists of this plugin. */
  async rows(): Promise<Entry[]> {
    const { stdout } = await this.run('claude', ['plugin', 'list', '--json'])
    try {
      const all = JSON.parse(stdout) as Entry[]
      return all.filter((entry) => String(entry['id']).startsWith('desktop-walkthrough@'))
    } catch {
      return []
    }
  }

  /** Starts the stand-in for the Messages API. False when it did not come up within 10 s. */
  async startApi(): Promise<boolean> {
    const port = path.join(this.#scratch, 'port')
    const server = path.join(ROOT, 'fixtures/plugin/messages-api.mjs')
    this.#start(process.execPath, [server, this.#requests, port])
    if (!(await waitUntil(10, () => (readText(port) ?? '') !== ''))) return false
    this.#port = readFileSync(port, 'utf8').trim()
    return true
  }

  #start(program: string, args: string[]): ChildProcess {
    const child = spawn(program, args, { stdio: 'ignore' })
    this.#running.add(child)
    child.on('exit', () => this.#running.delete(child))
    return child
  }

  /** Every process this run started ends with it, the HUD's stand-in too. */
  end(): void {
    for (const child of this.#running) child.kill()
    const hud = Number(readText(path.join(this.state, 'hud.pid')))
    try {
      if (hud > 0) process.kill(hud)
    } catch {
      // Gone already
    }
  }

  /**
   * One headless session of Claude Code in a folder: it invokes the skill, waits and ends.
   *
   * @param id - Its id, for a session that owns a walkthrough.
   */
  async session(name: string, cwd: string, args: readonly string[] = [], id?: string): Promise<Session> {
    const folder = path.join(this.#scratch, 'sessions', name)
    mkdirSync(folder, { recursive: true })
    writeFileSync(this.#requests, '')
    this.forgetCalls()
    const asked = ['-p', '/desktop-walkthrough:desktop-walkthrough clear', '--model', 'haiku']
    const rest = ['--allowedTools', 'Bash(sleep:*)', '--session-id', id ?? randomUUID()]
    const output = ['--output-format', 'stream-json', '--verbose']
    const { stdout, stderr } = await this.run('claude', [...args, ...asked, ...rest, ...output], {
      cwd,
      env: { CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: '1' },
      seconds: 60,
    })
    writeFileSync(path.join(folder, 'stream.jsonl'), stdout)
    writeFileSync(path.join(folder, 'stderr.txt'), stderr)
    // The SessionStart hook leaves its build behind the session: 3 s for its first call
    await waitUntil(3, () => this.callsSoFar() !== '')
    const requests = readText(this.#requests) ?? ''
    // The last request holds the whole conversation. The skill's own text comes first in it, the Rules message after it
    const [first = ''] = requests.split('\n', 1)
    return {
      loaded: loadedPlugins(stdout).join(','),
      skillDw: manualDw(requestTexts(first).join('\n')),
      requests,
      calls: this.callsSoFar(),
    }
  }

  callsSoFar(): string {
    return readText(this.calls) ?? ''
  }

  forgetCalls(): void {
    writeFileSync(this.calls, '')
  }

  /** How many times a walkthrough or a session called swiftc. */
  builds(): number {
    return linesOf(this.callsSoFar()).filter((line) => line.startsWith('swiftc ')).length
  }

  /**
   * Runs the dw of the version in a folder as a session of Claude Code: with the system's own programs and the stand-ins.
   */
  async walk(folder: string, session: string, ...args: string[]): Promise<Outcome> {
    const env = {
      ...this.#bare(`${this.walkBin}:/usr/bin:/bin:/usr/sbin:/sbin`),
      DW_TOOLS: path.join(folder, 'scripts/test-tools'),
      CLAUDE_CODE_SESSION_ID: session,
      CLAUDE_PID: String(process.pid),
    }
    const outcome = await call(path.join(folder, 'scripts/dw'), args, { env, seconds: 120 })
    appendFileSync(path.join(this.#scratch, `walk-${args[0]}.out`), outcome.out)
    return outcome
  }

  /** What the last walkthroughs printed, for a case that failed. */
  walkOutput(): string {
    return readdirSync(this.#scratch)
      .filter((name) => /^walk-.*\.out$/.test(name))
      .flatMap((name) => linesOf(readText(path.join(this.#scratch, name)) ?? '').slice(-4))
      .join(' ')
  }

  /**
   * Begins a walkthrough with the dw in a folder, and gives the status of dw go. The checks behind the start take the
   * walkthrough's lock once more, for their report, and a dw step in that moment is told to run again: they are waited for.
   */
  async begin(folder: string, session: string, record: string): Promise<number> {
    const { code } = await this.walk(folder, session, 'go', record)
    await waitUntil(20, () => existsSync(path.join(this.state, 'go-report')))
    return code
  }

  /** A section, a page and the end of a walkthrough. */
  async goOn(folder: string, session: string, record: string): Promise<Walk> {
    const page = path.join(this.#scratch, 'page.md')
    const text = `This page is of ${session}.`
    writeFileSync(page, `# ${record}\n\n${text}\n`)
    const step = await this.walk(folder, session, 'step', record)
    const explain = await this.walk(folder, session, 'explain', page)
    const owner = this.owner()
    const end = await this.walk(folder, session, 'end')
    const went = [`${step.code} ${explain.code} ${end.code} ${owner}`]
    const pages = path.join(this.config, 'walkthroughs', record, 'pages')
    const kept =
      existsSync(pages) &&
      readdirSync(pages).some((name) => readText(path.join(pages, name))?.includes(text) === true)
    if (!kept) went.push('the Record holds no page')
    if (this.owner() !== '' || existsSync(path.join(this.state, 'hud.pid'))) {
      went.push('the HUD or the owner is still there')
    }
    return { went: went.join(', ') }
  }

  owner(): string {
    return (readText(path.join(this.state, 'bridge/owner')) ?? '').trim()
  }

  /** The digest of the program of the HUD that runs, as dw names it. */
  runningHud(): string {
    return (readText(path.join(this.state, 'hud.sources')) ?? '').split(/\s/)[1] ?? ''
  }

  /** The HUD of a walkthrough of which only the files are there: its heartbeat, kept young until the function it gives. */
  beat(): () => void {
    const file = path.join(this.state, 'hud.alive')
    const write = (): void => writeFileSync(file, `${Math.floor(Date.now() / 1000)} 1\n`)
    write()
    const timer = setInterval(write, 1000)
    return () => {
      clearInterval(timer)
      rmSync(file, { force: true })
    }
  }

  /** Whether auto-update is on, as the Marketplaces tab of /plugin writes it. */
  autoUpdate(): unknown {
    return marketplaceIn(readJson(this.#settings))?.['autoUpdate']
  }

  turnAutoUpdateOn(): void {
    const settings = JSON.parse(readFileSync(this.#settings, 'utf8')) as Entry
    const marketplace = marketplaceIn(settings)
    if (marketplace) marketplace['autoUpdate'] = true
    writeFileSync(this.#settings, JSON.stringify(settings, undefined, 2))
  }

  get #settings(): string {
    return path.join(this.home, '.claude/settings.json')
  }
}

function marketplaceIn(settings: unknown): Entry | undefined {
  const known = (settings as { extraKnownMarketplaces?: Record<string, Entry> } | undefined)
    ?.extraKnownMarketplaces
  return known?.['desktop-walkthrough']
}

/** Waits until the look holds, `seconds` at most. False when it never did. */
export async function waitUntil(seconds: number, look: () => boolean): Promise<boolean> {
  const end = Date.now() + seconds * 1000
  while (!look()) {
    if (Date.now() >= end) return false
    await unlessEnded(() => sleep(100))
  }
  return true
}

/** The folders of this plugin that a session loaded, by the init event of its stream. */
function loadedPlugins(stream: string): string[] {
  return linesOf(stream)
    .map(parsed)
    .filter((event) => event['type'] === 'system' && event['subtype'] === 'init')
    .flatMap((event) => (Array.isArray(event['plugins']) ? (event['plugins'] as Entry[]) : []))
    .filter((plugin) => plugin['name'] === 'desktop-walkthrough')
    .map((plugin) => String(plugin['path']))
}

function parsed(line: string): Entry {
  try {
    return JSON.parse(line) as Entry
  } catch {
    return {}
  }
}

/** The texts of a request to the Messages API, one after the other. */
export function requestTexts(request: string): string[] {
  const { messages } = parsed(request)
  if (!Array.isArray(messages)) return []
  return (messages as Entry[]).flatMap(({ content }) => {
    if (!Array.isArray(content)) return [String(content)]
    return (content as Entry[]).filter(({ type }) => type === 'text').map(({ text }) => String(text))
  })
}

/** The dw that a manual names. */
export function manualDw(manual: string): string {
  const named = [...manual.matchAll(/^`DW` is `([^`]*)`/gm)].map((match) => match[1])
  return [...new Set(named)].toSorted().join(',')
}

/** Whether two files hold the same bytes. */
export function sameFile(one: string, other: string): boolean {
  if (!existsSync(one) || !existsSync(other) || statSync(one).size !== statSync(other).size) return false
  return readFileSync(one).equals(readFileSync(other))
}
