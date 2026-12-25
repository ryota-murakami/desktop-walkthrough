import { type ChildProcess, execFileSync, spawn } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import {
  appendFileSync,
  closeSync,
  constants,
  copyFileSync,
  cpSync,
  existsSync,
  mkdirSync,
  openSync,
  readdirSync,
  readFileSync,
  renameSync,
  statSync,
  writeFileSync,
  writeSync,
} from 'node:fs'
import { loadavg } from 'node:os'
import path from 'node:path'

import { inject, onTestFinished } from 'vitest'

import { statusOf } from '../../os/run.ts'
import { eventually, type Outcome, Scratch } from '../../testing/scratch.ts'
import { stagePages } from '../pages.ts'
import { rendererProgram } from '../renderer.ts'
import { keepScratchFolders } from '../testing.ts'

/*
 * What the tests on the real renderer share: a state folder with the renderer in it, Records from fixtures/hud-golden, whole
 * exports, and runs of the renderer alone with limits that are for tests.
 */

const REPOSITORY = path.resolve(import.meta.dirname, '../../../../..')

/** Three times the limit of a real walkthrough: a page renders on when several exports and builds load the Mac. */
const PAGE_LIMIT_MS = 90_000

/** The limit of one page in these tests: `DW_HANDOUT_PAGE_LIMIT_MS`, a whole number from 1, else `PAGE_LIMIT_MS`. */
export function pageLimitMs(asked = process.env['DW_HANDOUT_PAGE_LIMIT_MS'] ?? ''): number {
  return /^[0-9]{1,9}$/.test(asked) && Number(asked) > 0 ? Number(asked) : PAGE_LIMIT_MS
}

/** How long one run of the renderer may take: its own page limit always comes first, and says how busy the Mac was. */
export const RENDER_DEADLINE_MS = Math.max(120_000, 4 * pageLimitMs())

/** How long one dw handout may take: longer than its own limit for a whole export (600 s), which says why it stopped. */
const EXPORT_DEADLINE_MS = Math.max(900_000, RENDER_DEADLINE_MS)

/** The load of the Mac in the words of handout/Limits.swift: a run that was ended for its time says it. */
export const loadAverage = (): string =>
  `load average ${loadavg()
    .map((one) => one.toFixed(2))
    .join(' ')}`

/** What the renderer says when a page took too long: before it publishes, so the run can be made again. */
const PAGE_LIMIT_HIT = /page render limit hit/

/** A scratch folder whose state folder has the libraries and the renderer. `DW_HANDOUT_CHECK_KEEP` leaves it there. */
export function makeRendererScratch(): Scratch {
  const scratch = new Scratch()
  onTestFinished(() => {
    if (!process.env['DW_HANDOUT_CHECK_KEEP']) return scratch.remove()
    process.stdout.write(`scratch kept: ${scratch.folder}\n`)
  })
  // Its files share their blocks with the ones that are copied. The program's digest file must stay no older than it
  cpSync(inject('rendererState'), scratch.state, {
    recursive: true,
    preserveTimestamps: true,
    mode: constants.COPYFILE_FICLONE,
  })
  scratch.env['DW_HANDOUT_PAGE_LIMIT_MS'] = String(pageLimitMs())
  keepScratchFolders(scratch)
  // The renderer is there: an export that wants to build one fails
  scratch.program('swiftc', 'exit 1')
  return scratch
}

/** The pages of `goldenRecord`, by their numbers. */
export const GOLDEN_PAGES = {
  1: 'pages/01-書き出しの流れ.md',
  2: 'pages/02-判定の仕組み.md',
  3: 'pages/03-実装と確認.md',
} as const

/** A copy of the made-up Record of fixtures/hud-golden: three pages, two diagrams on page 2. Gives its folder. */
export function goldenRecord(scratch: Scratch, name: string): string {
  const folder = path.join(scratch.records, name)
  cpSync(path.join(REPOSITORY, 'fixtures/hud-golden/record'), folder, { recursive: true })
  writeFileSync(path.join(folder, 'journal.md'), `# 記録：${name}\n`)
  return folder
}

/** Writes more Markdown at the end of a page of a golden Record. */
export function addToPage(record: string, page: keyof typeof GOLDEN_PAGES, markdown: string): void {
  appendFileSync(path.join(record, GOLDEN_PAGES[page]), markdown)
}

/** The HTML of a file, '' when it is not there. */
export const htmlOf = (file: string): string => (existsSync(file) ? readFileSync(file, 'utf8') : '')

