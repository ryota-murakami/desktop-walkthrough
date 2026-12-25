import { spawnSync } from 'node:child_process'
import { chmodSync, existsSync, mkdirSync, readdirSync, rmSync, statSync } from 'node:fs'

import { expect, test } from 'vitest'

import { makeScratch, SESSION, type Scratch } from '../testing/scratch.ts'
import { readyToStart } from '../testing/walkthrough.ts'

/** A walkthrough of this session whose HUD has gone, on a Mac where another one can start. */
function walkthroughIsOver(): Scratch {
  const scratch = makeScratch()
  scratch.own()
  readyToStart(scratch)
  return scratch
}

const lock = (file: string): void => void spawnSync('/usr/bin/chflags', ['uchg', file])
const unlock = (file: string): void => void spawnSync('/usr/bin/chflags', ['nouchg', file])

// Value: protects=issue 78: dw end (which dw clear runs) and dw start remove every Note, the kept ones too, and the run of steps
//   goes with them (issue 81)
//   fails_when=kept/ or steps/ outlives the walkthrough, and the next HUD shows an old answer or counts an old step
//   no_claim=the HUD quitting
test('dw end and dw start remove the kept Notes and the run of steps', async () => {
  // Arrange
  const scratch = walkthroughIsOver()
  const leaveNotes = (): void => {
    scratch.write('explain/kept/1-1-1.json', '{"id":"1-1-1","title":"答え","seq":1}')
    scratch.write('explain/steps/1.md', '一つ目の手順\n')
  }
  const left = (): string[] => ['kept', 'steps'].filter((name) => existsSync(scratch.at('explain', name)))
  // Act
  leaveNotes()
  const ended = await scratch.dw('end')
  const afterEnd = left()
  leaveNotes()
  const started = await scratch.dw('start', '--name', 'notes-start')
  // Assert
  expect([ended.status, started.status]).toEqual([0, 0])
  expect([afterEnd, left()]).toEqual([[], []])
})

// Value: protects=issues 105 and 140: dw start tells the Bridge where the inbox ended as the walkthrough began (the end of its
//   last complete line, written no later than the owner), and starts it without the earlier one's failed deliveries and
//   without any session's place in the inbox; an inbox that is there and cannot be read leaves no offset; an old offset that
//   can be neither replaced nor removed ends the start before it names the owner or removes a place
//   fails_when=an old offset stays under a new owner, the offset is missing or names another place, the owner is written first,
//   or an old list or place outlives the walkthrough; no_claim=that the Bridge starts at the offset (hooks/register.test.ts)
test("dw start writes the inbox's end before the owner, removes the old list and places, leaves no offset for an inbox it cannot read, and names no owner when an old offset cannot be replaced", async () => {
  // Arrange: an inbox with one complete line of 30 bytes and a part of the next, an earlier walkthrough's list, three places
  const scratch = walkthroughIsOver()
  scratch.write('bridge/inbox.jsonl', '{"text":"前の説明の文"}\n{"text":"書きかけ')
  scratch.write('bridge/inbox-failed.json', '{"failed":[{"at":1,"offset":9,"text":"前の説明の文"}]}')
  const place = '{"owner":"sess-a:1","offset":3}'
  for (const name of ['inbox.cursor.sess-a', 'inbox.cursor.sess-b', 'control.cursor.sess-b'])
    scratch.write(`bridge/${name}.json`, place)
  const writtenAt = (name: string): bigint => statSync(scratch.at(name), { bigint: true }).mtimeNs
  // Act
  const first = await scratch.dw('start', '--name', 'delivery-start')
  const offset = scratch.read('bridge/inbox.offset')?.trim()
  const left = readdirSync(scratch.at('bridge')).filter((name) => /failed|cursor/.test(name))
  const isOffsetFirst = writtenAt('bridge/inbox.offset') <= writtenAt('bridge/owner')
  chmodSync(scratch.at('bridge/inbox.jsonl'), 0o000)
  const unreadable = await scratch.dw('start', '--name', 'delivery-start-unreadable')
  const offsetOfUnreadable = scratch.read('bridge/inbox.offset')
  chmodSync(scratch.at('bridge/inbox.jsonl'), 0o600)
  // A folder that is not empty stands in the offset's place, with a place and an owner of the walkthrough before
  mkdirSync(scratch.at('bridge/inbox.offset'))
  scratch.write('bridge/inbox.offset/held', '')
  scratch.write('bridge/inbox.cursor.sess-a.json', place)
  scratch.write('bridge/owner', 'owner-before')
  const stuck = await scratch.dw('start', '--name', 'delivery-start-stuck')
  // Assert
  expect([first.status, offset, left, isOffsetFirst]).toEqual([0, '30', [], true])
  expect([unreadable.status, offsetOfUnreadable]).toEqual([0, undefined])
  expect(stuck.status).toBe(1)
  expect(stuck.output).toContain('could be neither written nor removed')
  expect(scratch.read('bridge/owner')).toBe('owner-before')
  expect(scratch.read('bridge/inbox.cursor.sess-a.json')).toBe(place)
})

