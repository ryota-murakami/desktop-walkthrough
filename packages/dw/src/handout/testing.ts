import { execFileSync } from 'node:child_process'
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
import { makeScratch, type Scratch } from '../testing/scratch.ts'
import { rendererProgram } from './renderer.ts'

/*
 * What the tests of dw handout before its real renderer share: libraries of known content, a stand-in for the renderer, and
 * a place where dw stands still while it reads the pages. src/handout/webkit/ has the tests on the real renderer.
 */

const sha256 = (text: string): string => createHash('sha256').update(text).digest('hex')

/** The libraries that `dw` expects in a folder of `makeHandoutScratch`: short texts, for no test reaches the network. */
export const STAND_IN_LIBRARIES = LIBRARIES.map(({ name, url }) => {
  const text = `/* a stand-in for ${name} */\n`
  return { name, url, text, sha256: sha256(text) }
})

/** What `dw handout` handed the renderer. */
export interface SeenInput {
  log: string
  limits: { pageMs: number; runMs: number }
  parentPid: number
  targetSnapshot: { existed: boolean; digest?: string | null }
  pages: { n: number; markdown: string }[]
}

/**
 * A scratch folder in which `dw handout` comes as far as its renderer, which is a stand-in (`placeRenderer`).
 *
 * dw checks the digest of each library, and the real ones are on the network: this folder has a scripts/dw and a bundle of
 * its own, the same ones but for these digests.
 */
export function makeHandoutScratch(): Scratch {
  const scratch = makeScratch()
  const pinned = (file: string): string =>
    LIBRARIES.reduce(
      (text, library, at) => text.replaceAll(library.sha256, STAND_IN_LIBRARIES[at]!.sha256),
      readFileSync(path.join(scratch.plugin, file), 'utf8'),
    )
  scratch.plugin = scratch.pluginWith({
    'scripts/dw': pinned('scripts/dw'),
    'scripts/tools': readFileSync(path.join(scratch.plugin, 'scripts/tools'), 'utf8'),
    'packages/dw/dist/dw.mjs': pinned('packages/dw/dist/dw.mjs'),
  })
  chmodSync(path.join(scratch.plugin, 'scripts/dw'), 0o755)
  for (const { name, text } of STAND_IN_LIBRARIES) scratch.write(`explain/vendor/${name}`, text)
  keepScratchFolders(scratch)
  // Nothing of this Mac is built
  scratch.program('swiftc', 'exit 1')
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
