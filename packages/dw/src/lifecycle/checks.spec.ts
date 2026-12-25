import { spawn } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'
import path from 'node:path'

import { expect, onTestFinished, test } from 'vitest'

import { isAlive, signalAll } from '../os/process.ts'
import { toolNames } from '../os/tools.ts'
import { timingLines } from '../session/timing.ts'
import { eventually, makeScratch, type Scratch } from '../testing/scratch.ts'
import { debuggerProgram, readyToStart } from '../testing/walkthrough.ts'
import { checksReport } from './checks.ts'

/** A Mac on which a walkthrough can start and whose IDE answers at once. */
function ready(): Scratch {
  const scratch = makeScratch()
  readyToStart(scratch)
  debuggerProgram(scratch, 'echo "• PhpStorm debugger: not reachable"')
  return scratch
}

/** The report of the checks behind a dw go. */
async function reportOf(scratch: Scratch, env: Record<string, string> = {}): Promise<string[]> {
  const { status, output } = await scratch.start(['go', 'checked'], { env }).done
  if (status !== 0) throw new Error(output)
  const report = await eventually(() => scratch.read('go-report'), 50_000)
  return report.trimEnd().split('\n')
}

const NOT_NATIVE = '✗ agent-desktop is the Node launcher: its postinstall did not run'
const IDE = '• PhpStorm debugger: not reachable'

/** Perl for a program that does not hear TERM. */
const DEAF = "'IGNORE'"
/** Shell text of a program that never answers. It notes its pid in the state folder. */
const hangs = (name: string, onTerm = DEAF): string =>
  `exec perl -e 'my $name = shift; open(my $f, ">", "$name.part"); print $f $$; close $f; rename "$name.part", "$name.pid"; $SIG{TERM} = ${onTerm}; sleep 1 while 1' "$DW_HOME/${name}"`

/** The program that hangs. It goes with the test, also when dw did not end it. */
async function pidOf(scratch: Scratch, name: string): Promise<number> {
  const pid = Number(await eventually(() => scratch.read(`${name}.pid`), 20_000))
  onTestFinished(() => signalAll([pid], 'SIGKILL'))
  return pid
}

const nextSays = async (scratch: Scratch): Promise<string> => (await scratch.dw('effort')).stderr

// Value: protects=issue 80: dw timing counts a command from its dw.in to its own dw.out
//   fails_when=the checks write a dw.out as they end: it closes whichever command runs then; no_claim=what the checks find
test('the checks behind dw go write their report and no dw.out of their own', async () => {
  // Arrange
  const scratch = ready()
  // Act
  const report = await reportOf(scratch)
  // Assert
  expect(report).toEqual(['windows: 0', IDE, NOT_NATIVE])
  const marks = timingLines(scratch.at('timing')).filter(({ event }) => /^dw\.(?:in|out)$/.test(event))
  expect(marks.map(({ event }) => event)).toEqual(['dw.in', 'dw.out'])
})

// Value: protects=issue 171: a check that hangs is ended with what it started, and the agent hears of it once
//   fails_when=the checks have no limit (the agent reads "when ready" and nothing after it), or a program that does not hear
//   TERM stays; seam=an agent-desktop that hangs in the doctor and in the window list, and a process of the test beside it
//   no_claim=how a real agent-desktop hangs
test('a check behind dw go that does not finish within its limit is ended with what it started, named in go-report and warned about once', async () => {
  // Arrange
  const scratch = ready()
  scratch.program(
    'agent-desktop',
    `case "$1" in
  permissions) ${hangs('permissions')} ;;
  list-windows) ${hangs('windows')} ;;
  session) echo '{"data":{"session_id":"run-1-1-1"}}' ;;
  *) echo '{"ok":true}' ;;
esac`,
  )
  const beside = spawn('/bin/sleep', ['60'], { stdio: 'ignore' })
  onTestFinished(() => void beside.kill('SIGKILL'))
  // Act
  const reporting = reportOf(scratch, { DW_GO_CHECK_LIMIT: '4' })
  const hanging = await Promise.all([pidOf(scratch, 'permissions'), pidOf(scratch, 'windows')])
  const report = await reporting
  const [said, again] = [await nextSays(scratch), await nextSays(scratch)]
  // Assert
  expect(report).toEqual([
    '✗ the window list did not finish within 4 s',
    IDE,
    '✗ dw doctor did not finish within 4 s',
  ])
  expect(said).toBe(
    '⚠ from dw go: ✗ the window list did not finish within 4 s. Fix: run dw doctor.\n⚠ from dw go: ✗ dw doctor did not finish within 4 s. Fix: run dw doctor.\n',
  )
  expect(again).toBe('')
  expect(hanging.map(isAlive)).toEqual([false, false])
  expect(isAlive(beside.pid!)).toBe(true)
}, 60_000)

