import { chmodSync, existsSync, readFileSync } from 'node:fs'
import path from 'node:path'

import { expect, test } from 'vitest'

import { eventually, makeScratch, type Scratch, standWhile } from '../testing/scratch.ts'
import { isAlive } from './process.ts'

/** Bash that does not hear these signals from here on. */
const trap = (signals: string): string => (signals === '' ? ':' : `trap '' ${signals}`)

/** A program that starts a child and waits for it. Both do not hear the signals in DEAF_TO; their ids go to `pids`. */
function startsAChild(scratch: Scratch, deaf: { deafTo?: string; childDeafTo?: string } = {}): string {
  const { deafTo = '', childDeafTo = deafTo } = deaf
  scratch.program(
    'starts-a-child',
    `${trap(deafTo)}
( ${trap(childDeafTo)}; exec sleep 60 ) &
printf '%s\\n' "$$" "$!" > '${scratch.folder}/pids'
wait`,
  )
  return path.join(scratch.bin, 'starts-a-child')
}

const pidsOf = (scratch: Scratch): Promise<number[]> =>
  eventually(() => {
    const file = path.join(scratch.folder, 'pids')
    const pids = existsSync(file) ? readFileSync(file, 'utf8').trim().split('\n').map(Number) : []
    return pids.length === 2 && pids
  })

const areGone = (pids: number[]): Promise<boolean> => eventually(() => !pids.some(isAlive))

/** The environment of a prepared step: what it runs stays in the step's process group. */
const IN_A_STEP = { DW_WAIT_OWNER: '1 dialog-1' }

// Value: protects=a program at its limit goes with everything it started: gh is a Go program with children of its own
//   fails_when=the child runs on, or a program that does not hear TERM holds dw; no_claim=a child in a group of its own
test.each([
  ['ends at TERM', '', {}],
  ['does not hear TERM', 'TERM', {}],
  ['ends at TERM, in a prepared step', '', IN_A_STEP],
  ['does not hear TERM, in a prepared step', 'TERM', IN_A_STEP],
])('a program that %s goes at its limit with the child it started', async (_how, deafTo, env) => {
  // Arrange
  const scratch = makeScratch()
  const program = startsAChild(scratch, { deafTo })
  // Act
  const { ended } = await scratch.call().dw.run(program, [], { limitMs: 500, env })
  // Assert
  expect(ended).toBe('limit')
  expect(await areGone(await pidsOf(scratch))).toBe(true)
})

// Value: protects=what a program started can put things in order at the TERM: the session of agent-desktop is a child's
//   fails_when=the KILL comes as soon as the program itself has ended; no_claim=a child that needs more than the second
test.each([
  ['outside a step', {}],
  ['in a prepared step', IN_A_STEP],
])('a child of a program at its limit has time after TERM, %s', async (_where, env) => {
  // Arrange: the program ends at once, and its child needs a moment
  const scratch = makeScratch()
  scratch.program(
    'starts-a-child',
    `( trap 'sleep 0.3; echo in order > "${scratch.folder}/child"; exit' TERM; touch "${scratch.folder}/ready"
${standWhile(':', 'sleep 0.05')} ) &
wait`,
  )
  const ready = (): boolean => existsSync(path.join(scratch.folder, 'ready'))
  // Act
  const { ended } = await scratch
    .call()
    .dw.run(path.join(scratch.bin, 'starts-a-child'), [], { stopWhen: ready, env })
  // Assert
  expect(ended).toBe('stopped')
  expect(readFileSync(path.join(scratch.folder, 'child'), 'utf8')).toBe('in order\n')
})

// Value: protects=issue 193: in a prepared step a child that does not hear TERM goes with the limit too, though the program
//   that started it has ended by then; fails_when=the processes are looked up anew at the KILL: launchd is the child's
//   parent by then, and it runs on after the step
test('in a prepared step a child that does not hear TERM goes with the limit, also once its parent has ended', async () => {
  // Arrange
  const scratch = makeScratch()
  const program = startsAChild(scratch, { childDeafTo: 'TERM' })
  // Act
  const { ended } = await scratch.call().dw.run(program, [], { limitMs: 500, env: IN_A_STEP })
  // Assert
  expect(ended).toBe('limit')
  expect(await areGone(await pidsOf(scratch))).toBe(true)
})

