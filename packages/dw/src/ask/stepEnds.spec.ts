import path from 'node:path'

import { expect, onTestFinished, test } from 'vitest'

import { showsNotes } from '../note/testing.ts'
import { existsInGroup, isAlive } from '../os/process.ts'
import { signalGroup } from '../os/run.ts'
import { isMarked, leaveMark, namesIn, showThreePages, twoPageRecord } from '../testing/panel.ts'
import { eventually, type Scratch, type StartOptions } from '../testing/scratch.ts'
import {
  arm,
  type Asking,
  cardWalkthrough,
  press,
  programInPlaceOfStep,
  received,
  stepIs,
  stepOf,
} from './testing.ts'

/** A step that runs: its wait, and the process group that the marker names. */
interface RunningStep extends Asking {
  group: number
}

const NOTE = ['note', 'one; two']

/** A step that does not hear TERM and runs until it is KILLed. */
const DEAF = `trap '' TERM
echo "$$" > "$DW_HOME/step"
while :; do /bin/sleep 0.05; done`

/** Arms STEP, presses 次へ, and waits until the stand-in has written its file `step`. What is left goes with the test. */
async function running(scratch: Scratch, step = NOTE, options: StartOptions = {}): Promise<RunningStep> {
  const armed = await arm(scratch, step, options)
  press(scratch, armed.card)
  await eventually(() => scratch.read('step'))
  const group = Number(await eventually(() => scratch.read('bridge/acting')))
  onTestFinished(() => {
    signalGroup(group, 'SIGKILL')
    if (isAlive(armed.pid)) process.kill(armed.pid, 'SIGKILL')
  })
  return { ...armed, group }
}

/** 15 s bound the wait for an end that does not come, and measure no speed (issue 222). */
const isGone = (group: number): Promise<true> => eventually(() => !existsInGroup(group), 15_000)

/** The two ends of a wait: Stop, which the wait hears, and KILL, after which it runs nothing. */
const ENDS: ((scratch: Scratch, wait: RunningStep) => unknown)[] = [
  (scratch) => scratch.write('bridge/stop', 'on\n'),
  (_scratch, { pid }) => process.kill(pid, 'SIGKILL'),
]

// Value: protects=issues 172 and 197: a step never outlives its wait: KILL lets the wait run no clean-up of its own
//   fails_when=the step goes on, through a wait for an IDE, a lock or its input, and writes after its wait is gone
//   no_claim=a request that an IDE got before, and how soon the group ends
test('a step (a Note, a page or a Pause) whose wait was ended by KILL while it runs ends with its process group, and writes nothing', async () => {
  // Arrange
  const waits = await Promise.all(
    (['note', 'explain', 'pause'] as const).map(async (kind) => {
      const { scratch } = cardWalkthrough()
      stepIs(scratch, 'echo "$$" > "$DW_HOME/step"\n/bin/sleep 10\ntouch "$DW_HOME/published"')
      return { scratch, wait: await running(scratch, stepOf(scratch, kind)) }
    }),
  )
  expect(waits.map(({ wait }) => existsInGroup(wait.group) && isAlive(wait.pid))).toEqual([true, true, true])
  // Act
  for (const { wait } of waits) process.kill(wait.pid, 'SIGKILL')
  await Promise.all(waits.map(({ wait }) => isGone(wait.group)))
  // Assert: no process of the step is left to write
  expect(waits.map(({ scratch }) => scratch.read('published'))).toEqual([undefined, undefined, undefined])
})

// Value: protects=a signal that ends dw (Claude Code ends a background task) leaves no step, no waiter and no marker behind
//   fails_when=the clean-up ends the step and the wait goes on beside it: it says more, or starts another step
test('a wait that TERM ends takes its step, its line of ask-waiter and the marker with it, and says nothing more', async () => {
  // Arrange
  const { scratch } = cardWalkthrough()
  stepIs(scratch, DEAF)
  const wait = await running(scratch)
  const said = wait.output()
  // Act
  process.kill(wait.pid, 'SIGTERM')
  const { status, output } = await wait.done
  // Assert
  expect([status, output]).toEqual([143, said])
  await isGone(wait.group)
  expect([scratch.read('ask-waiter'), scratch.read('bridge/acting')]).toEqual([undefined, undefined])
})

/** Runs first in every program of Node that a dw starts, of this test alone. */
function beforeNode(scratch: Scratch, code: string): Record<string, string> {
  const file = scratch.writeAt(path.join(scratch.folder, 'before.cjs'), code)
  return { NODE_OPTIONS: `--require=${file}` }
}

