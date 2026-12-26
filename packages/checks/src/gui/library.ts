import { createHash } from 'node:crypto'
import {
  closeSync,
  constants,
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  openSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'

import { HUD_SWIFTC_FLAGS, infoFlags, swiftSourcesDigest } from '../../../dw/src/hud/sources.ts'
import { errorCode } from '../../../dw/src/os/files.ts'
import { ROOT } from '../lib/root.ts'
import { run } from '../lib/run.ts'
import { cleaningUp, unlessEnded } from '../lib/signals.ts'

/** What `buildHudProgram` builds: the program of a GUI check (hud-tests/<name>), or StatusHUD, the HUD as dw builds it. */
export const PROGRAMS = [
  'acting',
  'preview',
  'preview-pointer',
  'mirror-pointer',
  'typing-bench',
  'StatusHUD',
] as const
export type ProgramName = (typeof PROGRAMS)[number]

/** What to build. */
export interface HudBuild {
  name: ProgramName
  /** The file to write; none for one that only has to lie in `HUD_LIBRARY`. */
  program?: string
  /** The checkout whose HUD it is; this one when left out. The flags and the check's sources are this one's always. */
  tree?: string
  /** Gets what the compiler prints and why the build failed. */
  say: (text: string) => void
}

/** `open(2)` takes the file's advisory lock with this flag on macOS, the lock `flock(2)` takes. */
const O_EXLOCK = 0x20

const LIBRARY_FLAGS = [
  ...HUD_SWIFTC_FLAGS,
  '-enable-testing',
  '-parse-as-library',
  '-module-name',
  'StatusHUD',
]

/** Why a build stopped, in the words of scripts/hud-library. Thrown by the steps of `buildHudProgram`. */
class Stopped extends Error {}

/**
 * Builds the program of a GUI check: the HUD as a library, and the check's own sources against it. False, with the reason
 * said, when that fails.
 *
 * Why the library: five checks each compiled the whole HUD again with their own sources, 90 to 190 s a time on GitHub's
 * runner (issue 255). Every hud/*.swift but hud/main.swift is compiled once, as the module StatusHUD, with the flags dw
 * builds the HUD with. A check's sources say `@testable import StatusHUD` and compile in a few seconds, unoptimised.
 *
 * `HUD_LIBRARY` names a folder that keeps what is built, each in a folder named after the digest of all it is built from
 * (the names and contents of the sources, the flags, the compiler's version): a changed source, flag or compiler means
 * another one, never an old one, and one in use is never written. Without it everything but the program goes at the end.
 */
export async function buildHudProgram(build: HudBuild): Promise<boolean> {
  const kept = process.env['HUD_LIBRARY']
  if (kept) return buildInto(kept, build)
  const store = mkdtempSync(path.join(tmpdir(), 'tmp.'))
  return cleaningUp(
    () => rmSync(store, { recursive: true, force: true }),
    () => buildInto(store, build),
  )
}

async function buildInto(store: string, build: HudBuild): Promise<boolean> {
  try {
    const built = await makeProgram(build, store)
    if (build.program !== undefined) copyFileSync(path.join(built, 'program'), build.program)
    return true
  } catch (error) {
    if (!(error instanceof Error)) throw error
    if (error.message !== '') build.say(`hud-library: ${error.message}\n`)
    return false
  }
}

/** Has the program in the store, and gives its folder. */
async function makeProgram({ name, tree, say }: HudBuild, store: string): Promise<string> {
  const hud = path.join(tree ?? ROOT, 'hud')
  const version = await run('swiftc', ['--version'], { stderr: 'ignore' })
  const compiler = version.stdout.trimEnd()
  if (compiler === '') throw new Stopped('swiftc --version says nothing')
  if (name === 'StatusHUD') {
    return keptOrMade(store, {
      what: name,
      digest: () => swiftSourcesDigest(hud, [...HUD_SWIFTC_FLAGS, compiler]),
      make: (folder) =>
        swiftc(
          [...HUD_SWIFTC_FLAGS, ...infoFlags(hud), ...swiftFiles(hud), '-o', path.join(folder, 'program')],
          say,
        ),
    })
  }
  const library = await keptOrMade(store, {
    what: 'library',
    digest: () => swiftSourcesDigest(hud, [...LIBRARY_FLAGS, compiler]),
    make: (folder) => {
      const sources = swiftFiles(hud).filter((file) => path.basename(file) !== 'main.swift')
      const module = ['-emit-module', '-emit-module-path', path.join(folder, 'StatusHUD.swiftmodule')]
      const archive = path.join(folder, 'libStatusHUD.a')
      return swiftc([...LIBRARY_FLAGS, ...module, '-emit-library', '-static', ...sources, '-o', archive], say)
    },
  })
  const sources = checkSources(name)
  // A HUD from before issue 98 has no Input box of its own (--tree)
  const conditions =
    name === 'typing-bench' && existsSync(path.join(hud, 'InputBox.swift')) ? ['-D', 'NATIVE_INPUT_BOX'] : []
  // Unoptimised (the last flag of the two counts): the HUD a check looks at is the optimised library
  const flags = [...HUD_SWIFTC_FLAGS, '-Onone', ...conditions, '-module-name', 'Check']
  return keptOrMade(store, {
    what: name,
    // The library's own folder is named after its digest, so a program is one of that library's
    digest: () =>
      md5([path.basename(library), ...flags, ...sources.map((file) => md5(readFileSync(file)))].join('\n')),
    make: (folder) =>
      swiftc(
        [
          ...flags,
          '-I',
          library,
          ...sources,
          path.join(library, 'libStatusHUD.a'),
          '-o',
          path.join(folder, 'program'),
        ],
        say,
      ),
  })
}

/** The check's own sources. */
function checkSources(name: Exclude<ProgramName, 'StatusHUD'>): string[] {
  const tests = path.join(ROOT, 'hud-tests')
  const own = swiftFiles(path.join(tests, name))
  switch (name) {
    case 'acting':
    case 'preview':
      return [...swiftFiles(path.join(tests, 'support')), ...own]
    case 'preview-pointer':
    case 'mirror-pointer':
      return [path.join(tests, 'support/Report.swift'), ...own]
    case 'typing-bench':
      return [path.join(tests, 'mirror-pointer/Driver.swift'), ...own]
    default:
      return name satisfies never
  }
}

/**
 * Has a folder of the store, `<what>-<digest>`, and gives its path: the one that is there, or one built now.
 *
 * It is built in a folder beside its place and renamed, so that what is there is whole. One call at a time builds it (the
 * kernel's lock on a file, which ends with its holder), and the others wait and take it.
 */
async function keptOrMade(
  store: string,
  wanted: {
    what: string
    digest: () => string | undefined
    make: (folder: string) => Promise<void>
  },
): Promise<string> {
  const digest = digestOf(wanted.digest)
  if (digest === undefined) {
    throw new Stopped(`the digest of what ${wanted.what} is built from could not be taken`)
  }
  const place = path.join(store, `${wanted.what}-${digest}`)
  if (existsSync(place)) return place
  mkdirSync(store, { recursive: true })
  const lock = await takeLock(`${place}.lock`)
  const part = `${place}.part`
  try {
    if (existsSync(place)) return place
    // Under the lock nobody else has this folder: what a killed build left there goes first
    rmSync(part, { recursive: true, force: true })
    mkdirSync(part)
    await wanted.make(part)
    // Under this digest it would be taken for what the sources held before
    if (digestOf(wanted.digest) !== digest) {
      throw new Stopped(`a source of ${wanted.what} changed while it was built: run it again`)
    }
    renameSync(part, place)
    return place
  } finally {
    rmSync(part, { recursive: true, force: true })
    closeSync(lock)
  }
}

/** A digest; undefined when a source cannot be read. */
function digestOf(digest: () => string | undefined): string | undefined {
  try {
    return digest()
  } catch {
    return undefined
  }
}

/** Waits for the file's lock, as long as another call builds under it. */
async function takeLock(file: string): Promise<number> {
  while (true) {
    try {
      return openSync(file, constants.O_RDWR | constants.O_CREAT | constants.O_NONBLOCK | O_EXLOCK, 0o666)
    } catch (error) {
      if (errorCode(error) !== 'EAGAIN') throw new Stopped(`the lock ${file} could not be taken`)
      await unlessEnded(() => sleep(50))
    }
  }
}

/** Runs swiftc. What it prints is said; when it fails, that is all there is to say. */
async function swiftc(args: readonly string[], say: (text: string) => void): Promise<void> {
  const { status, stdout, stderr } = await run('swiftc', args, { stderr: 'pipe' })
  say(stdout + stderr)
  if (status !== 0) throw new Stopped('')
}

/** The Swift files of a folder; none when it is not there. */
function swiftFiles(folder: string): string[] {
  if (!existsSync(folder)) return []
  return readdirSync(folder)
    .filter((name) => name.endsWith('.swift') && !name.startsWith('.'))
    .toSorted()
    .map((name) => path.join(folder, name))
}

const md5 = (bytes: string | Uint8Array): string => createHash('md5').update(bytes).digest('hex')