/** A picture of 1 × 1 points. */
export const PNG_BASE64 =
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg=='

export const PNG = Buffer.from(PNG_BASE64, 'base64')

/** What looks like a signature of a link. Put together here: a scan of this public repository finds none. */
export const SIGNATURE = '0f3a'.repeat(16)

/** What looks like a key of a cloud service, put together for the same reason. */
export const CLOUD_KEY = ['AKIA', 'IOSFODNN7EXAMPLE'].join('')

/** Runs a program to its end. Ends it at the deadline, and then throws with its output and the load of the Mac. */
function toItsEnd(
  child: ChildProcess,
  deadlineMs: number,
  what: string,
): { ended: Promise<{ status: number; stdout: string; stderr: string }>; stderr: () => string } {
  let stdout = ''
  let stderr = ''
  child.stdout?.setEncoding('utf8').on('data', (text: string) => (stdout += text))
  child.stderr?.setEncoding('utf8').on('data', (text: string) => (stderr += text))
  const ended = new Promise<{ status: number; stdout: string; stderr: string }>((resolve, reject) => {
    const limit = setTimeout(() => {
      child.kill('SIGTERM')
      setTimeout(() => child.kill('SIGKILL'), 1000)
      reject(
        new Error(
          `harness timeout: ${what} still ran after ${deadlineMs / 1000} s and was ended (${loadAverage()}). ${stdout}${stderr}`,
        ),
      )
    }, deadlineMs)
    child.on('error', reject)
    child.on('close', (code, signal) => {
      clearTimeout(limit)
      resolve({ status: statusOf(code, signal), stdout, stderr })
    })
  })
  return { ended, stderr: () => stderr }
}

/** Runs WORK once more when a page hit its time limit, which says that the Mac was busy. Nothing else is tried again. */
export async function againAtPageLimit<Result>(
  work: () => Promise<Result>,
  textOf: (result: Result) => string,
): Promise<Result> {
  const first = await work()
  const said = textOf(first)
  if (!PAGE_LIMIT_HIT.test(said)) return first
  process.stdout.write(`(a render hit its page limit, once more: ${said.trim().slice(-300)})\n`)
  return work()
}

/** Runs `dw handout` to its end. */
export function exportRecord(scratch: Scratch, ...args: string[]): Promise<Outcome> {
  const once = (): Promise<Outcome> => {
    const running = scratch.start(['handout', ...args])
    let limit: NodeJS.Timeout | undefined
    const late = new Promise<never>((_resolve, reject) => {
      limit = setTimeout(() => {
        process.kill(running.pid, 'SIGTERM')
        reject(
          new Error(
            `harness timeout: dw handout still ran after ${EXPORT_DEADLINE_MS / 1000} s and was ended (${loadAverage()}). ${running.output()}`,
          ),
        )
      }, EXPORT_DEADLINE_MS)
    })
    return Promise.race([running.done, late]).finally(() => clearTimeout(limit))
  }
  return againAtPageLimit(once, ({ status, output }) => (status === 0 ? '' : output))
}

/** input.json, with the limits that tests alone set (handout/main.swift). */
export interface RendererInput {
  v: 1
  record: { name: string; dir: string }
  explainDir: string
  template: string
  out: string
  log: string
  limits: {
    pageMs: number
    runMs: number
    /** How often the renderer looks whether `parentPid` is there */
    parentMs?: number
    /** A slow volume: how long the renderer waits after each step of the publication */
    writePauseMs?: number
    /** The largest earlier Handout whose content is read */
    digestLimitBytes?: number
    /** Ends the web content process of this page as it begins to load */
    endPageProcessAt?: number
    /** The renderer's window where no display is, as one that another window covers */
    windowOffScreen?: boolean
  }
  parentPid?: number
  pages: { n: number; title: string; section: string; markdown: string; built: string }[]
}

/** The renderer's line. */
export interface HostResult {
  ok: boolean
  pages?: number
  diagrams?: number
  warnings: { message: string }[]
  diagnostics: { code: string; message: string; page?: number }[]
  log?: string
}

/**
 * What `dw handout` would hand the renderer for a Record, for a run of the renderer alone. Each call has a folder of its
 * own in the scratch folder, named NAME.
 *
 * @param out - The Handout to write.
 */
