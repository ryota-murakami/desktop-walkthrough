import {
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync,
  utimesSync,
  writeFileSync,
} from 'node:fs'
import path from 'node:path'

import { match } from 'ts-pattern'

import type { Dw } from '../dw.ts'
import {
  firstLine,
  isFile,
  isFolder,
  isProgram,
  plainOrAbsent,
  readPlain,
  readText,
  readWord,
  reasonOf,
  remove,
  works,
} from '../os/files.ts'
import { holdLock } from '../os/lock.ts'
import { processField } from '../session/owner.ts'
import { hudAlive } from '../session/state.ts'
import { HUD_SWIFTC_FLAGS, infoFlags, swiftSourcesDigest } from './sources.ts'

/** Where this version's HUD is, or would be. */
export interface HudProgram {
  /** `<state>/bin/<first 12 characters of the digest>/StatusHUD`: each version has a folder of its own (issue 260) */
  file: string
  digest: string
}

/** Programs that started no HUD for this long go: Claude Code keeps an older version of the plugin as long. */
const UNUSED_MS = 14 * 24 * 60 * 60 * 1000

/** Where the HUD of this version's sources belongs; undefined when their digest cannot be taken. */
export function hudProgram(dw: Dw): HudProgram | undefined {
  const digest = swiftSourcesDigest(path.join(dw.paths.plugin, 'hud'), HUD_SWIFTC_FLAGS)
  if (digest === undefined) return undefined
  return { file: path.join(dw.paths.home, 'bin', digest.slice(0, 12), 'StatusHUD'), digest }
}

/**
 * Whether a program was built from the sources and flags of the digest.
 *
 * A file's time cannot tell two checkouts' sources apart (issue 178): `<program>.sources` has to be there, no older than
 * the program, and hold the digest.
 */
export function isBuiltFrom(program: string, digest: string): boolean {
  const sources = `${program}.sources`
  if (!isProgram(program) || !isFile(sources)) return false
  return statSync(program).mtimeMs <= statSync(sources).mtimeMs && firstLine(sources) === digest
}

/** This version's HUD when it is built. */
export function builtHud(dw: Dw): HudProgram | undefined {
  const program = hudProgram(dw)
  return program && isBuiltFrom(program.file, program.digest) ? program : undefined
}

/**
 * The digest of the program of the HUD that runs, from the line that its launch wrote into hud.sources; '' when none
 * runs or the line is another HUD's. Called before the Mirror's page is copied and before old programs go.
 */
export function runningHudDigest(dw: Dw): string {
  if (!hudAlive(dw)) return ''
  const found = readPlain(path.join(dw.paths.home, 'hud.sources'))
  if (found.kind !== 'read') return ''
  const [pid, digest = ''] = found.bytes.toString('utf8').split('\n', 1)[0]!.split(' ')
  return pid === readWord(path.join(dw.paths.home, 'hud.pid')) ? digest : ''
}

/**
 * A HUD program that is there now, for a caller that builds nothing in the middle of a demonstration: this version's, else
 * the one the HUD on screen runs, else this version's though a source changed while it was built. Undefined with none.
 *
 * Why the second: /reload-plugins brings a new `dw` and leaves the HUD and its program until dw go. The process itself says
 * which one: hud.sources has no line for a HUD whose source changed while it was built.
 */
export async function hudProgramThere(dw: Dw): Promise<string | undefined> {
  const own = hudProgram(dw)
  if (own && isBuiltFrom(own.file, own.digest)) return own.file
  const running = hudAlive(dw) ? await programOfRunningHud(dw) : undefined
  return running ?? (own && isProgram(own.file) ? own.file : undefined)
}

async function programOfRunningHud(dw: Dw): Promise<string | undefined> {
  const command = await processField(dw, 'command', readWord(path.join(dw.paths.home, 'hud.pid')))
  const bin = `${path.join(dw.paths.home, 'bin')}/`
  const [, name] = command.split(bin)
  if (name === undefined || !name.includes('StatusHUD')) return undefined
  const program = `${bin}${name.slice(0, name.indexOf('StatusHUD'))}StatusHUD`
  return isProgram(program) ? program : undefined
}

