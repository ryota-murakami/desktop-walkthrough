import { ending } from './gui/ending.ts'
import { buildHudProgram, PROGRAMS, type ProgramName } from './gui/library.ts'
import { complain, print, writeAll } from './gui/print.ts'
import { start, UsageError } from './lib/command.ts'
import { endedBySignals } from './lib/signals.ts'

const USAGE = `hud-library — build the program of a GUI check: the HUD as a library, and the check's own sources against it.

Why it exists: five checks (the acting, preview, preview pointer and Mirror pointer checks and the typing bench) each
compiled the whole HUD again with their own sources, 90 to 190 s a time on GitHub's runner (issue 255). This script
compiles every hud/*.swift but hud/main.swift once, as the module StatusHUD (a static library), with the flags dw
builds the HUD with (HUD_SWIFTC_FLAGS in packages/dw/src/hud/sources.ts). A check's sources say \`@testable import StatusHUD\` and compile
in a few seconds, unoptimised. Those checks call it.

Usage: scripts/hud-library -o <program> [--tree <checkout>] <name>
         <name>             what to build: acting, preview, preview-pointer, mirror-pointer or typing-bench, the program
                            of that check (hud-tests/<name>); or StatusHUD, the HUD itself as dw builds it: all of
                            hud/*.swift in one program, and no library
         -o <program>       the file to write
         --tree <checkout>  the HUD of this checkout (default: the one of this script), with this script's flags
       scripts/hud-library --keep <name>...
                            build each of them at the same time into HUD_LIBRARY and write no file: a job of CI builds
                            all it needs in one step, and its checks then find it there
       scripts/hud-library -h | --help   this text

Without HUD_LIBRARY everything but the program goes when the call ends.
HUD_LIBRARY=<folder> keeps what is built there for the next call: the library, StatusHUD and every program, each in a
folder named after the digest of all it is built from (the names and contents of the sources, the flags, the compiler's
version). So a changed source, flag or compiler means another one, never an old one, and one in use is never written.
Calls that need the same one at the same time build it once.

Exit: 0 built; 1 the build failed (the compiler's errors are on standard error); 2 a wrong argument
`

/** What the arguments of scripts/hud-library ask for: one program into a file, or several into `HUD_LIBRARY`. */
type Asked =
  | { kind: 'program'; name: ProgramName; program: string; tree: string | undefined }
  | { kind: 'keep'; names: ProgramName[] }

function hudLibrary(args: string[]): Promise<number> {
  const asked = read(args)
  switch (asked.kind) {
    case 'program':
      return buildOne(asked)
    case 'keep':
      return keepAll(asked.names)
    default:
      return asked satisfies never
  }
}

function read(args: string[]): Asked {
  const names: ProgramName[] = []
  const files = new Map<string, string>()
  let keep = false
  for (let at = 0; at < args.length; at++) {
    const word = args[at]!
    if (word === '-o' || word === '--tree') {
      const value = args[++at]
      if (value === undefined) throw new UsageError(`${word} takes a value`)
      files.set(word, value)
    } else if (word === '--keep') keep = true
    else {
      const name = PROGRAMS.find((one) => one === word)
      if (name === undefined) throw new UsageError(`unknown argument: ${word}`)
      names.push(name)
    }
  }
  const [name] = names
  if (name === undefined) throw new UsageError('no name: say what to build')
  if (keep) {
    if (files.size > 0) throw new UsageError('--keep takes names alone')
    if (!process.env['HUD_LIBRARY']) {
      throw new UsageError('--keep wants HUD_LIBRARY=<folder>, where it keeps what it builds')
    }
    return { kind: 'keep', names }
  }
  const program = files.get('-o')
  if (!program) throw new UsageError('-o <program> is missing')
  if (names.length > 1) throw new UsageError(`one name at a time without --keep: ${names.join(' ')}`)
  return { kind: 'program', name, program, tree: files.get('--tree') || undefined }
}

async function buildOne({ name, program, tree }: Extract<Asked, { kind: 'program' }>): Promise<number> {
  const built = await buildHudProgram({
    name,
    program,
    ...(tree === undefined ? {} : { tree }),
    say: (text) => writeAll(2, text),
  })
  return built ? 0 : 1
}

/** Builds each of them at the same time into `HUD_LIBRARY`. What each said comes in one piece, so that no two mix. */
async function keepAll(names: readonly ProgramName[]): Promise<number> {
  const began = Date.now()
  const builds = await Promise.all(
    names.map(async (name) => {
      let said = ''
      const built = await buildHudProgram({ name, say: (text) => (said += text) })
      if (built) said += `${name}: ready after ${Math.floor((Date.now() - began) / 1000)} s\n`
      return { name, built, said }
    }),
  )
  for (const { name, built, said } of builds) {
    if (said !== '') print(said.trimEnd())
    if (!built) complain(`hud-library: ${name} did not build`)
  }
  return builds.every(({ built }) => built) ? 0 : 1
}

await start({ name: 'hud-library', usage: USAGE, run: ending(endedBySignals(hudLibrary)) })
