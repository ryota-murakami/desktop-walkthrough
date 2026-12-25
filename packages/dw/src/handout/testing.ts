import { execFileSync, spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import {
  chmodSync,
  closeSync,
  constants,
  existsSync,
  openSync,
  readFileSync,
  renameSync,
  writeSync,
} from 'node:fs'
import path from 'node:path'

import { onTestFinished } from 'vitest'

import { LIBRARIES } from '../explain/vendor.ts'
import { errorCode } from '../os/files.ts'
import { libraryText, standInLibraries } from '../testing/libraries.ts'
import { makeScratch, type Outcome, type Scratch } from '../testing/scratch.ts'
import { rendererProgram } from './renderer.ts'

/*
 * What the tests of dw handout before its real renderer share: libraries of known content, a stand-in for the renderer, and
 * a place where dw stands still while it reads the pages. src/handout/webkit/ has the tests on the real renderer.
 */

const sha256 = (text: string): string => createHash('sha256').update(text).digest('hex')

/** The libraries that `dw` expects in a folder of `makeHandoutScratch`: short texts, for no test reaches the network. */
export const STAND_IN_LIBRARIES = LIBRARIES.map(({ name, url }) => {
  const text = libraryText(name)
  return { name, url, text, sha256: sha256(text) }
})

/** What `dw handout` handed the renderer. */
export interface SeenInput {
  log: string
  limits: { pageMs: number; runMs: number }
  parentPid: number
  targetSnapshot: { existed: boolean; digest?: string | null }
  pages: { n: number; title: string; markdown: string }[]
}

/**
 * A scratch folder in which `dw handout` comes as far as its renderer, which is a stand-in (`placeRenderer`), with
 * libraries of its own (`standInLibraries`).
 */
export function makeHandoutScratch(): Scratch {
  const scratch = makeScratch()
  standInLibraries(scratch)
  keepScratchFolders(scratch)
  placeRenderer(scratch)
  return scratch
}

/** Has the bash dw make its scratch folder in the test's own: macOS's mktemp does not look at TMPDIR. */
export function keepScratchFolders(scratch: Scratch): void {
  scratch.program(
    'mktemp',
    'if [ "$*" = -d ]; then exec /usr/bin/mktemp -d "$TMPDIR/tmp.XXXXXX"; fi\nexec /usr/bin/mktemp "$@"',
  )
}

/**
 * Runs `dw` out of a shell that first runs BEFORE: for a limit, or a folder, that a program is started with.
 *
 * @param before - Shell text, `ulimit -f 160`.
 */
export function dwAfter(scratch: Scratch, before: string, args: readonly string[]): Outcome {
  const env = Object.fromEntries(Object.entries(scratch.env).filter(([, value]) => value !== undefined))
  const program = path.join(scratch.plugin, 'scripts/dw')
  const { status, stdout, stderr } = spawnSync(
    '/bin/bash',
    ['-c', `${before}\nexec "$0" "$@"`, program, ...args],
    { env: env as NodeJS.ProcessEnv, encoding: 'utf8' },
  )
  return { status: status ?? 1, stdout, stderr, output: `${stdout}${stderr}` }
}

/** The renderer's line for an export that it published. */
export const PUBLISHED = `printf '%s\\n' '{"v":1,"ok":true,"path":"","pages":2,"diagrams":0,"warnings":[]}'`

const STOPPED = `printf '%s\\n' '{"v":1,"ok":false,"diagnostics":[{"code":"HANDOUT_RENDERER","message":"stand-in renderer"}]}'`

/**
 * Puts a stand-in for the renderer where `dw` keeps it, with the digest of this plugin's sources: `dw` builds nothing.
 *
 * It keeps input.json (`seenInput`; there is none with `--hud`) and then runs BODY.
 *
 * @param body - Shell text that prints the renderer's line. An export that the renderer stopped, when left out.
 */
export function placeRenderer(scratch: Scratch, body = STOPPED): string {
  const { file, digest } = rendererProgram(scratch.call().dw)
  scratch.writeAt(file, `#!/bin/bash\n[ "$1" = --hud ] || cp "$1" '${seenFile(scratch)}'\n${body}\n`)
  chmodSync(file, 0o755)
  scratch.writeAt(`${file}.sources`, `${digest}\n`)
  return file
}

const seenFile = (scratch: Scratch): string => path.join(scratch.folder, 'seen-input.json')

/** What the last renderer was handed; undefined when none was started. */
export function seenInput(scratch: Scratch): SeenInput | undefined {
  if (!existsSync(seenFile(scratch))) return undefined
  return JSON.parse(readFileSync(seenFile(scratch), 'utf8')) as SeenInput
}

/**
 * Runs ACT each time `dw` is about to build a page, while it stands still there: it has read the pages and not yet looked
 * whether they changed.
 *
 * How: explainer/page.html is a pipe. `dw` opens it once for each page and waits until this side has written the page.
 *
 * @param act - Gets how many pages were built before, 0 at first.
 */
export function whileBuilding(scratch: Scratch, act: (built: number) => void): void {
  const template = readFileSync(path.join(scratch.plugin, 'explainer/page.html'))
  const plugin = scratch.pluginWith({ 'explainer/page.html': '' }, 'plugin-with-a-pipe')
  const pipe = path.join(plugin, 'explainer/page.html')
  // Each page gets a pipe of its own: a reader of the page before could take the next one's text
  const makePipe = (): void => {
    execFileSync('/usr/bin/mkfifo', [`${pipe}.next`])
    renameSync(`${pipe}.next`, pipe)
  }
  makePipe()
  let built = 0
  const timer = setInterval(() => {
    let opened: number
    try {
      // Fails until dw has it open for reading
      opened = openSync(pipe, constants.O_WRONLY | constants.O_NONBLOCK)
    } catch (error) {
      if (errorCode(error) === 'ENXIO') return
      throw error
    }
    try {
      makePipe()
      act(built++)
      writeWhole(opened, template)
    } finally {
      closeSync(opened)
    }
  }, 2)
  onTestFinished(() => clearInterval(timer))
}

function writeWhole(file: number, bytes: Buffer): void {
  let rest = bytes
  while (rest.length > 0) {
    try {
      rest = rest.subarray(writeSync(file, rest))
    } catch (error) {
      if (errorCode(error) !== 'EAGAIN') throw error
      // The pipe is full until dw has read
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 1)
    }
  }
}
