import { execFileSync, spawn } from 'node:child_process'
import { chmodSync, cpSync, existsSync, mkdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'

/** The folder of this prototype. */
export const HERE = realpathSync(join(import.meta.dirname, '..'))
const REPO = realpathSync(join(HERE, '../..'))
export const NODE_SHIM = `${homedir()}/.vite-plus/bin/node`
export const NODE_REAL = process.execPath
export const BUN = `${homedir()}/.bun/bin/bun`
export const SESSION = 'prototype-session'
const MODULES = 200

/** Every path a run needs: the stand-in of the installed copy, the state folder, and the Record. */
export interface Place {
  root: string
  plugin: string
  code: string
  state: string
  config: string
  record: string
}

export function placeIn(root: string): Place {
  const plugin = `${root}/plugin`
  const config = `${root}/config`
  return { root, plugin, code: `${plugin}/packages/dw`, state: `${root}/state`, config, record: `${config}/walkthroughs/prototype` }
}

/**
 * The environment of a Bash call of the session that owns the walkthrough.
 *
 * @param findsFolder - True leaves DW_SKILL_DIR out: scripts/dw and the launchers find the folder, which takes time.
 */
export function environment(place: Place, findsFolder = false, more: Record<string, string> = {}): Record<string, string> {
  return {
    HOME: homedir(),
    PATH: '/opt/homebrew/bin:/usr/bin:/bin:/usr/sbin:/sbin',
    LANG: 'en_US.UTF-8',
    TMPDIR: process.env['TMPDIR'] ?? '/tmp',
    VP_NODE_VERSION: '24.24.0',
    DW_HOME: place.state,
    DW_CONFIG: place.config,
    ...(findsFolder ? {} : { DW_SKILL_DIR: place.plugin }),
    CLAUDE_CODE_SESSION_ID: SESSION,
    CLAUDE_PID: String(process.pid),
    ...more,
  }
}

/**
 * A module of the size scripts/dw has per 200th part: 57 lines, 3.3 KB, of which 40 % are comments.
 * It stands for the commands that are not ported. Each one imports the module before it, as the research did.
 */
function ballast(index: number): string {
  const id = String(index).padStart(3, '0')
  const before = index === 0 ? '' : `import { join${String(index - 1).padStart(3, '0')} } from './m${String(index - 1).padStart(3, '0')}.ts'\n`
  const comment = `/**\n${` * What this function is for, when it runs and what calls it, in the length the comments of scripts/dw have.\n`.repeat(3)} */\n`
  return `${before}
${comment}export interface Row${id} {
  name: string
  count: number
  kind: 'page' | 'note' | 'step'
}

${comment}export function read${id}(text: string): Row${id}[] {
  const rows: Row${id}[] = []
  for (const line of text.split('\\n')) {
    const [name, count, kind] = line.split('\\t')
    if (!name || !count || Number.isNaN(Number(count))) continue
    if (kind !== 'page' && kind !== 'note' && kind !== 'step') continue
    rows.push({ name: name.trim(), count: Number(count), kind })
  }
  return rows
}

${comment}export function refuse${id}(row: Row${id}): string | undefined {
  if (row.count < 0) return \`dw command${id}: "\${row.name}" has a count below zero: \${row.count}. Fix: give a whole number from 0\`
  if (row.name.includes('/')) return \`dw command${id}: "\${row.name}" is a path. Fix: give the name alone, as dw records lists it\`
  if (row.kind === 'step' && row.count > 40) return \`dw command${id}: a run has 40 steps at most, this one has \${row.count}\`
  return undefined
}

${comment}export function join${id}(rows: Row${id}[], separator = ', '): string {
  const words = rows.filter((row) => refuse${id}(row) === undefined).map((row) => \`\${row.name} (\${row.count})\`)
  return words.length === 0 ? 'none' : words.join(separator)
}

${comment}export function command${id}(args: string[]): void {
  const rows = read${id}(args.join('\\n'))
  const refused = rows.map(refuse${id}).filter((line) => line !== undefined)
  if (refused.length > 0) process.stderr.write(\`\${refused.join('\\n')}\\n\`)
  process.stdout.write(\`\${join${id}(rows)}${index === 0 ? '' : `\${join${String(index - 1).padStart(3, '0')}([])}`}\\n\`)
}
`
}

/** Writes `src/` into the plugin's copy, and beside it the entry that loads `say` and the 200 other modules. */
function writeSource(place: Place): void {
  cpSync(`${HERE}/src`, `${place.code}/src`, { recursive: true })
  mkdirSync(`${place.code}/src/whole`)
  const ids = Array.from({ length: MODULES }, (_, index) => String(index).padStart(3, '0'))
  ids.forEach((id, index) => writeFileSync(`${place.code}/src/whole/m${id}.ts`, ballast(index)))
  writeFileSync(
    `${place.code}/src/whole.ts`,
    `import { run } from './run.ts'\nimport { say } from './say.ts'\n${ids.map((id) => `import { command${id} } from './whole/m${id}.ts'`).join('\n')}\n
run({ say, ${ids.map((id) => `command${id}`).join(', ')} })\n`,
  )
}

/** The bundles by rolldown (what Vite builds packages/debug with), and the files of `bun compile`. */
function build(place: Place): void {
  const rolldown = `${REPO}/../../../node_modules/.pnpm/rolldown@1.2.19/node_modules/rolldown/bin/cli.mjs`
  for (const [size, entry] of [['say', 'main'], ['whole', 'whole']] as const) {
    const dist = `${place.code}/dist/${size}`
    mkdirSync(dist, { recursive: true })
    const quiet = { cwd: place.code, stdio: ['ignore', 'ignore', 'inherit'] as ['ignore', 'ignore', 'inherit'] }
    execFileSync(NODE_REAL, [rolldown, `src/${entry}.ts`, '--platform', 'node', '--format', 'esm', '--file', `${dist}/dw.mjs`], quiet)
    execFileSync(BUN, ['compile', `${dist}/dw.mjs`, '--outfile', `${dist}/dw`], quiet)
    execFileSync(BUN, ['compile', '--no-compile-runtime', `${dist}/dw.mjs`, '--outfile', `${dist}/dw.aot`], quiet)
  }
}

/** Launchers with no `if` and no loop, one per way to run, as the map wants for scripts/dw. */
function writeLaunchers(place: Place): void {
  const head = '#!/bin/bash\nexport DW_SKILL_DIR="${0%/*}/.."\nsource "$DW_SKILL_DIR/scripts/tools"\n'
  const lines: Record<string, string> = {
    'node-bundle': 'exec "$NODE_BIN" "$DW_SKILL_DIR/packages/dw/dist/whole/dw.mjs" "$@"',
    'bun-bundle': 'exec "$HOME/.bun/bin/bun" "$DW_SKILL_DIR/packages/dw/dist/whole/dw.mjs" "$@"',
    'bun-compile': 'exec "$DW_SKILL_DIR/packages/dw/dist/whole/dw" "$@"',
  }
  for (const [name, line] of Object.entries(lines)) {
    writeFileSync(`${place.plugin}/scripts/launch-${name}`, `${head}${line}\n`)
    chmodSync(`${place.plugin}/scripts/launch-${name}`, 0o755)
  }
}

/** The state folder in the middle of a walkthrough. `hudPid` is the process that stands for the HUD. */
export function writeState(place: Place, hudPid: number): void {
  rmSync(place.state, { recursive: true, force: true })
  rmSync(place.config, { recursive: true, force: true })
  for (const folder of ['bridge', 'bin', 'term', 'explain', 'timing', 'mirror']) mkdirSync(`${place.state}/${folder}`, { recursive: true })
  mkdirSync(place.record, { recursive: true })
  const files: Record<string, string> = {
    'bridge/owner': SESSION,
    'bridge/watch.gen': 'generation-1\n',
    'bridge/stop': 'off\n',
    'explain/.walkthrough': 'generation-1\n',
    'owner.pid': String(process.pid),
    'hud.pid': `${hudPid}\n`,
    step: '起動時間',
    record_dir: `${place.record}\n`,
    'narration.log': '',
    'status.txt': '準備中…\n',
  }
  for (const [name, text] of Object.entries(files)) writeFileSync(`${place.state}/${name}`, text)
  writeFileSync(`${place.record}/journal.md`, '# 記録：prototype\n')
  cpSync(`${place.plugin}/packages/mirror/dist/index.html`, `${place.state}/mirror/index.html`)
}

/** A process that stands for the HUD: `dw say` only asks whether its pid lives. No window, no screen. */
export function startHudStandIn(): { pid: number; stop: () => void } {
  const child = spawn('/bin/sleep', ['3600'], { stdio: 'ignore' })
  return { pid: child.pid!, stop: () => void child.kill() }
}

/** The copy of the plugin as Claude Code installs it (no node_modules), with the prototype built into it. */
export function prepare(root: string): Place {
  if (!root.startsWith('/')) throw new Error('usage: the first argument is an absolute scratch folder')
  const place = placeIn(root)
  if (existsSync(place.plugin)) rmSync(place.plugin, { recursive: true })
  mkdirSync(place.plugin, { recursive: true })
  const archive = execFileSync('git', ['-C', REPO, 'archive', 'HEAD'], { maxBuffer: 1 << 30 })
  execFileSync('tar', ['-x', '-C', place.plugin], { input: archive })
  // The installed copy holds the merged tree: this prototype is no part of it
  rmSync(`${place.plugin}/prototypes`, { recursive: true, force: true })
  if (existsSync(`${place.plugin}/node_modules`)) throw new Error('the copy has node_modules')
  writeSource(place)
  build(place)
  writeLaunchers(place)
  const lines = readFileSync(`${place.code}/src/whole/m100.ts`, 'utf8').split('\n').length - 1
  process.stderr.write(`prepared ${place.plugin} (${MODULES} modules of ${lines} lines beside say)\n`)
  return place
}