// Value: protects=issue 172: a wait that KILL ends as it starts its step, before the watcher could look, starts none
//   fails_when=the watcher takes the parent it finds for the wait: that is launchd by then, which never goes
//   seam=the watcher ends its wait by KILL and goes on once launchd is its parent; the bash dw has a watcher in Perl
test('a step whose wait was ended by KILL as it started the step does not run', async () => {
  // Arrange
  const { scratch } = cardWalkthrough()
  stepIs(scratch)
  scratch.program(
    'perl',
    `if [ "$1" = -MPOSIX ]; then
  kill -KILL "$PPID"
  until [ "$(ps -o ppid= -p $$ | tr -d ' ')" = 1 ]; do sleep 0.01; done
  echo $$ > "$DW_HOME/watcher"
fi
exec /usr/bin/perl "$@"`,
  )
  const env = beforeNode(
    scratch,
    `if (process.argv.includes('--watch-prepared-step')) {
  process.kill(process.ppid, 'SIGKILL')
  const nap = new Int32Array(new SharedArrayBuffer(4))
  while (process.ppid !== 1) Atomics.wait(nap, 0, 0, 10)
  require('node:fs').writeFileSync(process.env.DW_HOME + '/watcher', String(process.pid))
}`,
  )
  const { card, done } = await arm(scratch, NOTE, { env })
  // Act
  press(scratch, card)
  const { status } = await done
  const watcher = Number(await eventually(() => scratch.read('watcher')))
  await eventually(() => !isAlive(watcher), 15_000)
  // Assert
  expect(status).toBe(137)
  expect(received(scratch)).toBeUndefined()
})

/**
 * A step in Perl that does not hear TERM. From the TERM on it stops its watcher for 60 ms of every 65 ms, so that a wait of
 * 5 ms ends 60 ms late, and counts these turns before the watcher runs in them.
 */
const KEEPS_WATCHER_LATE = `#!/usr/bin/perl
use Time::HiRes qw(sleep);
my ($watcher, $termed, $cycles) = (getppid(), 0, 0);
END { kill('CONT', $watcher) }
$SIG{TERM} = sub { $termed = 1 };
sub note { open(my $f, '>', "$ENV{DW_HOME}/$_[0]") or die $!; print $f $_[1]; close $f }
note('step', $$);
sleep 0.01 until $termed;
while (1) {
  kill('STOP', $watcher);
  sleep 0.06;
  note('cycles', ++$cycles);
  kill('CONT', $watcher);
  sleep 0.005;
}
`

// Value: protects=issue 172: the KILL comes 100 ms after the TERM by a clock, also while the watcher's timers fire late
//   fails_when=the watcher counts twenty waits of 5 ms: the step then runs on for ten turns or more
//   seam=the count is asserted, not a time: on a loaded Mac the stand-in's own timers fire late too
//   no_claim=the 100 ms themselves: a clock of up to about 320 ms ends the group within 5 turns too
test("a step that ignores TERM after its wait's KILL is ended with its group within 5 of the stand-in's 65 ms cycles, also while the watcher's timers fire late", async () => {
  // Arrange
  const { scratch } = cardWalkthrough()
  programInPlaceOfStep(scratch, KEEPS_WATCHER_LATE)
  const { pid, group } = await running(scratch)
  // Act
  process.kill(pid, 'SIGKILL')
  await isGone(group)
  // Assert
  expect(Number(scratch.read('cycles') ?? 0)).toBeLessThanOrEqual(5)
})

/** Sets the clock of every program of the test back an hour at each look: Node's, and at the second one Perl's of the bash dw. */
function clockSetBack(scratch: Scratch): Record<string, string> {
  scratch.writeAt(
    path.join(scratch.folder, 'ClockBack.pm'),
    `package ClockBack;
use Time::HiRes ();
my $reads = 0;
sub import { no warnings 'redefine'; *main::time = sub { my $now = Time::HiRes::time(); return $reads++ ? $now - 3600 : $now } }
1;
`,
  )
  const node = beforeNode(
    scratch,
    `const now = Date.now
let looks = 0
Date.now = () => now() - 3_600_000 * looks++`,
  )
  return { ...node, PERL5LIB: scratch.folder, PERL5OPT: '-MClockBack' }
}

// Value: protects=issue 172: the 100 ms before the KILL go by a clock that a change of the time does not move
//   fails_when=the wall clock is read: set back, the step runs on until it has caught up; no_claim=a clock that goes forward
test("a step that ignores TERM is ended with its group after Stop and after its wait's KILL, with the wall clock set back an hour", async () => {
  // Arrange
  const waits = await Promise.all(
    ENDS.map(async (end) => {
      const { scratch } = cardWalkthrough()
      stepIs(scratch, DEAF)
      return { scratch, end, wait: await running(scratch, NOTE, { env: clockSetBack(scratch) }) }
    }),
  )
  // Act
  for (const { scratch, end, wait } of waits) end(scratch, wait)
  // Assert
  for (const { wait } of waits) {
    await isGone(wait.group)
    await eventually(() => !isAlive(wait.pid), 15_000)
  }
})