/**
 * Whether a HUD program knows a windowless mode such as `--windows-over`.
 *
 * One built before the mode would take the flag for no state folder and start a second HUD, so it is never run with it.
 */
export function knowsMode(program: string, mode: string): boolean {
  return works(() => {
    if (!readFileSync(program).includes(mode)) throw new Error('unknown mode')
  })
}

/** How `buildSwift` ended. */
export type SwiftBuild =
  | { kind: 'built' }
  /** The digest could not be taken before the build */
  | { kind: 'noDigest' }
  /** swiftc failed, or the program could not be put in place */
  | { kind: 'failed' }
  /** The digest could not be taken again after it */
  | { kind: 'noDigestAfter' }
  | { kind: 'digestNotWritten' }
  /** Something else than a plain file has the program's name */
  | { kind: 'notPlain' }

/**
 * Builds a program from a folder's *.swift, beside its digest. The log says why it did not.
 *
 * It is built under another name and renamed into place, so a build that is cut off leaves the program before it. The
 * digest is taken before swiftc reads the sources and again after: when they differ, a source changed meanwhile, no
 * digest is written, and the next look builds again. Called under the build lock of the program.
 */
export async function buildSwift(
  dw: Dw,
  program: string,
  log: string,
  folder: string,
  flags: readonly string[],
): Promise<SwiftBuild> {
  const sources = `${program}.sources`
  const part = `${program}.part.${process.pid}`
  const note = (text: string): void => void works(() => writeFileSync(log, text, { flag: 'a' }))
  works(() => writeFileSync(log, ''))
  if (!plainOrAbsent(program)) {
    works(() => remove(sources))
    note(`${program} is not a plain file: remove it, then build again\n`)
    return { kind: 'notPlain' }
  }
  const digest = swiftSourcesDigest(folder, flags)
  if (digest === undefined) {
    note(`the digest of ${folder}/*.swift could not be taken (md5)\n`)
    return { kind: 'noDigest' }
  }
  const forget = dw.onExit(() => remove(part))
  try {
    const files = readdirSync(folder).filter((name) => name.endsWith('.swift') && !name.startsWith('.'))
    const built = await dw.run(
      dw.tools.SWIFTC_BIN,
      [
        ...flags,
        ...infoFlags(folder),
        ...files.toSorted().map((name) => path.join(folder, name)),
        '-o',
        part,
      ],
      { stderr: 'pipe', stdout: 'inherit' },
    )
    note(built.stderr)
    if (built.status !== 0) {
      // Not there, or ended by a signal: nobody else says why
      const what = `${dw.tools.SWIFTC_BIN || 'swiftc'} ended with status ${built.status}`
      if (built.stderr === '') note(`${what}${built.status === 127 ? ': there is no such program' : ''}\n`)
      return { kind: 'failed' }
    }
    // The old digest goes first: no reader finds a digest beside a program it does not describe. One that stays is older
    // than the program, and its end is said below
    works(() => remove(sources))
    try {
      renameSync(part, program)
    } catch (error) {
      note(`${reasonOf(error)}: ${program} could not be put in place\n`)
      return { kind: 'failed' }
    }
  } finally {
    works(() => remove(part))
    forget()
  }
  const after = swiftSourcesDigest(folder, flags)
  if (after === undefined) {
    note(`the digest of ${folder}/*.swift could not be taken again after the build (md5)\n`)
    return { kind: 'noDigestAfter' }
  }
  if (after !== digest) return { kind: 'built' }
  if (works(() => writeFileSync(sources, `${digest}\n`))) return { kind: 'built' }
  note(`${sources} could not be written\n`)
  return { kind: 'digestNotWritten' }
}

/**
 * This version's HUD, built first when it is not there; undefined, with the reason said, when that fails.
 *
 * The lock and the log lie beside the program: another version's build, which a session start leaves in the background
 * for about 30 s, holds up no launch of this one, and a second `dw` that wants this program waits and takes it (issues
 * 209, 223). Called by dw build and dw go, by a launch, and by the commands that need one of the HUD's modes.
 */
