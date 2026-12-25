import { spawnSync } from 'node:child_process'
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'

import { onPath } from './gui/check.ts'
import { ending } from './gui/ending.ts'
import { complain, print, writeAll } from './gui/print.ts'
import { RULE_SOURCES } from './gui/rules.ts'
import { start, UsageError } from './lib/command.ts'
import { ROOT } from './lib/root.ts'
import { run } from './lib/run.ts'
import { cleaningUp, endedBySignals } from './lib/signals.ts'

const USAGE = `hud-unit — unit and render tests of the HUD's rules: the acting UI and the code preview.

The acting UI is the screen border and the acting label; the code preview's rules say which link
is a code link, when a preview shows and where it sits. The layouts' rules say where the Status bar
goes in Default Layout and how the other surfaces keep clear of it.

Why it exists: the HUD's Swift had no tests, and how the border falls off, when the label shows,
what it draws, and when and where a code preview opens are rules a check can read without a screen.
This script compiles the files that hold them (hud/ActingRules.swift, hud/BorderGlow.swift,
hud/ActingLabel.swift, hud/PopupFrame.swift, hud/CodePreviewRules.swift, hud/LayoutRules.swift,
hud/MirrorFocusRules.swift, hud/InputBoxRules.swift, hud/ModifierRelease.swift, hud/HIGRules.swift, hud/NavigationRules.swift, hud/NoteRules.swift, hud/EditorState.swift, hud/ScreenCheck.swift, hud/DimmingRules.swift, hud/EnterNextRules.swift, hud/ExplainRules.swift) with the tests in hud-tests/unit
and runs the result: the U tests call the plain functions, the V tests draw the label off screen.
It needs no screen and no permission, so it runs in CI and over ssh too.
scripts/hud-cases <id> says what a case covers.

Usage: scripts/hud-unit              one line per test as scripts/dw-check prints them, then a last
                                     line with the counts and the time taken. Exit 0 when every
                                     test passed, 1 otherwise (S1, no swiftc, and S2, a failed
                                     build, included), 2 for an unknown argument
       scripts/hud-unit --write-navigation   regenerate the eight tables of references/hud.md
       scripts/hud-unit -h | --help  this text
`

async function hudUnit(args: string[]): Promise<number> {
  // Every argument is read before anything runs
  const other = args.find((word) => word !== '--write-navigation')
  if (other !== undefined) {
    throw new UsageError(`unknown argument: ${other} (it takes --write-navigation; -h prints this text)`)
  }
  // The tests' last line counts the time from here, the build included
  const started = Math.floor(Date.now() / 1000)
  // S1: the compiler
  if (onPath('swiftc') === undefined) {
    print(
      '  ✗ S1 swiftc: not found, expected the Swift compiler; install the Xcode Command Line Tools: xcode-select --install',
    )
    print('hud-unit: 1 of 1 failed in 0.0 s')
    return 1
  }
  // S2: the build, in a scratch folder that goes with the run
  const scratch = mkdtempSync(path.join(tmpdir(), 'tmp.'))
  return cleaningUp(
    () => rmSync(scratch, { recursive: true, force: true }),
    () => buildAndRun(path.join(scratch, 'hud-unit'), started, args.length > 0),
  )
}

/** Compiles the rules with their tests, then runs them, or has them write the Navigation tables. Gives the exit status. */
async function buildAndRun(program: string, started: number, writesTables: boolean): Promise<number> {
  const tests = ['hud-tests/support', 'hud-tests/unit'].flatMap((folder) =>
    readdirSync(path.join(ROOT, folder))
      .filter((name) => name.endsWith('.swift'))
      .map((name) => `${folder}/${name}`),
  )
  const flags = ['-wmo', '-swift-version', '5']
  const build = await run('swiftc', [...flags, ...RULE_SOURCES, ...tests, '-o', program], {
    cwd: ROOT,
    stdout: 'inherit',
    stderr: 'pipe',
  })
  if (build.status !== 0) {
    print("  ✗ S2 build: swiftc failed, expected the tests to compile; the compiler's errors follow")
    writeAll(1, build.stderr)
    print(`hud-unit: 1 of 1 failed in ${Math.floor(Date.now() / 1000) - started}.0 s`)
    return 1
  }
  if (writesTables) return writeNavigation(program)
  const { status } = await run(program, [], {
    cwd: ROOT,
    stdout: 'inherit',
    env: { ...process.env, HUD_CHECK_STARTED: String(started) },
  })
  return status
}

/** Puts the tables that the rules make in place of the generated part of references/hud.md (U456 compares the two). */
function writeNavigation(program: string): number {
  const { status, stdout } = spawnSync(program, ['--navigation-tables'], {
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'inherit'],
  })
  if (status !== 0) return 1
  const file = path.join(ROOT, 'references/hud.md')
  const text = readFileSync(file, 'utf8')
  const generated = /<!-- navigation: generated -->.*?<!-- \/navigation -->/s
  // A marker that is missing is an edit by hand to fix first
  if (!generated.test(text)) {
    complain('navigation markers missing')
    return 1
  }
  writeFileSync(
    file,
    text.replace(generated, () => stdout.trimEnd()),
  )
  return 0
}

await start({ name: 'hud-unit', usage: USAGE, run: ending(endedBySignals(hudUnit)) })