// Value: protects=dw end and dw start clear flow.txt; fails_when=either keeps the flow of the section before
//   no_claim=the HUD's drawing
test("dw end and dw start each remove the previous section's flow", async () => {
  // Arrange
  const scratch = walkthroughIsOver()
  // Act
  scratch.write('flow.txt', 'old flow\n')
  await scratch.dw('end')
  const afterEnd = scratch.read('flow.txt')
  scratch.write('flow.txt', 'old flow\n')
  await scratch.dw('start', '--name', 'flow-start')
  // Assert
  expect([afterEnd, scratch.read('flow.txt')]).toEqual([undefined, undefined])
})

// Value: protects=issues 91 and 98: the Draft of the Mirror's Input box is the user's own text: the next HUD shows it again, in a
//   box of the same height
//   fails_when=a clean-up of dw takes the Draft with the files it removes; no_claim=that the HUD writes and shows it (W150, W151)
test("dw end and dw start leave the Draft of the Mirror's Input box and the box's height as they are", async () => {
  // Arrange
  const scratch = walkthroughIsOver()
  scratch.write('mirror-draft.txt', '書きかけの質問\n二行目')
  scratch.write('mirror-input-height', '8\n')
  const before = scratch.stamps('mirror-draft.txt', 'mirror-input-height')
  // Act
  const ended = await scratch.dw('end')
  const afterEnd = scratch.stamps('mirror-draft.txt', 'mirror-input-height')
  const started = await scratch.dw('start', '--name', 'draft-start')
  // Assert
  expect([ended.status, started.status]).toEqual([0, 0])
  expect(afterEnd).toEqual(before)
  expect(scratch.stamps('mirror-draft.txt', 'mirror-input-height')).toEqual(before)
})

/** The calls of agent-desktop that end the walkthrough's session. */
const sessionEnds = (scratch: Scratch): number =>
  scratch.calls('agent-desktop').filter((call) => call.join(' ') === 'session end').length

/** A walkthrough whose flow.txt macOS will not let go. */
function flowIsLocked(): Scratch {
  const scratch = walkthroughIsOver()
  scratch.write('ad_session', 'run-1-1-1')
  scratch.write('flow.txt', 'old flow\n')
  lock(scratch.at('flow.txt'))
  return scratch
}

// Value: protects=issue 151, a locked flow must not reach the next walkthrough
//   fails_when=dw end hides the failure, or leaves the session open; seam=macOS's user immutable flag
test('dw end reports a locked flow.txt, releases ownership and ends the session', async () => {
  // Arrange
  const scratch = flowIsLocked()
  // Act
  const { status, output } = await scratch.dw('end')
  // Assert
  expect(status).toBe(1)
  expect(output).toContain(`dw: cannot remove ${scratch.at('flow.txt')}`)
  expect(sessionEnds(scratch)).toBe(1)
  expect(existsSync(scratch.at('bridge/owner'))).toBe(false)
  expect(scratch.read('flow.txt')).toBe('old flow\n')
})

// Value: protects=issue 151; fails_when=dw clear stops at the flow it cannot remove, or ends with 0
test('dw clear finishes clearing and reports failure for a locked flow.txt', async () => {
  // Arrange: the walkthrough has ended already
  const scratch = flowIsLocked()
  rmSync(scratch.at('bridge/owner'))
  // Act
  const { status, output } = await scratch.dw('clear')
  // Assert
  expect(status).toBe(1)
  expect(output).toContain('cleared:')
})

// Value: protects=issue 151; fails_when=dw start ends a walkthrough that runs, or launches the HUD, with the old flow in place
test('dw start explains how to retry a locked flow.txt before changing sessions or launching the HUD', async () => {
  // Arrange
  const scratch = flowIsLocked()
  scratch.write('bridge/owner', 'running walkthrough')
  // Act
  const { status, output } = await scratch.dw('start', '--name', 'flow-start')
  // Assert
  expect(status).toBe(1)
  expect(output).toContain(
    `dw: cannot remove ${scratch.at('flow.txt')}. Unlock the file or restore permission to remove it, then run dw go again`,
  )
  expect([sessionEnds(scratch), scratch.hudStarts()]).toEqual([0, []])
  expect([scratch.read('bridge/owner'), scratch.read('flow.txt')]).toEqual([
    'running walkthrough',
    'old flow\n',
  ])
})

// Value: protects=issue 151; fails_when=the HUD starts while the old flow is still there
//   seam=the HUD's program looks for the file as it starts
test('dw start removes the old flow before HUD launch once the file becomes removable', async () => {
  // Arrange
  const scratch = flowIsLocked()
  readyToStart(scratch, {
    hud: `[ -e "$1/flow.txt" ] && echo stale > "$1/flow-at-launch" || echo clean > "$1/flow-at-launch"`,
  })
  await scratch.dw('start', '--name', 'flow-start')
  unlock(scratch.at('flow.txt'))
  // Act
  const { status } = await scratch.dw('start', '--name', 'flow-start')
  // Assert
  expect(status).toBe(0)
  expect(scratch.read('flow-at-launch')).toBe('clean\n')
  expect(scratch.read('bridge/owner')).toBe(SESSION)
})