export async function buildHud(dw: Dw): Promise<HudProgram | undefined> {
  const sources = path.join(dw.paths.plugin, 'hud')
  const failed = (what: string, fix: string): undefined => void dw.err(`dw: ${what}\nFix: ${fix}\n`)
  const program = hudProgram(dw)
  if (!program) {
    return failed(
      `the digest of ${sources}/*.swift could not be taken (md5)`,
      'check that the folder can be read, then run dw build again.',
    )
  }
  if (isBuiltFrom(program.file, program.digest)) return program
  const folder = path.dirname(program.file)
  const log = path.join(folder, 'build.log')
  // Before the wait for another dw's build: nothing else is printed until it ends
  dw.err("dw: this version's HUD is not built yet: building it first (about 30 s)\n")
  works(() => mkdirSync(path.join(dw.paths.home, 'bin'), { recursive: true }))
  // Dated under the lock of `tidyHudPrograms`: another version's cleaning then leaves this folder alone
  const tidy = await holdLock(dw, path.join(dw.paths.home, 'bin/.tidy-lock'))
  if (!tidy) return undefined
  const dated = works(() => {
    mkdirSync(folder, { recursive: true })
    utimesSync(folder, new Date(), new Date())
  })
  tidy.release()
  if (!dated) {
    return failed(
      `the folder of the HUD's program could not be made or dated: ${folder}`,
      'check its permissions and the space on the disk, then run dw build again.',
    )
  }
  const lock = await holdLock(dw, path.join(folder, 'build.lock'), { wait: 120 })
  if (!lock) return undefined
  try {
    if (isBuiltFrom(program.file, program.digest)) return program
    const build = await buildSwift(dw, program.file, log, sources, HUD_SWIFTC_FLAGS)
    return (
      match(build)
        .with({ kind: 'built' }, () => program)
        .with({ kind: 'noDigest' }, () =>
          failed(
            `the digest of ${sources}/*.swift could not be taken (md5)`,
            'check that the folder can be read, then run dw build again.',
          ),
        )
        .with({ kind: 'failed' }, () => {
          const lines = (readText(log) ?? '').split('\n')
          const why = lines.find((line) => line.includes('error:')) ?? lines[0] ?? ''
          if (why !== '') dw.err(`${why}\n`)
          return failed(`full log: ${log}`, 'correct the source and run dw build again.')
        })
        .with({ kind: 'noDigestAfter' }, () =>
          failed(
            `the HUD was built, but the digest of ${sources}/*.swift could not be taken again (md5)`,
            'check that the folder can be read, then run dw build again.',
          ),
        )
        .with({ kind: 'notPlain' }, () =>
          failed(`${program.file} is not a plain file`, 'remove it, then run dw build again.'),
        )
        // Without its digest the program would be built again by every command, about 30 s each
        .with({ kind: 'digestNotWritten' }, () =>
          failed(
            `the HUD was built, but ${program.file}.sources could not be written: every command would build it again`,
            'make that path a writable file, then run dw build again.',
          ),
        )
        .exhaustive()
    )
  } finally {
    lock.release()
  }
}

/**
 * Takes away the programs that started no HUD for 14 days. This version's stays, and so does that of the HUD that runs.
 *
 * Not while a launch holds build.lock, which may have found its program a moment ago, or while a build dates its folder.
 * Called by dw build.
 */
export async function tidyHudPrograms(dw: Dw): Promise<void> {
  const { home } = dw.paths
  const launch = await holdLock(dw, path.join(home, 'build.lock'), { wait: 0, quiet: true })
  if (!launch) return
  const tidy = await holdLock(dw, path.join(home, 'bin/.tidy-lock'), { wait: 0, quiet: true })
  try {
    const mine = tidy ? hudProgram(dw) : undefined
    if (!mine) return
    const kept = new Set([mine.digest.slice(0, 12), runningHudDigest(dw).slice(0, 12)])
    for (const name of readdirSync(path.join(home, 'bin'))) {
      const folder = path.join(home, 'bin', name)
      if (!/^[0-9a-f]{12}$/.test(name) || kept.has(name) || !isFolder(folder)) continue
      if (dw.now() - statSync(folder).mtimeMs > UNUSED_MS) rmSync(folder, { recursive: true, force: true })
    }
  } finally {
    tidy?.release()
    launch.release()
  }
}