// Value: protects=issue 193: the end of a prepared step KILLs the step's process group 100 ms after its TERM, dw among it: a
//   program outside that group would run on with nothing that ends it; fails_when=a limit gives the program a group of its
//   own there; seam=ps gives the group of the program and of this process, which runs it
test.each([
  ['stays in the group of a prepared step', IN_A_STEP, true],
  ['leads a group of its own outside one', {}, false],
])('a program with a limit %s', async (_where, env, sharesTheGroup) => {
  // Arrange
  const { dw } = makeScratch().call()
  const print = 'ps -o pgid= -p $$ -p $PPID'
  // Act
  const { stdout } = await dw.run('/bin/sh', ['-c', print], { limitMs: 10_000, env })
  // Assert
  expect(new Set(stdout.trim().split(/\s+/)).size === 1).toBe(sharesTheGroup)
})

// Value: protects=the end of dw reaches a program that has a limit: a signal to dw's group does not reach the program's own
//   fails_when=Stop ends dw and gh or a search of git runs on; seam=the clean-up that runCall makes as a signal ends the call
test.each([
  ['hears TERM', ''],
  ['does not hear TERM', 'TERM'],
])('a program with a limit that %s goes with the dw that is ended', async (_how, deafTo) => {
  // Arrange
  const scratch = makeScratch()
  const { dw } = scratch.call()
  const running = dw.run(startsAChild(scratch, { deafTo }), [], { limitMs: 60_000 })
  const pids = await pidsOf(scratch)
  // Act
  for (const cleanup of dw.cleanups.splice(0)) await cleanup(143)
  await running
  // Assert
  expect(await areGone(pids)).toBe(true)
})

// Value: protects=a call that goes on holds nothing of a program that ended; fails_when=the clean-up of dw signals the id of
//   a process that is gone, which may be another's by then
test('a program with a limit that ended leaves nothing to clean up', async () => {
  // Arrange
  const { dw } = makeScratch().call()
  // Act
  const { status, ended } = await dw.run('/usr/bin/true', [], { limitMs: 10_000 })
  // Assert
  expect([status, ended]).toEqual([0, undefined])
  expect(dw.cleanups).toEqual([])
})

// Value: protects=a file's bytes come back as they are; fails_when=bytes that are not UTF-8 become U+FFFD
test('the latin1 output of a program keeps every byte', async () => {
  // Arrange
  const { dw } = makeScratch().call()
  // Act
  const { stdout } = await dw.run('/usr/bin/printf', ['caf\\351\\n'], { encoding: 'latin1' })
  // Assert
  expect(Buffer.from(stdout, 'latin1')).toEqual(Buffer.from([0x63, 0x61, 0x66, 0xe9, 0x0a]))
})

// Value: protects=scripts/tools can name a program that is not on this Mac: dw then reads its status, as a shell gives it
//   fails_when=the call throws, or 126 and 127 change places; no_claim=what each command says of it
test.each([
  ['has no path', '', 127],
  ['is not there', '/nonexistent/gh', 127],
  ['is a folder', '/usr', 126],
])('a program that %s gives the status of a shell', async (_what, program, wanted) => {
  // Arrange
  const { dw } = makeScratch().call()
  // Act
  const { status } = await dw.run(program, [])
  // Assert
  expect(status).toBe(wanted)
})

// Value: protects=a damaged program is a failed one for whoever starts it, as in a shell, and dw goes on or says why
//   fails_when=Node's own error ends dw in the middle of its work: a dw go has ended the walkthrough before by then
test('a program that macOS refuses to start gives 126 and the reason', async () => {
  // Arrange: an empty file that may run
  const scratch = makeScratch()
  const empty = scratch.writeAt(path.join(scratch.folder, 'empty'), '')
  chmodSync(empty, 0o755)
  // Act
  const { status, stderr } = await scratch.call().dw.run(empty, [], { stderr: 'pipe' })
  // Assert
  expect([status, stderr]).toEqual([126, expect.stringContaining('ENOEXEC')])
})
