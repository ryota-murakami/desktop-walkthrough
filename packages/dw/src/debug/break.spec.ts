import path from 'node:path'

import { expect, test } from 'vitest'

import { eventually } from '../testing/scratch.ts'
import { DebugWalkthrough } from './testing.ts'

/** Sixty lines, for more points than one request to the IDE holds: dw sends fifty at a time. */
function longFile({ scratch, project }: DebugWalkthrough): string[] {
  const lines = Array.from({ length: 60 }, (_, at) => `// line ${at + 1}\n`)
  scratch.writeAt(path.join(project, 'long.ts'), lines.join(''))
  return Array.from({ length: 51 }, (_, at) => `long.ts:${at + 1}`)
}

const recorded = (debugging: DebugWalkthrough): string[] =>
  (debugging.sessions()['s']?.breakpoints ?? []).map(({ file, line }) => `${path.basename(file)}:${line}`)

// Value: protects=issue 50: one bad point fails the whole command by its name
//   fails_when=a breakpoint is set although another point of the call is bad; no_claim=which lines a real IDE refuses
test('dw debug break with a line past the end of its file fails with DEBUG_BREAKPOINT, names it, and sets none', async () => {
  // Arrange
  const debugging = await DebugWalkthrough.attached()
  // Act
  const { status, stderr } = await debugging.debug('break', 's', 'a.ts:3', 'a.ts:99')
  // Assert
  expect(status).toBe(1)
  expect(stderr).toMatch(/^dw: DEBUG_BREAKPOINT a\.ts:99:/)
  expect(debugging.ide.calls('xdebug_set_breakpoints')).toEqual([])
})

// Value: protects=issue 50: a breakpoint of the user's stays the user's
//   fails_when=it is recorded as dw's: dw debug end would then remove it
test('dw debug break leaves a breakpoint that is there already to the user: not sent, not recorded', async () => {
  // Arrange
  const debugging = await DebugWalkthrough.attached()
  const file = `file://${debugging.project}/a.ts`
  debugging.ide.change({ breakpoints: [{ id: 'user-1', file, line: 3, owner: 'user' }] })
  // Act
  const { status, output } = await debugging.debug('break', 's', 'a.ts:3')
  // Assert
  expect([status, output]).toEqual([0, "break: a.ts:3 exists (kept, not dw's)\n"])
  expect(debugging.ide.calls('xdebug_set_breakpoints')).toEqual([])
  expect(recorded(debugging)).toEqual([])
})

// Value: protects=a breakpoint of dw's that the user removed in the IDE is set again when it is asked for again
//   fails_when=dw trusts its own record: it says `set`, and the session never pauses there
//   no_claim=how a real IDE reports a removed breakpoint
test('dw debug break sets a breakpoint again that the user removed in the IDE, and records the new one alone', async () => {
  // Arrange
  const debugging = await DebugWalkthrough.attached()
  await debugging.succeeds('break', 's', 'a.ts:3')
  const [first] = debugging.sessions()['s']!.breakpoints
  debugging.ide.change({ breakpoints: [] })
  debugging.ide.forget()
  // Act
  const { status, output } = await debugging.debug('break', 's', 'a.ts:3')
  // Assert
  expect([status, output]).toEqual([0, 'break: a.ts:3 set\n'])
  expect(debugging.ide.calls('xdebug_set_breakpoints')).toHaveLength(1)
  expect(recorded(debugging)).toEqual(['a.ts:3'])
  expect(debugging.sessions()['s']!.breakpoints[0]!.id).not.toBe(first!.id)
  expect(debugging.ide.ownBreakpoints()).toEqual(['a.ts:3'])
})

// Value: protects=issue 59: of two records at one place, only that of the breakpoint which is gone goes
//   fails_when=both ids leave the record, and the breakpoint that moved stays in the IDE after dw debug end
//   seam=the two records are written by hand, and the IDE lists the moved one at its new line
//   no_claim=how an IDE comes to give two ids at one place
test('dw debug break at a place two of its records share drops the one that is gone and keeps the one the IDE still has', async () => {
  // Arrange
  const debugging = await DebugWalkthrough.attached()
  const file = `${debugging.project}/a.ts`
  const places = ['bp-gone', 'bp-moved'].map((id) => ({ id, file, line: 3 }))
  debugging.editSession('s', { breakpoints: places })
  debugging.ide.change({ breakpoints: [{ id: 'bp-moved', file: `file://${file}`, line: 5, owner: 'agent' }] })
  // Act
  const { status, output } = await debugging.debug('break', 's', 'a.ts:3')
  // Assert
  expect([status, output]).toEqual([0, 'break: a.ts:3 set\n'])
  const ids = debugging.sessions()['s']!.breakpoints.map(({ id }) => id)
  expect(ids).toHaveLength(2)
  expect(ids).toContain('bp-moved')
  expect(ids).not.toContain('bp-gone')
})

