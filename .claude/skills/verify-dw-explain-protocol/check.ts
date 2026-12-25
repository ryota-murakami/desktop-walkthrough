/**
 * Model-checks how `dw explain` publishes a page while other dw explain calls and the HUD's Explainer run at the same time
 * (DwExplain.tla), and says whether the code it describes moved.
 *
 * Why it exists: two dw explain calls, a --clear and the panel can meet in more orders than any test runs. TLC tries every
 * order of the model's steps (4 calls and the panel), in about ten seconds. Called by the verify-dw-explain-protocol skill
 * (SKILL.md), by hand, on every change to the code that coverage.tsv lists. Node reads this file as it is: no build and no
 * npm package.
 *
 * Usage: check            run the seven checks and the drift check
 *        check --record   after you confirmed that the model describes the code at HEAD: write the current hashes and HEAD's
 *                         commit into coverage.tsv
 *
 * Prints one line per check (HOLDS, KNOWN FINDING, CAUGHT, UNEXPECTED, STALE) and keeps TLC's full output, with any
 * counterexample, in out/<check>.out. Exit 0: every check came out as expected and the covered code is the one the model
 * was checked against; 1: a check came out otherwise; 2: the covered code changed since the sync commit, or the tools are
 * missing.
 */
import { spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import path from 'node:path'

const here = import.meta.dirname
const jar = path.join(here, '.tools/tla2tools-1.7.4.jar')
const JAR_URL = 'https://github.com/tlaplus/tlaplus/releases/download/v1.7.4/tla2tools.jar'
const JAR_SHA256 = '936a262061c914694dfd669a543be24573c45d5aa0ff20a8b96b23d01e050e88'
const coverageFile = path.join(here, 'coverage.tsv')

/** A piece of code that the model describes, as a row of coverage.tsv names it. */
interface Unit {
  file: string
  unit: string
  /** Its hash at the sync commit */
  hash: string
}

/** What a check should come out as: the property holds, or the named invariant is violated. */
type Expected = 'holds' | `violated:${string}`

/** The checks: the .cfg file, what is expected of it, and what its line says. */
const CHECKS: readonly [string, Expected, string][] = [
  ['holds', 'holds', 'NoNumberCollision, RecordMatchesPanel'],
  ['ack', 'holds', 'AckSound (per-build rendered report survives parallel calls and --clear)'],
  ['ack-fresh', 'holds', 'AckFresh (wait matches both page and buildId)'],
  [
    'mutant-collision',
    'violated:NoNumberCollision',
    'lock 7 let go after numbering breaks NoNumberCollision',
  ],
  [
    'mutant-record',
    'violated:RecordMatchesPanel',
    'lock 7 let go after numbering breaks RecordMatchesPanel',
  ],
  ['mutant-ack', 'violated:AckSound', 'shared rendered.json removed by other calls breaks AckSound'],
  ['mutant-ack-fresh', 'violated:AckFresh', 'shared rendered.json matching page only breaks AckFresh'],
]

const say = (line: string): void => console.log(line)

/** Ends the check: a tool is missing. */
function stop(line: string): never {
  say(line)
  process.exit(2)
}

function git(...args: string[]): string {
  const { status, stdout } = spawnSync('git', ['-C', here, ...args], { encoding: 'utf8' })
  if (status !== 0) process.exit(2)
  return stdout.trim()
}

const sha256 = (bytes: string | Uint8Array): string => createHash('sha256').update(bytes).digest('hex')

/**
 * The lines of a unit: `fn:NAME` is a function of packages/dw/src, from its `export … function NAME` line to the `}` at the
 * start of a line (Prettier keeps that shape); `line:TEXT` is every line that holds TEXT; `case:TEXT` is a Swift case from
 * the line that holds TEXT up to the next `case ` or `default:` line. None when the file has no such unit.
 */
function unitLines(repository: string, { file, unit }: Unit): string[] {
  const place = path.join(repository, file)
  const lines = existsSync(place) ? readFileSync(place, 'utf8').split('\n') : []
  const text = unit.slice(unit.indexOf(':') + 1)
  if (unit.startsWith('line:')) return lines.filter((line) => line.includes(text))
  const isFunction = unit.startsWith('fn:')
  const opens = new RegExp(`^export (?:async )?function ${text}[(<]`)
  const first = lines.findIndex((line) => (isFunction ? opens.test(line) : line.includes(text)))
  if (first === -1) return []
  const closes = isFunction ? /^\}$/ : /^\s*(?:case |default:)/
  const last = lines.findIndex((line, at) => at > first && closes.test(line))
  // A case ends before the next one, a function with its brace
  return lines.slice(first, last === -1 ? undefined : last + (isFunction ? 1 : 0))
}

