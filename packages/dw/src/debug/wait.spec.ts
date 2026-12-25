import { expect, test } from 'vitest'

import { contained } from '../exit.ts'
import { DebugWalkthrough, NO_IDE } from './testing.ts'
import { waitForPause } from './wait.ts'

const PAUSED = 'paused s a.ts:3 submit(), a.ts:3\n'

/** The number and the line of the Pause on record. */
const pauseOf = (debugging: DebugWalkthrough): [number, number] | null => {
  const pause = debugging.sessions()['s']!.pause
  return pause && [pause.n, pause.line]
}

// Value: protects=issue 50: a wait that ran out is no failure; fails_when=it ends with 0 or 1
//   no_claim=how long a real IDE's WAIT_FOR_PAUSE holds
test('dw debug wait says running and exits 75 while no session has paused', async () => {
  // Arrange
  const debugging = await DebugWalkthrough.attached()
  // Act
  const { status, output } = await debugging.debug('wait', '--timeout', '1')
  // Assert
  expect([status, output]).toEqual([75, 'running s\n'])
})

// Value: protects=issue 50: a Pause is said with its place relative to the project, and counted once
//   fails_when=a second wait on the same Pause counts it again, or the next Pause keeps the number
test('dw debug wait prints the Pause and numbers it once: 1, the same again, and 2 after a resume', async () => {
  // Arrange
  const debugging = await DebugWalkthrough.attached()
  debugging.pauses()
  // Act
  const first = await debugging.debug('wait')
  const counted = debugging.state('counter')
  const again = await debugging.debug('wait')
  const countedAgain = debugging.state('counter')
  await debugging.succeeds('resume', 's')
  debugging.pauses()
  const next = await debugging.debug('wait', 's')
  // Assert
  expect([first, again, next].map(({ status, output }) => [status, output])).toEqual([
    [0, PAUSED],
    [0, PAUSED],
    [0, PAUSED],
  ])
  expect([counted, countedAgain]).toMatchObject([{ pauses: 1 }, { pauses: 1 }])
  expect(pauseOf(debugging)).toEqual([2, 3])
})

// Value: protects=a Pause is numbered anew once the user resumed in the IDE: a session that is seen running forgets its Pause,
//   and one at another line than the recorded one is new
//   fails_when=the journal repeats `停止 1`, and the Hold limit counts from a Pause that is over
test('dw debug wait numbers a new Pause after a Resume in the IDE: seen running in between, or stopped at another line', async () => {
  // Arrange
  const debugging = await DebugWalkthrough.paused()
  // Act: the user resumes, dw looks while the program runs, and it stops at the same line again
  debugging.runsOn()
  const running = await debugging.debug('wait', '--timeout', '0')
  const whileRunning = pauseOf(debugging)
  debugging.pauses()
  await debugging.succeeds('wait')
  const sameLine = pauseOf(debugging)
  // Resumed once more, it stops at another line before dw has looked
  debugging.pauses('sess-1', { line: 4 })
  const another = await debugging.debug('wait')
  // Assert
  expect([running.status, running.output, whileRunning]).toEqual([75, 'running s\n', null])
  expect(sameLine).toEqual([2, 3])
  expect([another.status, another.output]).toEqual([0, 'paused s a.ts:4 submit(), a.ts:4\n'])
  expect(pauseOf(debugging)).toEqual([3, 4])
})

// Value: protects=one closed IDE does not fail the wait for the other sessions
//   fails_when=every dw debug wait and resume --wait fails although another session is about to pause
//   seam=a record whose IDE is at a port where nothing listens; no_claim=an IDE that hangs
test('dw debug wait without names passes over a session whose IDE does not answer, and a wait that names it fails', async () => {
  // Arrange
  const debugging = await DebugWalkthrough.attached()
  debugging.editSession('gone', { ...debugging.sessions()['s'], endpoint: NO_IDE, sessionId: 'sess-9' })
  debugging.pauses()
  // Act
  const unnamed = await debugging.debug('wait')
  const named = await debugging.debug('wait', 'gone')
  // Assert
  expect([unnamed.status, unnamed.stdout, unnamed.stderr]).toEqual([
    0,
    PAUSED,
    'debug wait: gone is not waited on: its IDE does not answer\n',
  ])
  expect(named.status).toBe(1)
  expect(named.stderr).toMatch(/^dw: DEBUG_IDE /)
})

// Value: protects=the seconds are read as decimal, the IDE is asked to wait only when there is time to wait, and a session that
//   has ended is said: at once when it is named, without names only when none runs
//   fails_when=`--timeout 08` ends in a shell error, `--timeout 0` sends a wait of 0 ms, which an IDE may read as no limit, or
//   the agent waits for a session that has ended
test('dw debug wait reads 08 as eight, asks for no wait of 0 s, and says stopped for an ended session it was named', async () => {
  // Arrange
  const debugging = await DebugWalkthrough.attached()
  // Act
  const noTime = await debugging.debug('wait', '--timeout', '0')
  const waits = debugging.ide.calls('xdebug_control_session').length
  debugging.pauses()
  const leadingZero = await debugging.debug('wait', '--timeout', '08')
  await debugging.succeeds('resume', 's')
  // A session that the IDE does not know any more
  debugging.editSession('over', { ...debugging.sessions()['s'], sessionId: 'sess-over' })
  const besideRunning = await debugging.debug('wait', '--timeout', '01')
  const named = await debugging.debug('wait', 'over', '--timeout', '1')
  // Assert
  expect([noTime.status, noTime.output, waits]).toEqual([75, 'running s\n', 0])
  expect([leadingZero.status, leadingZero.output]).toEqual([0, PAUSED])
  expect([besideRunning.status, besideRunning.output]).toEqual([75, 'running s\n'])
  expect([named.status, named.output]).toEqual([1, 'stopped over\n'])
})