/** A walkthrough whose prepared Note is the real one: it has a code link, so dw asks gh, which runs BODY. */
function noteAsksGh(body: string): { scratch: Scratch; step: string[] } {
  const { scratch, hud } = cardWalkthrough()
  showsNotes(scratch, hud)
  scratch.program('gh', body)
  const link = `https://github.com/acme/lib/blob/${'a'.repeat(40)}/src/a.ts#L1`
  return { scratch, step: ['note', `[a.ts](${link})`, '--no-anchor'] }
}

// Value: protects=issue 193: a program with a time limit (git and gh for the Code previews) goes with the step that runs it,
//   whose group gets KILL 100 ms after its TERM, dw among it
//   fails_when=the program has a process group of its own there: nothing is left that ends it
test("a command that code_limited runs inside a prepared step ends with the step, after Stop and after the wait's KILL, also when it ignores TERM", async () => {
  // Arrange
  const waits = await Promise.all(
    ENDS.map(async (end) => {
      const { scratch, step } = noteAsksGh(DEAF)
      return { scratch, end, wait: await running(scratch, step) }
    }),
  )
  const commands = waits.map(({ scratch }) => Number(scratch.read('step')))
  expect(commands.map(isAlive)).toEqual([true, true])
  // Act
  for (const { scratch, end, wait } of waits) end(scratch, wait)
  // Assert
  expect(await eventually(() => !commands.some(isAlive), 15_000)).toBe(true)
})

/** A step whose gh passes its limit of 1 s, with a child that CHILD starts. Gives the wait's status and the child. */
async function ghPastItsLimit(child: string): Promise<{ status: number; child: number; output: string }> {
  const { scratch, step } = noteAsksGh(`${child} &\necho $! > "$DW_HOME/step"\nwait`)
  const { done } = await running(scratch, step, { env: { DW_CODE_WAIT: '1' } })
  const pid = Number(scratch.read('step'))
  expect(isAlive(pid)).toBe(true)
  const { status, output } = await done
  return { status, child: pid, output }
}

// Value: protects=issue 193: a program that passes its limit inside a step goes with what it started
//   fails_when=the program alone is ended: its child runs on after the step and its wait, and nothing ends it
//   no_claim=a helper that a program leaves when it ends in time
test("a command that code_limited's own limit ends inside a prepared step goes with the child it started, before the step ends", async () => {
  // Act
  const { status, child, output } = await ghPastItsLimit('/bin/sleep 30')
  // Assert
  expect(status).toBe(0)
  expect(output).toContain('GitHub did not answer')
  expect(await eventually(() => !isAlive(child))).toBe(true)
})

// Value: protects=issue 193: a child that does not hear the TERM gets the KILL, also once the program that started it ended
//   fails_when=what the program started is looked up anew at the KILL: launchd is the child's parent by then
test("a child that ignores TERM goes 2 s after code_limited's own limit inside a prepared step, also once the command that started it has ended", async () => {
  // Act
  const { status, child } = await ghPastItsLimit(`( trap '' TERM; exec /bin/sleep 30 )`)
  // Assert
  expect(status).toBe(0)
  expect(await eventually(() => !isAlive(child))).toBe(true)
})

// Value: protects=issue 80: a page that was ended between the panel and the Record goes into the Record when its wait ends it
//   fails_when=no kind saves it, a Note does too, or it is saved without the explainer's lock, beside a dw explain
//   no_claim=what the save does (record/pending.spec.ts)
test("a prepared page or Pause that the wait ended by force has its unsaved page saved under the explainer's lock, a Note has none", async () => {
  // Arrange: page 3 of the panel is not in the Record, as a dw explain that was ended left it
  const endedByStop = async (kind: 'note' | 'explain' | 'pause', isLocked = false): Promise<unknown[]> => {
    const { scratch } = cardWalkthrough()
    const record = twoPageRecord(scratch)
    showThreePages(scratch)
    leaveMark(scratch, record)
    stepIs(scratch, DEAF)
    const wait = await running(scratch, stepOf(scratch, kind), { env: { DW_LOCK_WAIT: '0' } })
    if (isLocked) scratch.hold('explain/.dw-lock')
    // Act
    scratch.write('bridge/stop', 'on\n')
    const { status } = await wait.done
    const saved = namesIn(path.join(record, 'pages')).filter((name) => name.startsWith('03-'))
    return [kind, status, saved, isMarked(scratch)]
  }
  const ends = [
    await endedByStop('explain'),
    await endedByStop('pause'),
    await endedByStop('note'),
    await endedByStop('explain', true),
  ]
  // Assert: with the lock held by another dw the mark stays, and that dw saves the page
  expect(ends).toEqual([
    ['explain', 130, ['03-三枚目.md'], false],
    ['pause', 130, ['03-三枚目.md'], false],
    ['note', 130, [], true],
    ['explain', 130, [], true],
  ])
})
