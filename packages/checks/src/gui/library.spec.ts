import { existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import path from 'node:path'

import { describe, expect, test } from 'vitest'

import { linesIn, startProgram } from '../testing/scripts.ts'
import { copyOfScripts, program, write } from '../testing/tree.ts'

/**
 * A checkout of a test's own with two HUD sources, and a compiler that writes into a library what it was made of (its
 * version, the optimisation flag, the sources) and into a program the check's own source and what stands in the library it
 * is linked against. So a program tells what it holds. `builds` has a line for each library that was built.
 */
function checkout() {
  const root = copyOfScripts({
    'hud/HUD.swift': 'first\n',
    'hud/main.swift': 'the entry point\n',
    'hud-tests/support/Report.swift': '',
    'hud-tests/acting/main.swift': 'check 1\n',
    version: 'compiler 1\n',
  })
  const at = (name: string): string => path.join(root, name)
  program(root, 'bin/swiftc', [
    '#!/bin/bash',
    `cd "$(dirname "$0")/.." || exit 1`,
    'if [ "$1" = --version ]; then cat version; exit 0; fi',
    'out=""; level=""; sources=""; library=""; check=""',
    'while [ $# -gt 0 ]; do',
    '  case "$1" in',
    '    -o) out="$2"; shift ;;',
    '    -emit-module-path) echo module > "$2"; shift ;;',
    '    -O*) level="$1" ;;',
    '    *.a) library="$1" ;;',
    '    */hud/*.swift) sources="$sources ${1##*/}=$(cat "$1")" ;;',
    '    */hud-tests/acting/main.swift|*/hud-tests/preview/main.swift) check=$(cat "$1") ;;',
    '  esac',
    '  shift',
    'done',
    'if [ "$check" = "does not compile" ]; then echo "main.swift:1:1: error: a check that is broken" >&2; exit 1; fi',
    'if [ -n "$library" ]; then echo "$check $level against: $(cat "$library")" > "$out"; exit; fi',
    'echo build >> builds',
    '[ ! -e slow ] || sleep 1',
    'if [ -e broken ]; then echo "HUD.swift:1:1: error: broken" >&2; exit 1; fi',
    'if [ -e killed ]; then kill -KILL "$PPID"; exit 1; fi',
    'echo "$(cat version) $level$sources" > "$out"',
  ])
  const run = async (args: readonly string[], library = '') => {
    const env = { PATH: `${root}/bin:${process.env['PATH']}`, HUD_LIBRARY: library }
    return startProgram(at('scripts/hud-library'), args, { env, cwd: root }).ended
  }
  /** Builds the acting check's program with the library kept in `kept`: its status and output, and what it holds. */
  const build = async (name = 'program') => {
    rmSync(at(name), { force: true })
    const { status, output } = await run(['-o', at(name), 'acting'], at('kept'))
    const holds = existsSync(at(name)) ? readFileSync(at(name), 'utf8').trim() : 'no program'
    return { status, output, holds }
  }
  return {
    root,
    at,
    run,
    build,
    change: (files: Record<string, string>) => write(root, files),
    builds: () => linesIn(at('builds')).length,
  }
}

describe.runIf(process.platform === 'darwin')('scripts/hud-library', () => {
  // Value: protects=issue 255: a GUI check runs on the HUD of this checkout: a library kept in HUD_LIBRARY is used again
  //   while hud/*.swift, dw's flags and the compiler are the same, and another one is built when any of the three changed
  //   fails_when=the digest leaves one of them out, so a check passes on the HUD of an earlier commit, or it never matches,
  //   so every check builds the HUD again; a program kept there is taken after the check's own source changed; the HUD of a
  //   check is not built with dw's -O, or the check's own sources are
  //   seam=a compiler of the test's own; no_claim=what the real compiler builds (CI's HUD jobs run it)
  test("scripts/hud-library builds the HUD once for the checks that share HUD_LIBRARY, again when a source, a flag or the compiler changed, and the check's program again when its own source did", async () => {
    // Arrange
    const { at, build, builds, change } = checkout()
    const flags = 'packages/dw/src/hud/sources.ts'
    const built = async () => `${(await build()).holds} | ${builds()}`
    // Act and assert
    expect(await built()).toBe('check 1 -Onone against: compiler 1 -O HUD.swift=first | 1')
    expect(await built()).toBe('check 1 -Onone against: compiler 1 -O HUD.swift=first | 1')
    change({ 'hud/HUD.swift': 'second\n' })
    expect(await built()).toBe('check 1 -Onone against: compiler 1 -O HUD.swift=second | 2')
    change({ [flags]: readFileSync(at(flags), 'utf8').replace("'-O'", "'-Osize'") })
    expect(await built()).toBe('check 1 -Onone against: compiler 1 -Osize HUD.swift=second | 3')
    change({ version: 'compiler 2\n' })
    expect(await built()).toBe('check 1 -Onone against: compiler 2 -Osize HUD.swift=second | 4')
    change({ 'hud-tests/acting/main.swift': 'check 2\n' })
    expect(await built()).toBe('check 2 -Onone against: compiler 2 -Osize HUD.swift=second | 4')
  })

  // Value: protects=issue 255: a build of the HUD that fails ends the check's build with 1 and the compiler's error, with no
  //   program from the library of an earlier source, and neither it nor a build that was killed leaves anything that the
  //   next call takes for a library or trips over
  //   fails_when=the call goes on with a library that is there, half of one stays under the name of the new source, or the
  //   folder a killed build left stops every later call
  //   no_claim=the lines each check prints then (build.spec.ts)
  test("a HUD that does not compile ends scripts/hud-library with 1 and the compiler's error, never with a program on an older library, and the next call builds it, also after a build that was killed", async () => {
    // Arrange
    const { at, build, builds, change } = checkout()
    await build()
    change({ 'hud/HUD.swift': 'second\n', broken: '' })
    // Act
    const broken = await build()
    rmSync(at('broken'))
    change({ killed: '' })
    const killed = await build()
    rmSync(at('killed'))
    const mended = await build()
    // Assert
    expect(broken).toEqual({ status: 1, output: 'HUD.swift:1:1: error: broken\n', holds: 'no program' })
    expect([killed.status, killed.holds]).toEqual([137, 'no program'])
    expect(mended).toEqual({
      status: 0,
      output: '',
      holds: 'check 1 -Onone against: compiler 1 -O HUD.swift=second',
    })
    expect(builds()).toBe(4)
  })

  // Value: protects=issue 255: --tree, with which the typing bench measures another version, takes the HUD of that checkout
  //   with the check of this one; what hud-library cannot build (a name there is not, --keep with no folder to keep in, two
  //   names for one file) ends with 2, says why, and builds nothing
  //   fails_when=the bench measures this checkout under the other one's name, or a typo in the workflow builds nothing and
  //   the job goes on; no_claim=that an older HUD builds
  test('scripts/hud-library --tree builds a check on the HUD of another checkout, and what it cannot build ends with 2 and says why', async () => {
    // Arrange
    const { at, run, builds, change } = checkout()
    change({ 'other/hud/HUD.swift': 'of the other checkout\n' })
    const refused = {
      '--keep actng': 'hud-library: unknown argument: actng',
      '--keep acting': 'hud-library: --keep wants HUD_LIBRARY=<folder>, where it keeps what it builds',
      '-o two acting preview': 'hud-library: one name at a time without --keep: acting preview',
      '-o none': 'hud-library: no name: say what to build',
      acting: 'hud-library: -o <program> is missing',
    }
    // Act
    const ofTree = await run(['-o', at('of-tree'), '--tree', at('other'), 'acting'])
    const said = await Promise.all(
      Object.keys(refused).map(async (args) => {
        const { status, output } = await run(args.split(' '))
        return [status, output.split('\n')[0]]
      }),
    )
    // Assert
    expect(ofTree).toEqual({ status: 0, output: '' })
    expect(readFileSync(at('of-tree'), 'utf8')).toBe(
      'check 1 -Onone against: compiler 1 -O HUD.swift=of the other checkout\n',
    )
    expect(said).toEqual(Object.values(refused).map((line) => [2, line]))
    expect(builds()).toBe(1)
    expect(existsSync(at('two'))).toBe(false)
  })

  // Value: protects=issue 255: --keep, with which CI builds what a job runs, ends with 1 when one of the programs does not
  //   build, names it with the compiler's error, and still builds the others
  //   fails_when=the status of a build beside others is lost: CI runs the preview checks' programs nowhere, so one that no
  //   longer compiles would be green; no_claim=how long it takes
  test('scripts/hud-library --keep ends with 1 and names the program that does not build, and with 0 when all do', async () => {
    // Arrange
    const { at, run, change } = checkout()
    change({ 'hud-tests/preview/main.swift': 'does not compile\n' })
    const keep = async () => {
      const { status, output } = await run(['--keep', 'acting', 'preview'], at('kept'))
      return [status, output.replaceAll(/ after [0-9]+ s$/gm, '')]
    }
    // Act
    const one = await keep()
    writeFileSync(at('hud-tests/preview/main.swift'), 'check 1\n')
    const all = await keep()
    // Assert
    expect(one).toEqual([
      1,
      'acting: ready\nmain.swift:1:1: error: a check that is broken\nhud-library: preview did not build\n',
    ])
    expect(all).toEqual([0, 'acting: ready\npreview: ready\n'])
  })

  // Value: protects=issue 255: two checks that need one library at the same time build it once, and both get it whole
  //   fails_when=the lock goes: both build into the folder, and one reads what the other is writing
  //   seam=a compiler that takes 1 s for a library; no_claim=two real builds
  test('two builds that need one library of the HUD at the same time make it once', async () => {
    // Arrange
    const { build, builds, change } = checkout()
    change({ slow: '' })
    // Act
    const both = await Promise.all([build('left'), build('right')])
    // Assert
    const whole = {
      status: 0,
      output: '',
      holds: 'check 1 -Onone against: compiler 1 -O HUD.swift=first',
    }
    expect(both).toEqual([whole, whole])
    expect(builds()).toBe(1)
  })
})
