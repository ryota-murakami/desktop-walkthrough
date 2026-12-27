import { chmodSync, cpSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
import path from 'node:path'

import { describe, expect, test } from 'vitest'

import { ROOT } from '../lib/root.ts'
import { describeAtTheScreen, linesIn, runScript, startProgram } from '../testing/scripts.ts'
import { copyOfScripts, program, runIn, tree, write } from '../testing/tree.ts'
import { atTheScreen } from './check.ts'
import { RULE_SOURCES } from './rules.ts'
import { judge, type Measured } from './typingBench.ts'

/** The Swift of a folder of hud-tests/, all of it. */
const swiftOf = (folder: string): string =>
  readdirSync(path.join(ROOT, folder))
    .filter((name) => name.endsWith('.swift'))
    .map((name) => readFileSync(path.join(ROOT, folder, name), 'utf8'))
    .join('\n')

const again = (label: string, runs: string): string =>
  `hud-typing-bench: measured again (${label}), median/95th percentile in ms: ${runs} within both limits`

/** What a check leaves whose build failed. */
const failed = (name: string, what: string) => ({
  status: 1,
  first: `  ✗ S2 build: swiftc failed, expected ${what} to compile; the compiler's errors follow`,
  shows: true,
  last: expect.stringMatching(new RegExp(`^${name}: 1 of 1 failed in [0-9]+\\.0 s$`)) as string,
})

describe.runIf(process.platform === 'darwin')('the GUI checks', () => {
  // Value: protects=issue 255: CI's two jobs run the two parts of the acting check: a --part that is none of them, or one
  //   beside --phase, ends with 2 before anything is built, and every phase of hud-tests/acting stands once in the two parts
  //   fails_when=a matrix of another size (--part 1/3) runs a part and leaves the rest out unseen, or a new phase stands in
  //   no part, so that its cases never run anywhere; no_claim=that a part passes on a HUD of its own (CI runs both)
  test('hud-acting-check refuses a --part that is not 1/2 or 2/2 and one beside --phase, and each phase stands in one of the two parts', () => {
    // Arrange
    const root = copyOfScripts()
    const asked = [
      '--part 3/2',
      '--part 0/2',
      '--part 1/3',
      '--part 1',
      '--part',
      '--part 1/2 --phase navigation',
      '--phase navigation --part 2/2',
    ]
    // Act
    const refused = asked.map((args) => {
      const { status, stdout, stderr } = runIn(root, 'scripts/hud-acting-check', args.split(' '))
      return [status, stdout, stderr.startsWith('hud-acting-check: --part ')]
    })
    const written = [...swiftOf('hud-tests/acting').matchAll(/func (phase[A-Za-z0-9]+)\(/g)]
      .map(([, name]) => name!)
      .filter((name) => name !== 'phaseNavigation')
    const wiring = readFileSync(path.join(ROOT, 'hud-tests/acting/Wiring.swift'), 'utf8')
    const parts = /private var parts: [\s\S]*?\n {4}\}\n/.exec(wiring)?.[0].replaceAll(/\/\/.*/g, '') ?? ''
    const run = [...parts.matchAll(/phase[A-Z][A-Za-z0-9]*/g)].map(([name]) => name)
    // Assert
    expect(refused).toEqual(asked.map(() => [2, '', true]))
    expect(written.length).toBeGreaterThan(0)
    expect(run.toSorted()).toEqual(written.toSorted())
  })

  // Value: protects=issue 320: the playback of a real Claude's answers is never run without them
  //   fails_when=--phase side without its file, or with one that is not there, builds a HUD and measures nothing
  test('hud-acting-check --phase side and places without their file or folder stop with exit 2 before anything is built', () => {
    // Arrange
    const root = copyOfScripts()
    // Act
    const asked = ['side', 'side --pieces', 'side --pieces no-such-file', 'places', 'places --in']
    const refused = asked.map((args) => {
      const { status, stderr } = runIn(root, 'scripts/hud-acting-check', ['--phase', ...args.split(' ')])
      return [status, stderr.split('\n')[0]]
    })
    // Assert
    const side = 'hud-acting-check: --phase side takes --pieces <file> right behind it'
    const places = 'hud-acting-check: --phase places takes --in <folder> right behind it'
    expect(refused).toEqual([side, side, side, places, places].map((why) => [2, why]))
  })

  // Value: protects=an option of scripts/hud-typing-bench that takes a value and comes without one stops the bench with exit
  //   2 and the option's name on standard error; a relative --tree names a folder of the caller's
  //   fails_when=a CI job with a mistyped call hangs or measures something else; --tree is looked up beside the script, and
  //   the bench measures another checkout or refuses a good one; or a --tree that cannot be entered is taken for none, and
  //   the bench measures its own checkout without a word
  //   no_claim=that the bench measures anything (that needs a screen session: CI's HUD job runs it)
  test("an option of scripts/hud-typing-bench without its value stops the bench with exit 2, named on standard error, and a relative --tree is the caller's folder", () => {
    // Arrange
    const root = copyOfScripts({ 'caller/empty/.kept': '', 'caller/closed/.kept': '' })
    const caller = path.join(root, 'caller')
    const bench = (...args: string[]) => {
      const { status, stderr } = runIn(caller, `${root}/scripts/hud-typing-bench`, args)
      return [status, stderr.split('\n')[0]]
    }
    chmodSync(path.join(caller, 'closed'), 0o000)
    // Act and assert
    for (const option of ['--tree', '--keys', '--load', '--box', '--rows', '--shape', '--typing']) {
      expect(bench(option)).toEqual([2, `hud-typing-bench: ${option} takes a value`])
    }
    expect(bench('--tree', 'empty')).toEqual([
      1,
      `hud-typing-bench: ${caller}/empty has no hud/ or no packages/mirror/dist/index.html`,
    ])
    expect(bench('--tree', 'nowhere')).toEqual([1, 'hud-typing-bench: --tree nowhere is no folder'])
    expect(bench('--tree', 'closed')).toEqual([1, 'hud-typing-bench: --tree closed cannot be entered'])
  })

  // Value: protects=a build that fails says so first in its S2 line, shows the compiler's errors, ends on its counts line and
  //   exits 1
  //   fails_when=the S2 branch loses its counts line, prints the log after it or stops exiting 1, so a broken build ends on a
  //   compiler line or passes in scripts/check
  //   seam=copies of the scripts beside a hud folder whose one file is not Swift. Away from the screen hud-preview-check says
  //   "not checked" before it builds: there the test holds it to that line and exit 3
  //   no_claim=S1 (no swiftc) and the HUD's own compiler errors
  test("a failed build of hud-unit, hud-acting-check or hud-preview-check says so first, shows the compiler's errors, ends on its counts line and exits 1", async () => {
    // Arrange
    const root = copyOfScripts({
      ...Object.fromEntries(RULE_SOURCES.map((file) => [file, ''])),
      'hud/ActingRules.swift': 'this is not Swift\n',
      'hud-tests/support/Report.swift': '',
      'hud-tests/unit/main.swift': '',
      'hud-tests/acting/main.swift': '',
      'hud-tests/preview/main.swift': '',
    })
    const env = { HUD_LIBRARY: '', DW_GUI_LOCK_FILE: path.join(root, 'gui.lock') }
    const run = async (name: string, ...args: string[]) => {
      const { status, output } = await startProgram(`${root}/scripts/${name}`, args, { env, cwd: root }).ended
      const lines = output.trimEnd().split('\n')
      return {
        status,
        first: lines[0],
        shows: /ActingRules\.swift:1:[0-9]+: error/.test(output),
        last: lines.at(-1),
      }
    }
    // Act
    const unit = await run('hud-unit')
    const acting = await run('hud-acting-check', '--no-screen')
    const preview = await run('hud-preview-check')
    // Assert
    expect(unit).toEqual(failed('hud-unit', 'the tests'))
    expect(acting).toEqual(failed('hud-acting-check', 'the HUD and the check'))
    if (atTheScreen()) expect(preview).toEqual(failed('hud-preview-check', 'the HUD and the check'))
    else expect([preview.status, preview.last]).toEqual([3, expect.stringContaining('not checked: N2, ')])
  }, 60_000)

  // Value: protects=hud-unit exits 1 when one of its tests fails, names that test with what it found and expected, and ends
  //   on its counts line
  //   fails_when=the test program's status is lost on its way out of the script, so a failing U or V test passes
  //   scripts/check and CI
  //   seam=the real rules and a test program of two tests, one of which fails; no_claim=the real U and V tests
  test('a failed unit test ends hud-unit with exit 1: the test named with what it found and expected, the counts line last', async () => {
    // Arrange
    const root = copyOfScripts()
    mkdirSync(path.join(root, 'hud'))
    for (const file of RULE_SOURCES) cpSync(path.join(ROOT, file), path.join(root, file))
    cpSync(path.join(ROOT, 'hud-tests/support'), path.join(root, 'hud-tests/support'), { recursive: true })
    write(root, {
      'hud-tests/unit/main.swift': `import Foundation

let report = TestReport(script: "hud-unit")
report.test("X1", "a test that holds") { expect in
    expect.equal(1 + 1, 2, "one and one")
}
report.test("X2", "a test that fails") { expect in
    expect.equal(1 + 1, 3, "one and one")
}
exit(report.finish())
`,
    })
    // Act
    const { status, output } = await startProgram(`${root}/scripts/hud-unit`, [], { cwd: root }).ended
    // Assert
    expect(status).toBe(1)
    expect(output).toMatch(/^ {2}✓ X1 a test that holds$/m)
    expect(output).toMatch(/^ {2}✗ X2 a test that fails: one and one: 2, expected 3$/m)
    expect(output.trimEnd().split('\n').at(-1)).toMatch(/^hud-unit: 1 of 2 failed in [0-9]+\.[0-9] s$/)
  }, 60_000)
})

describeAtTheScreen('scripts/hud-typing-bench', () => {
  // Value: protects=the limits of scripts/hud-typing-bench --check, which CI holds the Input box to: an idle row whose times
  //   alone are over (median 50 ms, 95th percentile 100 ms) is measured again, up to three times in all, and passes with the
  //   first run within both limits, each run judged by its own pair of numbers; a row that lost a key fails at once and is
  //   not measured again
  //   fails_when=a busy runner fails the row (issue 276: 95th percentiles of 177, 48 and 211 ms, the median at its usual
  //   11), three slow runs pass (also when the median of one run and the 95th percentile of another would be within the
  //   limits), or a lost key is excused by a second run
  //   seam=a swiftc that "builds" a program printing rows from a list, one a call, in the format of the real program's
  //   rows; the script's own guards (the console's user, no HUD running) are the real ones
  //   no_claim=what the real program measures (CI's HUD job and the VM run it)
  test('hud-typing-bench --check measures an idle row over its time limit again and passes it with the first of three runs within both limits, and never measures a row with a lost key again', async () => {
    // Arrange
    const root = tree()
    program(root, 'row', [
      '#!/bin/bash',
      'while [ $# -gt 0 ]; do [ "$1" != --label ] || label="$2"; shift; done',
      `echo row >> "$BENCH_ROWS.run"`,
      `read -r median p95 lost <<< "$(sed -n "$(grep -c '' "$BENCH_ROWS.run")p" "$BENCH_ROWS")"`,
      String.raw`printf '%s\tbox=native\tkeys=30\tmedian=%s ms\tp95=%s ms\tworst=99 ms\tlost=%s\ttext=ok\ttranscript=1 KB in 1 Rows\n' "$label" "$median" "$p95" "$lost"`,
    ])
    program(root, 'bin/swiftc', [
      '#!/bin/bash',
      'if [ "$1" = --version ]; then echo "a stand-in for swiftc"; exit 0; fi',
      'while [ "$1" != -o ]; do shift; done',
      `cp "${root}/row" "$2"`,
    ])
    /** The bench on a list of rows (median, 95th percentile, lost keys): its lines but the first, and how many rows ran. */
    const bench = async (name: string, ...rows: string[]) => {
      const list = path.join(root, name)
      writeFileSync(list, rows.map((row) => `${row}\n`).join(''))
      const { status, output } = await runScript(
        'hud-typing-bench',
        ['--keys', '30', '--check', '--idle-only'],
        {
          env: {
            PATH: `${root}/bin:${process.env['PATH']}`,
            HUD_LIBRARY: '',
            BENCH_ROWS: list,
            DW_HOME: path.join(root, 'no-hud'),
            DW_GUI_LOCK_FILE: path.join(root, 'gui.lock'),
          },
        },
      )
      const own = output.split('\n').filter((line) => /^hud-typing-bench: (?!tree )/.test(line))
      return { status, ran: linesIn(`${list}.run`).length, own }
    }
    const idle = 'Input box, idle'
    const rewritten = 'Input box, Transcript rewritten 4 times a second'
    const over = `hud-typing-bench: over the limit of an idle row (${idle}):`
    // Act and assert: each row over its limit, then within both
    expect(await bench('noisy', '11 177 0', '11 48 0', '10 103 0', '10 217 0', '8 65 0')).toEqual({
      status: 0,
      ran: 5,
      own: [again(idle, '11/177 11/48: the last run'), again(rewritten, '10/103 10/217 8/65: the last run')],
    })
    expect(await bench('slow', '13 127 0', '13 140 0', '13 131 0', '13 27 0')).toEqual({
      status: 1,
      ran: 4,
      own: [
        again(idle, '13/127 13/140 13/131: no run'),
        `${over} 3 of 3 runs over a limit (the first: p95=127>100)`,
      ],
    })
    expect(await bench('lost', '13 20 1', '13 27 0')).toEqual({ status: 1, ran: 2, own: [`${over} lost=1`] })
    expect(await bench('median', '60 70 0', '55 70 0', '52 70 0', '13 27 0')).toEqual({
      status: 1,
      ran: 4,
      own: [
        again(idle, '60/70 55/70 52/70: no run'),
        `${over} 3 of 3 runs over a limit (the first: median=60>50)`,
      ],
    })
    expect(await bench('lost-again', '13 127 0', '13 20 1', '13 27 0')).toEqual({
      status: 1,
      ran: 3,
      own: [`${over} lost=1`],
    })
    // The best median (40) and the best 95th percentile (90), taken from two runs, would be within both
    expect(await bench('pairs', '40 150 0', '60 90 0', '45 180 0', '13 27 0')).toEqual({
      status: 1,
      ran: 4,
      own: [
        again(idle, '40/150 60/90 45/180: no run'),
        `${over} 3 of 3 runs over a limit (the first: p95=150>100)`,
      ],
    })
  })
})

const within: Measured = { median: 12, p95: 40, lost: 0, textIsRight: true }

// Value: protects=a run of the typing bench whose line cannot be read counts for nothing, in the first run and in a second
//   fails_when=a program that prints another line passes for one within its limits
//   why_new=the stand-in of the test above always prints whole lines
test('a row of the typing bench whose times cannot be read is over its limit', async () => {
  // Arrange
  const unread: Measured = { median: undefined, p95: undefined, lost: undefined, textIsRight: false }
  // Act
  const first = await judge(unread, () => Promise.resolve(within))
  const second = await judge({ ...within, p95: 120 }, () => Promise.resolve({ ...within, p95: undefined }))
  // Assert
  expect(first).toEqual({ runs: ['undefined/undefined'], within: false, over: ' lost=unread text' })
  expect(second).toEqual({ runs: [], within: false, over: ' times=unread' })
})