// Value: protects=a script that the debugger names by its address is said without the address's query, which may carry a
//   signature; fails_when=it is printed and journaled; no_claim=how each IDE names such a script
test("dw debug wait names a script by its address without the address's query", async () => {
  // Arrange
  const debugging = await DebugWalkthrough.attached()
  const address = 'https://cdn.example/app.js?sig=s-12345'
  debugging.ide.changeSession('sess-1', { state: 'paused', position: { filePath: address, line: 2 } })
  debugging.ide.change({
    frames: [{ presentation: 'run(), app.js:2', index: 0, file: address, line: 2, isCurrent: true }],
  })
  // Act
  const { status, output } = await debugging.debug('wait')
  // Assert
  expect(status).toBe(0)
  expect(output).toContain('cdn.example/app.js:2')
  expect(output).not.toContain('s-12345')
})

// Value: protects=issue 50: Stop holds for a wait too; fails_when=the IDE hears anything after the user pressed it
test('dw debug wait after the user pressed stop exits 130 and sends the IDE nothing', async () => {
  // Arrange
  const debugging = await DebugWalkthrough.attached()
  debugging.scratch.write('bridge/stop', 'on')
  // Act
  const { status } = await debugging.debug('wait')
  // Assert
  expect([status, debugging.ide.requests()]).toEqual([130, []])
})

/** Waits in slices of SLICE seconds, in this process: dw's own slices last 10 s. */
async function waitInSlices(
  { scratch }: DebugWalkthrough,
  slice: number,
  seconds: number,
): Promise<{ status: number; printed: string }> {
  const { dw, printed } = scratch.call()
  const args = ['s', '--timeout', String(seconds)]
  const status = await contained(
    async () => (await waitForPause(dw, args, { usual: 60, slice })).status,
    dw.err,
  )
  return { status, printed: printed() }
}

// Value: protects=a long wait gives way to the user between its slices: the IDE's own wait cannot be interrupted
//   fails_when=the wait runs its whole time, up to 90 s, after the user pressed Stop
//   seam=the function, with slices of 1 s; the user presses Stop as the IDE takes the first wait
test('dw debug wait ends with 130 after the slice in which the user pressed stop, and asks the IDE no more', async () => {
  // Arrange
  const debugging = await DebugWalkthrough.attached()
  debugging.ide.onTool = (tool) => {
    if (tool === 'xdebug_control_session') debugging.scratch.write('bridge/stop', 'on')
  }
  // Act
  const { status } = await waitInSlices(debugging, 1, 30)
  // Assert
  expect(status).toBe(130)
  expect(debugging.ide.calls('xdebug_control_session')).toHaveLength(1)
})

/** Seconds that WORK takes. */
async function secondsOf<Result>(work: Promise<Result>): Promise<[Result, number]> {
  const began = Date.now()
  const result = await work
  return [result, (Date.now() - began) / 1000]
}

// Value: protects=issue 55: a wait keeps its time when the IDE stops answering
//   fails_when=a slice lasts its time and the 15 or 30 s of a request more, and a Stop pressed meanwhile is read only then
//   seam=the IDE takes the hung requests and never answers; the slices of 2 s through the function
//   no_claim=how late a real IDE answers
test('dw debug wait keeps its time when the IDE stops answering, and reads a stop between its slices', async () => {
  // Arrange
  const debugging = await DebugWalkthrough.attached()
  debugging.ide.change({ hangs: ['xdebug_control_session'] })
  // Act
  const [hungWait, hungWaitSeconds] = await secondsOf(debugging.debug('wait', 's', '--timeout', '2'))
  const pressing = setTimeout(() => debugging.scratch.write('bridge/stop', 'on'), 1000)
  const [stopped, stoppedSeconds] = await secondsOf(waitInSlices(debugging, 2, 30))
  clearTimeout(pressing)
  debugging.scratch.write('bridge/stop', '')
  debugging.ide.change({ hangs: ['xdebug_get_debugger_status'] })
  const [hungLook, hungLookSeconds] = await secondsOf(debugging.debug('wait', 's', '--timeout', '2'))
  // Assert: a request alone would take 15 s or more
  expect([hungWait.status, hungWait.output]).toEqual([75, 'running s\n'])
  expect(stopped.status).toBe(130)
  expect([hungLook.status, hungLook.output]).toEqual([
    1,
    'dw: DEBUG_IDE the IDE of s gave no answer within the time of this wait: is it still running?\n',
  ])
  expect(Math.max(hungWaitSeconds, stoppedSeconds, hungLookSeconds)).toBeLessThan(12)
})

// Value: protects=issue 59: the stack of the Pause that was found is read within the time the wait has left, 5 s at least
//   fails_when=it is read with the IDE's own limit: a wait of 1 s lasts 30 s more
test("dw debug wait reads a Pause's stack within the time it has left, not the IDE's own 30 s", async () => {
  // Arrange
  const debugging = await DebugWalkthrough.attached()
  debugging.pauses()
  debugging.ide.change({ hangs: ['xdebug_get_stack'] })
  // Act
  const [{ status, stderr }, seconds] = await secondsOf(debugging.debug('wait', 's', '--timeout', '1'))
  // Assert
  expect(status).toBe(1)
  expect(stderr).toMatch(/^dw: DEBUG_IDE .*gave no answer within 5 s/)
  expect(seconds).toBeLessThan(20)
})