export async function rendererInput(
  scratch: Scratch,
  record: string,
  name: string,
  out = path.join(scratch.folder, `${name}.html`),
): Promise<RendererInput> {
  const folder = path.join(scratch.folder, `${name}-run`)
  mkdirSync(folder, { recursive: true })
  const { dw } = scratch.call()
  const { pages } = await stagePages(dw, { name: path.basename(record), folder: record }, folder)
  const explainDir = path.join(folder, 'explain')
  copyLibraries(scratch, explainDir)
  return {
    v: 1,
    record: { name: 'fixture', dir: record },
    explainDir,
    template: path.join(REPOSITORY, 'explainer/page.html'),
    out,
    log: path.join(folder, 'host.log'),
    limits: { pageMs: pageLimitMs(), runMs: 600_000 },
    pages,
  }
}

/** Puts the libraries beside pages that a test built: WebKit loads none through a link out of the folder. */
export function copyLibraries(scratch: Scratch, explain: string): void {
  cpSync(scratch.at('explain/vendor'), path.join(explain, 'vendor'), {
    recursive: true,
    mode: constants.COPYFILE_FICLONE,
  })
}

/** The builder as it is committed. */
export const BUILDER = path.join(REPOSITORY, 'packages/handout/dist')

/** A renderer that runs. */
export interface RunningRenderer {
  /** Whether it has not ended yet */
  isRunning: () => boolean
  stderr: () => string
  /** Its line, once it has ended. Throws when it had to be ended, or printed none. */
  result: Promise<HostResult>
}

/**
 * Starts the renderer alone.
 *
 * @param options.builder - The folder of the builder; the committed one when left out.
 */
export function startRenderer(
  scratch: Scratch,
  input: RendererInput,
  options: { builder?: string; env?: Record<string, string>; deadlineMs?: number } = {},
): RunningRenderer {
  const file = path.join(path.dirname(input.log), `input-${randomUUID()}.json`)
  writeFileSync(file, JSON.stringify(input))
  const { file: program } = rendererProgram(scratch.call().dw)
  const child = spawn(program, [file, options.builder ?? BUILDER], {
    env: { ...process.env, ...options.env },
    stdio: ['ignore', 'pipe', 'pipe'],
  })
  onTestFinished(() => void child.kill('SIGKILL'))
  const { ended, stderr } = toItsEnd(child, options.deadlineMs ?? RENDER_DEADLINE_MS, 'the renderer')
  const result = ended.then(({ status, stdout }) => {
    if (stdout === '') throw new Error(`the renderer ended with ${status} and no line: ${stderr()}`)
    return { warnings: [], diagnostics: [], ...(JSON.parse(stdout) as Partial<HostResult>) } as HostResult
  })
  // A test that fails before it waits for the end leaves nobody to hear of it
  result.catch(() => {})
  return { isRunning: () => child.exitCode === null && child.signalCode === null, stderr, result }
}

/** Runs the renderer to its end, once more when a page hit its time limit: nothing was published then. */
export function render(
  scratch: Scratch,
  input: RendererInput,
  options: Parameters<typeof startRenderer>[2] = {},
): Promise<HostResult> {
  return againAtPageLimit(
    () => startRenderer(scratch, input, options).result,
    ({ ok, diagnostics }) => (ok ? '' : (diagnostics[0]?.message ?? '')),
  )
}

/** Publishes the Handout that the next run of a test replaces. */
export async function firstExport(scratch: Scratch, input: RendererInput): Promise<void> {
  const { ok, diagnostics } = await render(scratch, input)
  if (!ok) throw new Error(`the first export published nothing: ${JSON.stringify(diagnostics)}`)
}

/** What a page of the Explainer looks like once WebKit drew it. */
export interface HudPage {
  page: string
  content: string
  blocks: unknown
  report: { diagrams: number; errors: unknown[] }
}

/** Draws pages as the HUD shows them (the renderer's `--hud`). */
export async function renderForHud(scratch: Scratch, explain: string, pages: string[]): Promise<HudPage[]> {
  const { file: program } = rendererProgram(scratch.call().dw)
  const once = (): ReturnType<typeof toItsEnd>['ended'] => {
    const child = spawn(program, ['--hud', explain, ...pages], {
      env: { ...process.env, ...scratch.env } as NodeJS.ProcessEnv,
      stdio: ['ignore', 'pipe', 'pipe'],
    })
    onTestFinished(() => void child.kill('SIGKILL'))
    return toItsEnd(child, RENDER_DEADLINE_MS, 'the renderer').ended
  }
  const { status, stdout, stderr } = await againAtPageLimit(once, (ended) =>
    ended.status === 0 ? '' : ended.stderr,
  )
  if (status !== 0) throw new Error(`the renderer ended with ${status}: ${stderr}`)
  return stdout
    .trimEnd()
    .split('\n')
    .map((line) => JSON.parse(line) as HudPage)
}

