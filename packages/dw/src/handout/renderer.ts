import { appendFileSync, closeSync, copyFileSync, mkdirSync, openSync, readFileSync } from 'node:fs'
import path from 'node:path'

import type { Dw } from '../dw.ts'
import { buildSwift, isBuiltFrom } from '../hud/program.ts'
import { swiftSourcesDigest } from '../hud/sources.ts'
import { isFolder, isLink, reasonOf, remove, replaceFile, works } from '../os/files.ts'
import { fieldsOf, textOf } from '../os/json.ts'
import { holdLock } from '../os/lock.ts'

/** swiftc's flags for the renderer. They count in its digest, as the HUD's do (issue 192). */
const HANDOUT_SWIFTC_FLAGS = ['-O', '-target', 'arm64-apple-macos26.0', '-swift-version', '5'] as const

/** The renderer that dw handout runs, and the digest that says of which sources it is; no digest when one cannot be read. */
export function rendererProgram(dw: Dw): { file: string; sources: string; digest: string | undefined } {
  const sources = path.join(dw.paths.plugin, 'handout')
  const file = path.join(dw.paths.home, 'bin/HandoutRenderer')
  return { file, sources, digest: swiftSourcesDigest(sources, HANDOUT_SWIFTC_FLAGS) }
}

/** Where a build of the renderer that failed is explained. */
export const buildLog = (dw: Dw): string => path.join(dw.paths.home, 'handout-build.log')

/** The log of the last export that ran the renderer. */
export const handoutLog = (dw: Dw): string => path.join(dw.paths.home, 'handout.log')

/**
 * Copies the renderer of this version's sources to a file, building it first when it is missing or another version's;
 * false when it could not be built or copied (`buildLog` says why), or another export held the build for 120 s.
 *
 * Copied under the lock of the build: an export runs its own copy, never a renderer that another checkout's export put in
 * its place afterwards (issue 212). Called by dw handout.
 */
export async function copyRenderer(dw: Dw, to: string): Promise<boolean> {
  const { home } = dw.paths
  for (const folder of ['locks', 'bin']) mkdirSync(path.join(home, folder), { recursive: true })
  const lock = await holdLock(dw, path.join(home, 'locks/handout-build.lock'), { wait: 120, quiet: true })
  if (!lock) return false
  try {
    const { file, sources, digest } = rendererProgram(dw)
    if (digest === undefined || !isBuiltFrom(file, digest)) {
      dw.err('handout: building the renderer (once, a few seconds)…\n')
      const build = await buildSwift(dw, file, buildLog(dw), sources, HANDOUT_SWIFTC_FLAGS)
      if (build.kind !== 'built') return false
    }
    try {
      copyFileSync(file, to)
      return true
    } catch (error) {
      const why = `the renderer could not be copied to ${to} for this export: ${reasonOf(error)}\n`
      works(() => appendFileSync(buildLog(dw), why))
      return false
    }
  } finally {
    lock.release()
  }
}

/** What the renderer says of an export: `HostResult` of packages/handout/src/contract.ts, as far as `dw` reads it. */
export type RendererResult =
  | { ok: true; pages: number; diagrams: number; warnings: { page: number | undefined; message: string }[] }
  | { ok: false; diagnostics: { code: string; message: string }[]; log: string }

/** How the renderer ended. */
export interface Rendered {
  status: number
  /** Undefined when it ended without its line */
  result: RendererResult | undefined
}

/**
 * Runs the renderer on input.json. It adds its own lines to LOG, where its standard error goes too: what a crash says.
 *
 * A signal that ends `dw` does not end the renderer: it looks whether `dw` is there (`parentPid`), and then takes away what
 * it wrote beside the target and publishes nothing. Killed, it would leave that behind.
 *
 * Its line is its result. It lives on for a second after it (`windDownMs` in handout/main.swift), which nobody waits for: a
 * signal in that second would end `dw` before it says that the Handout is there. The line comes through also after a signal,
 * where `dw.run` gives nothing any more: `publish` waits for it once the Handout is in its place.
 */
export function render(dw: Dw, program: string, input: string, log: string): Promise<Rendered> {
  const builder = path.join(dw.paths.plugin, 'packages/handout/dist')
  const words = openSync(log, 'a')
  return new Promise((resolve) => {
    const onStdout = (said: string): void => {
      const result = resultOf(said)
      if (result) resolve({ status: 0, result })
    }
    const running = dw.run(program, [input, builder], { stderr: words, goesOn: true, onStdout })
    // The renderer has it open itself
    closeSync(words)
    // Without a line, how it ended is all there is to say
    void running.then(({ status, stdout }) => resolve({ status, result: resultOf(stdout) }))
  })
}

const listOf = (value: unknown): Record<string, unknown>[] =>
  Array.isArray(value) ? value.map(fieldsOf) : []

/** The renderer's line as a typed value; undefined for anything else on its standard output. */
function resultOf(line: string): RendererResult | undefined {
  let result: Record<string, unknown> = {}
  if (!works(() => (result = fieldsOf(JSON.parse(line)))) || result['v'] !== 1) return undefined
  if (result['ok'] !== true) {
    const diagnostics = listOf(result['diagnostics']).map(({ code, message }) => ({
      code: textOf(code),
      message: textOf(message),
    }))
    return { ok: false, diagnostics, log: textOf(result['log']) }
  }
  const warnings = listOf(result['warnings']).map(({ page, message }) => ({
    page: typeof page === 'number' ? page : undefined,
    message: textOf(message),
  }))
  return { ok: true, pages: Number(result['pages']), diagrams: Number(result['diagrams']), warnings }
}

/**
 * Makes the log of this export the one that `handoutLog` names; false when it cannot be written there.
 *
 * Each export writes a log of its own first, as two may run at the same time. A link there is replaced itself: what it
 * points to is never touched. The user alone can read it, as it quotes the pages.
 */
export function publishLog(dw: Dw, log: string): boolean {
  const file = handoutLog(dw)
  return works(() => {
    if (isLink(file)) remove(file)
    if (isFolder(file)) throw new Error(`${file} is a folder`)
    replaceFile(file, readFileSync(log), 0o600)
  })
}