/** The hash of a unit, or a word for one that is not there. */
function unitHash(repository: string, unit: Unit): string {
  const lines = unitLines(repository, unit)
  return lines.length === 0 ? 'missing' : sha256(lines.map((line) => `${line}\n`).join('')).slice(0, 16)
}

function readCoverage(): { sync: string; units: Unit[] } {
  const lines = readFileSync(coverageFile, 'utf8').split('\n')
  const sync = lines.find((line) => line.startsWith('# sync\t'))?.split('\t')[1] ?? ''
  const units = lines
    .filter((line) => line !== '' && !line.startsWith('#'))
    .map((line) => line.split('\t'))
    .map(([file = '', unit = '', hash = '']) => ({ file, unit, hash }))
  return { sync, units }
}

function record(repository: string): void {
  const head = git('rev-parse', '--short=12', 'HEAD')
  const rows = readCoverage().units.map((unit) => [unit.file, unit.unit, unitHash(repository, unit)])
  const missing = rows.filter(([, , hash]) => hash === 'missing')
  if (missing.length > 0) {
    stop(`check: not recorded: ${missing.map(([file, unit]) => `${file} has no ${unit}`).join('; ')}`)
  }
  const text = [['# sync', head], ...rows].map((row) => `${row.join('\t')}\n`).join('')
  writeFileSync(`${coverageFile}.part`, text)
  renameSync(`${coverageFile}.part`, coverageFile)
  say(`coverage.tsv: hashes of HEAD (${head}) recorded`)
}

/** Java, and the pinned TLC beside this file: fetched once. */
function ensureTools(): void {
  if (spawnSync('java', ['-version'], { stdio: 'ignore' }).status !== 0) {
    stop('check: java (17 or newer) is needed: brew install openjdk@17')
  }
  if (!existsSync(jar)) {
    mkdirSync(path.dirname(jar), { recursive: true })
    const { status } = spawnSync('curl', ['-fsSL', '-o', `${jar}.part`, JAR_URL], { stdio: 'inherit' })
    if (status !== 0) {
      rmSync(`${jar}.part`, { force: true })
      stop('check: tla2tools 1.7.4 could not be downloaded')
    }
    renameSync(`${jar}.part`, jar)
  }
  if (sha256(readFileSync(jar)) !== JAR_SHA256) stop(`check: ${jar} is not the pinned tla2tools 1.7.4`)
}

/** Says each covered unit that changed since the sync commit. True when there is one. */
function drifted(repository: string): boolean {
  const { sync, units } = readCoverage()
  const stale = units.filter((unit) => unitHash(repository, unit) !== unit.hash)
  for (const { file, unit } of stale) {
    say(`STALE        ${file} ${unit} changed since the sync commit ${sync}`)
  }
  return stale.length > 0
}

/** Runs TLC on one .cfg file and says what came out. False when it is not what was expected. */
function runCheck([name, expected, label]: (typeof CHECKS)[number]): boolean {
  const args = ['-XX:+UseParallelGC', '-cp', jar, 'tlc2.TLC', '-config', `${name}.cfg`]
  const { stdout, stderr } = spawnSync(
    'java',
    [...args, '-workers', 'auto', '-cleanup', '-nowarning', 'MC.tla'],
    { cwd: here, encoding: 'utf8', maxBuffer: 1024 ** 3 },
  )
  const output = `${stdout}${stderr}`
  writeFileSync(path.join(here, 'out', `${name}.out`), output)
  const [, violated] = /Invariant ([A-Za-z]*) is violated/.exec(output) ?? []
  const result = output.includes('No error has been found')
    ? 'holds'
    : violated === undefined
      ? 'error'
      : `violated:${violated}`
  if (result !== expected) {
    say(`UNEXPECTED   ${name}: expected ${expected}, got ${result} (out/${name}.out)`)
    return false
  }
  if (name.startsWith('mutant-')) say(`CAUGHT       ${label}`)
  else if (expected === 'holds') {
    const [, states = ''] = /(\d+) distinct states found/.exec(output) ?? []
    say(`HOLDS        ${label} (${states} states)`)
  } else say(`KNOWN FINDING ${label}: the counterexample is in out/${name}.out`)
  return true
}

const repository = git('rev-parse', '--show-toplevel')
if (process.argv[2] === '--record') {
  record(repository)
  process.exit(0)
}
ensureTools()
const stale = drifted(repository)
mkdirSync(path.join(here, 'out'), { recursive: true })
const { sync } = readCoverage()
// Every check runs, also after one that came out otherwise
const passed = CHECKS.map(runCheck).every(Boolean)
if (!passed) process.exit(1)
if (stale) {
  say(
    `The model was checked against ${sync}; read the changes to the STALE units and the model together (SKILL.md, 'When the covered code changed')`,
  )
  process.exit(2)
}
say(`dw explain protocol: as expected (sync ${sync})`)
