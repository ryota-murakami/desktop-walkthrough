import { createHash } from 'node:crypto'
import { existsSync, readdirSync, readFileSync, rmSync } from 'node:fs'
import path from 'node:path'

import { onTestFinished } from 'vitest'

import { isAlive } from '../os/process.ts'
import { eventually, makeScratch, SESSION, type Outcome, type Scratch } from './scratch.ts'

/*
 * What the tests of the Explainer and of the Records share: a state folder without a network, the panel of a dw explain
 * that was ended, a Record of two pages, and a HUD that draws.
 */

/**
 * A scratch folder whose `dw` reaches no network: its libraries cannot be fetched, which it says and goes on.
 *
 * `curl` also stands still while the file that HOLD names is there (`pauseAt`): a dw explain asks for its libraries after
 * it has read its source and before it takes the explainer's lock.
 */
export function makePageScratch(): Scratch {
  const scratch = makeScratch()
  scratch.program(
    'curl',
    `if [ -n "$HOLD" ] && [ -e "$HOLD" ] && { [ -z "$HOLD_WITHOUT" ] || [ ! -e "$HOLD_WITHOUT" ]; }; then
  : > "$HOLD.reached"
  while [ -e "$HOLD" ]; do sleep 0.02; done
fi
exit 22`,
  )
  return scratch
}

/** A place where a program that a `dw` started stands still. */
export interface Pause {
  /** For the environment of that `dw` */
  env: Record<string, string>
  /** Ends once it stands there */
  reached: () => Promise<unknown>
  goOn: () => void
}

/**
 * Has a `dw` stand still where it fetches its libraries.
 *
 * @param without - Only once this file of the state folder is gone.
 */
export function pauseAt(scratch: Scratch, name: string, without?: string): Pause {
  const hold = scratch.writeAt(path.join(scratch.folder, `hold-${name}`), '')
  return {
    env: { HOLD: hold, ...(without !== undefined && { HOLD_WITHOUT: scratch.at(without) }) },
    reached: () => eventually(() => existsSync(`${hold}.reached`), 20_000),
    goOn: () => rmSync(hold, { force: true }),
  }
}

/** Everything `dw` said, without the lines about the libraries that `makePageScratch` keeps from it. */
export function said({ output }: Pick<Outcome, 'output'>): string {
  return output.replace(/^dw: note: could not fetch .*\n/gm, '')
}

/** A Record with a journal and two pages, which the walkthrough is kept in unless RECORDING is false. Gives its folder. */
export function twoPageRecord(scratch: Scratch, name = 'demo', recording = true): string {
  const folder = path.join(scratch.records, name)
  scratch.writeAt(path.join(folder, 'journal.md'), `# 記録：${name}\n`)
  scratch.writeAt(path.join(folder, 'pages/01-一枚目.md'), '# 一枚目\n\n本文 1\n')
  scratch.writeAt(path.join(folder, 'pages/02-二枚目.md'), '# 二枚目\n\n本文 2\n')
  scratch.writeAt(path.join(folder, 'pages/sections.tsv'), '1\t\n2\t\n')
  if (recording) scratch.write('record_dir', folder)
  return folder
}

/** The names in a folder but the lock that every writer leaves there; none when there is no folder. */
export function namesIn(folder: string): string[] {
  if (!existsSync(folder)) return []
  return readdirSync(folder)
    .filter((name) => name !== '.dw-lock')
    .toSorted()
}

/** Writes the HTML of page N as far as `dw` reads it: its data with the id of its build. */
export function writeHtml(scratch: Scratch, number: number, data: Record<string, unknown>): void {
  scratch.write(
    `explain/pages/${padded(number)}.html`,
    `<script id="dw-data" type="application/json">\n${JSON.stringify({ n: number, ...data })}\n</script>\n`,
  )
}

/**
 * The panel of an ended dw explain: three pages of the builds build-1 to build-3. Page 1 is the Record's, page 2 has
 * another text, page 3 is not in the Record.
 */
export function showThreePages(scratch: Scratch): void {
  scratch.write('explain/pages/001.md', '# 一枚目\n\n本文 1\n')
  scratch.write('explain/pages/002.md', '# 二枚目\n\nパネルの本文\n')
  scratch.write('explain/pages/003.md', '# 三枚目\n\n本文 3\n')
  for (const number of [1, 2, 3]) writeHtml(scratch, number, { buildId: `build-${number}` })
  scratch.write(
    'explain/index.json',
    '{"current":3,"pages":[{"n":1,"title":"一枚目"},{"n":2,"title":"二枚目"},{"n":3,"title":"三枚目"}]}',
  )
}

/** The mark of a page that a dw explain was putting into the Record when it was ended. */
export function leaveMark(scratch: Scratch, record: string, number = 3, build = `build-${number}`): void {
  scratch.write('explain/.recording', `${number}\n${build}\n${record}\n`)
}

export const isMarked = (scratch: Scratch): boolean => existsSync(scratch.at('explain/.recording'))