// Value: protects=issue 171: the limit dw go has is 15 s, and the TERM reaches the program that hangs, before any KILL
//   fails_when=what the check printed stands in for its line, the TERM goes to a shell alone, or the limit is another one
//   no_claim=how a real IDE check hangs
test('an IDE check behind dw go that does not finish within 15 s is ended through its process group, named in go-report and warned about once', async () => {
  // Arrange: a shell stays between the check and the program
  const scratch = ready()
  const onTerm = 'sub { open(my $f, ">", "$name.term"); exit 0 }'
  debuggerProgram(scratch, `( ${hangs('ide', onTerm)} ); echo '${IDE}'`)
  const began = Date.now()
  // Act
  const reporting = reportOf(scratch)
  const hanging = await pidOf(scratch, 'ide')
  const report = await reporting
  const took = Date.now() - began
  const [said, again] = [await nextSays(scratch), await nextSays(scratch)]
  // Assert
  expect(report).toEqual(['windows: 0', '✗ the IDE check did not finish within 15 s', NOT_NATIVE])
  expect(took).toBeGreaterThanOrEqual(15_000)
  expect(said).toBe(
    `⚠ from dw go: ✗ the IDE check did not finish within 15 s. Fix: run dw doctor.\n⚠ from dw go: ${NOT_NATIVE}. Fix: run dw doctor.\n`,
  )
  expect([again, scratch.read('ide.term'), isAlive(hanging)]).toEqual(['', '', false])
}, 90_000)

// Value: protects=issue 171: the plugin list has a limit of its own inside the doctor, and goes with the checks' limit too
//   fails_when=it leads a process group that the end of the checks does not reach, and runs on after dw go
//   no_claim=how a real plugin list hangs
test('a plugin list behind dw go that ignores TERM is ended at the limit, though dw doctor runs it in a process group of its own', async () => {
  // Arrange
  const scratch = ready()
  scratch.program('claude', hangs('plugins'))
  // Act
  const reporting = reportOf(scratch, { DW_GO_CHECK_LIMIT: '4' })
  const hanging = await pidOf(scratch, 'plugins')
  const report = await reporting
  // Assert
  expect(report).toEqual(['windows: 0', IDE, '✗ dw doctor did not finish within 4 s'])
  expect(isAlive(hanging)).toBe(false)
}, 60_000)

/** The report's lines when only the doctor has something to say. */
const doctorSays = (status: number, output: string): string[] =>
  checksReport(
    { doctor: { status, output }, windows: { status: 0, output: 'w-1\n' }, ide: { status: 0, output: '' } },
    15,
  )

// Value: protects=issue 171: a doctor that stopped early says so, and one that passed says nothing
//   fails_when=its status is dropped (a program missing from scripts/tools says nothing), a ✓ line it printed before counts as
//   the reason, or every dw go warns of status 0
//   seam=a program that goes while dw go starts; checksReport for the ends that cannot be made from outside
test('the checks behind dw go warn of a dw doctor that exits non-zero without a ✗ line, with its status and its dw: line, or its status alone, and say nothing of one that passed', async () => {
  // Arrange: every program of scripts/tools has a stand-in, and one goes as the session of agent-desktop starts
  const scratch = ready()
  const zed = path.join(scratch.bin, 'zed')
  scratch.program('zed', 'exit 0')
  const everyTool = toolNames(path.join(scratch.plugin, 'scripts/tools'))
  scratch.env['DW_TOOLS'] = scratch.writeAt(
    path.join(scratch.folder, 'tools'),
    [
      ...everyTool.map((name) => `${name}="/usr/bin/true"\n`),
      readFileSync(path.join(scratch.plugin, 'scripts/test-tools'), 'utf8'),
      `ZED_BIN="${zed}"\n`,
    ].join(''),
  )
  scratch.program(
    'agent-desktop',
    `case "$1 $2" in "session start") rm '${zed}' ;; esac; echo '{"ok":true,"data":[]}'`,
  )
  // Act
  const missing = await reportOf(scratch)
  const stopped = doctorSays(
    127,
    '✓ agent-desktop native binary (0.1.0)\n✓ clipboard helper\nline 8003: gone\n',
  )
  const passed = doctorSays(
    0,
    '✓ permission accessibility: granted\n• node 22 or newer missing: no dw debug\n',
  )
  const failed = doctorSays(1, '✗ clipboard helper unavailable (same postinstall fix)\n')
  // Assert
  expect(missing).toEqual([
    'windows: 0',
    IDE,
    `✗ dw doctor exited with status 3: dw: missing ${zed} (ZED_BIN in scripts/tools)`,
  ])
  expect(existsSync(scratch.at('go-notice'))).toBe(true)
  expect(stopped).toEqual(['windows: 1', '✗ dw doctor exited with status 127'])
  expect(passed).toEqual(['windows: 1'])
  expect(failed).toEqual(['windows: 1', '✗ clipboard helper unavailable (same postinstall fix)'])
})