// Value: protects=--clear removes every breakpoint that dw set for the session, and takes no point
//   fails_when=`break s a.ts:4 --clear` silently removes everything and ends with 0
test("dw debug break --clear removes dw's breakpoints, and is refused when a point comes with it", async () => {
  // Arrange
  const debugging = await DebugWalkthrough.attached('--break', 'a.ts:3')
  // Act
  const withPoint = await debugging.debug('break', 's', 'a.ts:4', '--clear')
  const removals = debugging.ide.calls('xdebug_remove_breakpoints').length
  const left = recorded(debugging)
  const alone = await debugging.debug('break', 's', '--clear')
  // Assert
  expect([withPoint.status, removals, left]).toEqual([1, 0, ['a.ts:3']])
  expect(withPoint.stderr).toContain('--clear takes no <file>:<line>')
  expect([alone.status, alone.output]).toEqual([0, 'break: 1 removed\n'])
  expect([recorded(debugging), debugging.ide.ownBreakpoints()]).toEqual([[], []])
})

// Value: protects=--clear takes out of the record only what it removed
//   fails_when=it writes an empty list over the record: a breakpoint that another command set meanwhile stays in the IDE with
//   no record of dw's; seam=the IDE holds the removal until the other break is on record
test('dw debug break --clear keeps on record a breakpoint that a dw debug break set at the same time', async () => {
  // Arrange
  const debugging = await DebugWalkthrough.attached('--break', 'a.ts:3')
  const letItRemove = debugging.ide.hold('xdebug_remove_breakpoints')
  // Act
  const clearing = debugging.start(['break', 's', '--clear'])
  await eventually(() => debugging.ide.tools().includes('xdebug_remove_breakpoints'))
  const set = await debugging.debug('break', 's', 'a.ts:5')
  letItRemove()
  const cleared = await clearing.done
  // Assert
  expect([cleared.status, set.status]).toEqual([0, 0])
  expect([recorded(debugging), debugging.ide.ownBreakpoints()]).toEqual([['a.ts:5'], ['a.ts:5']])
})

// Value: protects=a breakpoint of dw's that moved with its code is still dw's
//   fails_when=its record is dropped as "removed by the user": it stays in the IDE for good
//   seam=the breakpoint is moved in the scene; no_claim=how a real IDE moves breakpoints
test('dw debug break keeps the record of a breakpoint that moved, so --clear still removes it', async () => {
  // Arrange
  const debugging = await DebugWalkthrough.attached('--break', 'a.ts:3')
  debugging.ide.change((scene) => ({
    ...scene,
    breakpoints: (scene.breakpoints ?? []).map((one) => ({ ...one, line: 4 })),
  }))
  // Act
  await debugging.succeeds('break', 's', 'a.ts:3')
  const onRecord = recorded(debugging)
  const { status, output } = await debugging.debug('break', 's', '--clear')
  // Assert
  expect(onRecord).toEqual(['a.ts:3', 'a.ts:3'])
  expect([status, output]).toEqual([0, 'break: 2 removed\n'])
  expect(debugging.ide.ownBreakpoints()).toEqual([])
})

// Value: protects=issue 52: a breakpoint that is added while a page runs may not pause in code that is loaded already
//   fails_when=the breakpoint is said to be set and nothing more: the agent waits for a Pause that never comes
//   no_claim=when PhpStorm binds a late breakpoint
test('dw debug break on a PhpStorm page session says the breakpoint may not pause in code loaded already, and the sure way', async () => {
  // Arrange
  const debugging = await DebugWalkthrough.start()
  await debugging.attachPage()
  await debugging.succeeds('attach', 's', ...debugging.config('X'))
  // Act
  const onPage = await debugging.debug('break', 'fe', 'a.ts:3')
  const onConfiguration = await debugging.debug('break', 's', 'a.ts:4')
  // Assert
  expect([onPage.status, onPage.output]).toEqual([
    0,
    'break: a.ts:3 set\ndebug break: fe debugs a page, and a breakpoint added while it runs may not pause in code the page has loaded already: dw debug end fe, then dw debug attach fe … --break <file>:<line>, is the sure way\n',
  ])
  expect([onConfiguration.status, onConfiguration.output]).toEqual([0, 'break: a.ts:4 set\n'])
})

// Value: protects=issue 55: breakpoints that dw set and cannot take back are named for the user
//   fails_when=the failure says only that a request failed, and fifty breakpoints stay in the editor
//   seam=the IDE fails the request that holds line 51, and refuses every removal; no_claim=that a real IDE fails this way
test('dw debug break names the fifty breakpoints it set and could not take back after a later batch failed', async () => {
  // Arrange
  const debugging = await DebugWalkthrough.attached()
  const points = longFile(debugging)
  debugging.ide.change({ failsSetBreakpointsAt: 51, refusesRemovals: true })
  // Act
  const { status, output } = await debugging.debug('break', 's', ...points)
  // Assert
  expect(status).toBe(1)
  expect(output.trimEnd()).toMatch(
    /the breakpoints this call set before it could not be taken back and may remain in the IDE, remove them there: long\.ts:1, long\.ts:2, .*long\.ts:50$/,
  )
  expect(output).not.toContain('long.ts:51')
  expect(recorded(debugging)).toEqual([])
})