/** Waits for what the renderer does, as long as a run of it may take. Ends early, with its line, when it has ended. */
export async function whileItRuns<Found>(
  running: RunningRenderer,
  look: () => Found | undefined | false,
): Promise<Found> {
  const found = await eventually(() => {
    const seen = look()
    return seen !== undefined && seen !== false ? { seen } : !running.isRunning() && 'ended'
  }, RENDER_DEADLINE_MS)
  if (found !== 'ended') return found.seen
  throw new Error(`the renderer ended before: ${JSON.stringify(await running.result)}`)
}

/** A process that stands for the `dw` that started the renderer. */
export function standInDw(): { pid: number; end: () => Promise<void> } {
  const child = spawn('/bin/sleep', ['3600'], { stdio: 'ignore' })
  const gone = new Promise<void>((resolve) => child.on('exit', () => resolve()))
  const end = async (): Promise<void> => {
    child.kill('SIGKILL')
    await gone
  }
  onTestFinished(end)
  return { pid: child.pid!, end }
}

/** The files of the run in its folder beside the target: `.<name>.dw-handout-…/<name>`. */
export function filesBeside(target: string): string[] {
  const { dir, base } = path.parse(target)
  return foldersBeside(target)
    .map((name) => path.join(dir, name, base))
    .filter(existsSync)
}

/** What the renderer left or has beside a target, by name. */
export function foldersBeside(target: string): string[] {
  const { dir, base } = path.parse(target)
  return readdirSync(dir).filter((name) => name.startsWith(`.${base}.dw-handout-`))
}

/** Whether a file is there and holds something: its write has begun. */
export const isWritten = (file: string): boolean => (statSync(file, { throwIfNoEntry: false })?.size ?? 0) > 0

/** Another program puts its own file at a path. */
export function replacedByAnother(file: string): void {
  const own = path.join(path.dirname(file), 'other.tmp')
  writeFileSync(own, ANOTHER_PROGRAM)
  renameSync(own, file)
}

/** What `replacedByAnother` writes. */
export const ANOTHER_PROGRAM = 'another program\n'

/** Another program saves one byte into a file, which stays the same file. */
export function savedByAnother(file: string, at: number): void {
  const opened = openSync(file, 'r+')
  writeSync(opened, 'X', at)
  closeSync(opened)
}

export const inodeOf = (file: string): number | undefined =>
  existsSync(file) ? statSync(file).ino : undefined

/** One character of a file, at a place. */
export const byteAt = (file: string, at: number): string => readFileSync(file).toString('latin1', at, at + 1)

/** The access control list of a file or a folder, as `ls` prints it, one entry a line. */
export function aclOf(file: string): string[] {
  const lines = execFileSync('/bin/ls', ['-led', file], { encoding: 'utf8' }).split('\n')
  return lines.flatMap((line) => /^ *\d+: (.*)$/.exec(line)?.[1] ?? [])
}

/**
 * A FAT disk image, mounted: a volume without exclusive renames, as some USB sticks and network shares are. It goes with the
 * test; scripts/handout-check detaches the one of a run that is ended.
 */
export function fatVolume(scratch: Scratch): string {
  const [image, folder] = [path.join(scratch.folder, 'fat.dmg'), path.join(scratch.folder, 'fat')]
  mkdirSync(folder)
  const hdiutil = (...args: string[]): void => void execFileSync('/usr/bin/hdiutil', args)
  hdiutil(
    'create',
    '-quiet',
    '-size',
    '16m',
    '-fs',
    'MS-DOS',
    '-volname',
    'DWCHECK',
    '-layout',
    'NONE',
    image,
  )
  hdiutil('attach', '-quiet', '-nobrowse', '-mountpoint', folder, image)
  onTestFinished(() => hdiutil('detach', '-quiet', '-force', folder))
  return folder
}

/** A folder with the files of the committed builder but builder.html, for a test that breaks that one. */
export function builderCopy(scratch: Scratch): string {
  const folder = path.join(scratch.folder, 'broken-builder')
  mkdirSync(folder)
  for (const name of ['builder.html', 'purify.js'])
    copyFileSync(path.join(BUILDER, name), path.join(folder, name))
  return folder
}