/** The data in the HTML of page N. */
export function htmlData(scratch: Scratch, number: number): Record<string, unknown> {
  const html = scratch.read(`explain/pages/${padded(number)}.html`) ?? ''
  const lines = html.split('\n')
  const at = lines.findIndex((line) => line.includes('<script id="dw-data"'))
  return JSON.parse(lines[at + 1] ?? '{}') as Record<string, unknown>
}

/** The panel's index; no page while there is none or it cannot be read: the bash dw writes its first one in place. */
function readIndex(scratch: Scratch): { current: number; pages: Record<string, unknown>[] } {
  try {
    return JSON.parse(scratch.read('explain/index.json') ?? '') as {
      current: number
      pages: Record<string, unknown>[]
    }
  } catch {
    return { current: 0, pages: [] }
  }
}

/** The entries of the panel's index. */
export const listedPages = (scratch: Scratch): Record<string, unknown>[] => readIndex(scratch).pages

/** Writes the panel's report of a build, as hud/Explainer.swift does: into the build's own file and into rendered.json. */
export function report(
  scratch: Scratch,
  page: number,
  buildId: unknown,
  more: { diagrams?: number; errors?: string[] } = {},
): void {
  const text = `${JSON.stringify({ type: 'rendered', page, buildId, diagrams: 0, errors: [], ...more })}\n`
  scratch.write(`explain/rendered/${String(buildId)}.json`, text)
  scratch.write('explain/rendered.json', text)
}

/**
 * Draws the page that the panel shows, as the HUD does: it reports each build once, until the test ends. It is no process
 * that `dw` looks for: a test whose `dw` needs a HUD that runs has one of its own (`scratch.hud`, `readyToStart`).
 */
export function drawPages(scratch: Scratch, options: { marksTimes?: boolean } = {}): void {
  const drawn = new Set<unknown>()
  const timer = setInterval(() => {
    const { current } = readIndex(scratch)
    if (current === 0 || !existsSync(scratch.at(`explain/pages/${padded(current)}.html`))) return
    const { buildId } = htmlData(scratch, current)
    if (buildId === undefined || drawn.has(buildId)) return
    drawn.add(buildId)
    // The HUD leaves the mark first: dw reads it as soon as it has the report
    if (options.marksTimes) scratch.write(`timing/pages/${String(buildId)}`, '')
    report(scratch, current, buildId)
  }, 20)
  onTestFinished(() => clearInterval(timer))
}

const padded = (number: number): string => String(number).padStart(3, '0')

/**
 * Has dw explain write page N of the panel again, and so save it in the Record. The reader is on page 900, so `dw` waits
 * for no report of the panel.
 *
 * @param section - The section the panel has for the page.
 */
export function savePageAgain(
  scratch: Scratch,
  number: number | string,
  markdown: string,
  options: { args?: string[]; env?: Record<string, string>; section?: string } = {},
): Promise<Outcome> {
  const n = Number(number)
  const listed = [
    { n, title: '', step: options.section ?? '', file: `pages/${padded(n)}.html` },
    { n: 900, title: '読んでいるページ', step: '', file: 'pages/900.html' },
  ]
  scratch.write('explain/index.json', JSON.stringify({ current: 900, pages: listed }))
  const file = scratch.writeAt(path.join(scratch.folder, 'page.md'), markdown)
  const args = ['explain', file, '--page', String(number), ...(options.args ?? [])]
  return scratch.start(args, { ...(options.env && { env: options.env }) }).done
}

/**
 * Gives `dw go`, `dw start` and `dw end` what they need outside `dw`: stand-ins for the programs, the HUD's program in its
 * place, and sounds that are rendered already. The session that calls is SESSION.
 */
export function readyToStart(scratch: Scratch): void {
  for (const name of ['claude', 'gh', 'swiftc', 'osascript']) scratch.program(name, 'exit 1')
  scratch.program('agent-desktop', `echo '{"ok":true,"data":{}}'`)
  scratch.placeHud()
  const script = readFileSync(path.join(scratch.plugin, 'sounds/synth.py'))
  scratch.write('sounds/sounds.json', '{}')
  scratch.write('sounds/synth.sources', `${createHash('md5').update(script).digest('hex')}\n`)
  scratch.env['CLAUDE_CODE_SESSION_ID'] = SESSION
  scratch.env['CLAUDE_PID'] = String(process.pid)
  // The HUD that a start left ends with the test, before its folder goes
  onTestFinished(async () => {
    const pid = Number(scratch.read('hud.pid') ?? 0)
    if (pid === 0) return
    scratch.write('quit', '')
    await eventually(() => !isAlive(pid))
  })
}

/** Runs `dw go`. When it started a walkthrough, its checks in the background have ended too: nothing writes any more. */
export async function go(scratch: Scratch, name: string, env: Record<string, string> = {}): Promise<Outcome> {
  const outcome = await scratch.start(['go', name], { env }).done
  if (outcome.status === 0) {
    await eventually(() => existsSync(scratch.at('go-report')), 30_000)
    // They miss the real agent-desktop, which the next command would say
    rmSync(scratch.at('go-notice'), { force: true })
  }
  return outcome
}
