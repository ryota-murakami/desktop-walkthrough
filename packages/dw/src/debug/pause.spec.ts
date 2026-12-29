import path from 'node:path'

import { expect, test } from 'vitest'

import { contained } from '../exit.ts'
import type { Outcome } from '../testing/scratch.ts'
import { pause } from './pause.ts'
import { DebugWalkthrough } from './testing.ts'

/** What dw pause tells the agent to do when it cannot tell the project of --at. */
const GIVE_FULL_PATH = 'Fix: give its full path: --at '

/** Runs dw pause without a page, with a meaning that was prepared for PLACE. */
const pauseAt = (debugging: DebugWalkthrough, place: string, ...more: string[]): Promise<Outcome> =>
  debugging.scratch.dw('pause', 's', ...more, ...prepared(debugging, place))

const prepared = ({ meaning }: DebugWalkthrough, place: string): string[] => [
  '--at',
  place,
  '--title',
  'Next',
  '--meaning',
  meaning,
  '--no-page',
]

/** The sessions that the IDE was told to let run on. */
const resumed = ({ ide }: DebugWalkthrough): unknown[] =>
  ide
    .calls('xdebug_control_session')
    .flatMap(({ action, sessionId }) => (action === 'RESUME' ? [sessionId] : []))

/** The session of the Pause whose Note is on screen, and its place, as dw debug show left them. */
function noted({ scratch }: DebugWalkthrough): [string, string] | undefined {
  const text = scratch.read('debug/note-pause')
  if (!text) return undefined
  const [first = '', place = ''] = text.split('\n')
  return [first.split(' ')[0]!, place]
}

// Value: protects=issue 80: a prepared explanation is for one line, and is shown there and whole, or not taken for shown
//   fails_when=--first resumes the session, a Pause brings the IDE to the front, or a Note that is cut passes
//   no_claim=the HUD's own frame of the Note
test('dw pause --first checks the place, reports a cut Note and leaves focus and the debugger alone', async () => {
  // Arrange
  const debugging = await DebugWalkthrough.attached()
  debugging.pauses()
  // Act
  const missing = await debugging.scratch.dw('pause', 's', '--first', '--at', 'a.ts:3')
  const wrong = await pauseAt(debugging, 'a.ts:4', '--first')
  const notedThen = noted(debugging)
  const right = await pauseAt(debugging, 'a.ts:3', '--first')
  debugging.noteIsWhole = false
  const cut = await pauseAt(debugging, 'a.ts:3', '--first')
  // Assert
  expect(missing.status).toBe(2)
  expect(missing.stderr).toContain('dw pause: --title and --meaning are needed')
  expect([wrong.status, wrong.stderr, notedThen]).toEqual([
    4,
    'dw pause s: paused at a.ts:3, expected a.ts:4; no Note shown.\nFix: write the Note for a.ts:3, or dw pause s --first --at … again.\n',
    undefined,
  ])
  expect(right.status).toBe(0)
  expect(right.stdout).toContain('debug show: pause 1 a.ts:3\n')
  expect(cut.status).toBe(4)
  expect(cut.stderr).toContain('dw pause s: the Note is cut ("whole": false in note-shown.json).\n')
  expect([debugging.moves(), debugging.ide.calls('xdebug_control_session')]).toEqual([[], []])
})

/** `s` in the project `web`, and `t` in a second one, both with an a.ts. `t` is paused at its own a.ts:3. */
async function twoProjects(): Promise<{ debugging: DebugWalkthrough; second: string }> {
  const debugging = await DebugWalkthrough.start({ runConfigurations: ['X', 'Y'] })
  const { scratch } = debugging
  const second = path.join(scratch.folder, 'web-b')
  scratch.writeAt(path.join(second, 'a.ts'), 'one\ntwo\n  send(count, apiKey)\n')
  await debugging.succeeds('attach', 's', ...debugging.config('X'))
  await debugging.succeeds('attach', 't', ...debugging.config('Y', second))
  debugging.pauses('sess-2', { file: `${second}/a.ts` })
  debugging.ide.forget()
  return { debugging, second }
}

// Value: protects=issue 172: --at says which project's file it names: a relative one that lies in two watched projects is refused
//   before anything resumes, and before a prepared Pause's Dialog; a full one is compared with the paused session's own file; a
//   relative one that lies in one project is that project's
//   fails_when=project B's Pause is shown with the meaning that was written for project A's file, a full --at never matches, a
//   prepared Pause with such an --at opens its Dialog, or the refusal names two places as the same relative one
//   no_claim=the IDE's own report of a place
test('dw pause tells the project of --at when two watched projects pause at one relative place', async () => {
  // Arrange
  const { debugging, second } = await twoProjects()
  const { project, scratch } = debugging
  scratch.writeAt(path.join(project, 'only-a.ts'), 'one\ntwo\nthree\n')
  // Act: a file that both projects hold
  const inBoth = await pauseAt(debugging, 'a.ts:3')
  const resumedThen = resumed(debugging)
  const step = ['pause', 's', ...prepared(debugging, 'a.ts:3')]
  const beforeDialog = await scratch.dw('wait-user', '--next', '--then', ...step)
  const hadDialog = scratch.read('ask.json')
  // t's file in full, then that of s
  const fullOfT = await pauseAt(debugging, `${second}/a.ts:3`, '--first')
  const notedThen = noted(debugging)
  const fullOfS = await pauseAt(debugging, `${project}/a.ts:3`, '--first')
  // t reports an only-a.ts that lies in the project of s alone
  debugging.pauses('sess-2', { file: `${second}/only-a.ts` })
  const inOne = await pauseAt(debugging, 'only-a.ts:3', '--first')
  // Assert
  expect([inBoth.status, resumedThen]).toEqual([2, []])
  expect(inBoth.stderr).toBe(
    `dw pause: a.ts is a file of more than one watched project (s: ${project}, t: ${second}): --at cannot tell which.\n${GIVE_FULL_PATH}${project}/a.ts:3, or the other project's.\n`,
  )
  expect([beforeDialog.status, hadDialog]).toEqual([2, undefined])
  expect(beforeDialog.stderr).toContain(GIVE_FULL_PATH)
  expect([fullOfT.status, notedThen]).toEqual([0, ['t', 'a.ts:3']])
  expect(fullOfS.status).toBe(4)
  expect(inOne.status).toBe(4)
  expect(inOne.stderr).toContain(
    `dw pause t: paused at ${second}/only-a.ts:3, expected ${project}/only-a.ts:3; no Note shown.\n`,
  )
})

// Value: protects=issue 172: a place that lies in no watched folder is compared as the IDE reports it
//   fails_when=the project is put before a place that is reported in full, or an --at that no watched folder holds is refused
//   no_claim=how a real IDE reports a file outside its project
test('dw pause finds a Pause outside every watched project by its full --at, and compares a relative --at that no watched folder holds as the IDE reports it', async () => {
  // Arrange
  const { debugging, second } = await twoProjects()
  const { scratch } = debugging
  const outside = scratch.writeAt(path.join(scratch.folder, 'outside.ts'), 'one\ntwo\nthree\n')
  // Act
  debugging.pauses('sess-2', { file: outside })
  const full = await pauseAt(debugging, `${outside}:3`, '--first')
  const notedFull = noted(debugging)
  debugging.pauses('sess-2', { file: `${second}/ghost.ts` })
  const relative = await pauseAt(debugging, 'ghost.ts:3', '--first')
  // Assert
  expect([full.status, notedFull]).toEqual([0, ['t', `${outside}:3`]])
  expect([relative.status, noted(debugging)]).toEqual([0, ['t', 'ghost.ts:3']])
})

// Value: protects=issue 172: a record without a debugger session watches nothing: its project is no second holder of a file
//   fails_when=a relative --at that is right is refused as a file of two projects
//   seam=the record is written by hand; no_claim=how such a record comes about (leftovers.spec.ts)
test("dw pause's --at counts only the projects of sessions with a debugger session, as dw debug wait does", async () => {
  // Arrange
  const debugging = await DebugWalkthrough.attached()
  debugging.pauses()
  const second = path.join(debugging.scratch.folder, 'web-b')
  debugging.scratch.writeAt(path.join(second, 'a.ts'), 'one\ntwo\nthree\n')
  debugging.editSession('u', { ...debugging.sessions()['s'], sessionId: null, project: second })
  // Act
  const { status } = await pauseAt(debugging, 'a.ts:3', '--first')
  // Assert
  expect([status, noted(debugging)]).toEqual([0, ['s', 'a.ts:3']])
})

// Value: protects=a step of a frontend may stop in another watched session, which is then the one that is shown
//   fails_when=only the session that was named is waited for, or it is resumed twice
test('dw pause resumes s once and shows the Pause reached by another watched session', async () => {
  // Arrange
  const debugging = await DebugWalkthrough.start({ runConfigurations: ['X', 'Y'] })
  await debugging.succeeds('attach', 's', ...debugging.config('X'))
  await debugging.succeeds('attach', 't', ...debugging.config('Y'))
  debugging.pauses()
  debugging.pauses('sess-2')
  debugging.ide.forget()
  // Act
  const { status } = await pauseAt(debugging, 'a.ts:3')
  // Assert
  expect([status, noted(debugging), resumed(debugging)]).toEqual([0, ['t', 'a.ts:3'], ['sess-1']])
})

// Value: protects=issue 80: the agent learns what to do when no Pause comes, and a place without its line is refused before the
//   session runs on
//   fails_when=a wait that ran out ends with another status or without its Fix line, or the session is resumed for a Pause that
//   no place can match
//   seam=the function with a wait of 1 s; no_claim=the real 60 s, and a real IDE's WAIT_FOR_PAUSE
test('dw pause ends with 3 and its Fix line when no Pause comes after its resume, and with 2 for a place without its line, before it resumes anything', async () => {
  // Arrange
  const debugging = await DebugWalkthrough.paused()
  debugging.ide.forget()
  const { dw, printed } = debugging.scratch.call()
  // Act
  const args = ['s', ...prepared(debugging, 'a.ts:3')]
  const status = await contained(() => pause(dw, args, { usual: 1, slice: 1 }), dw.err)
  const resumedBefore = resumed(debugging)
  const noLine = await pauseAt(debugging, 'a.ts')
  // Assert
  expect(status).toBe(3)
  expect(printed()).toContain(
    'dw pause s: no Pause of s within 60 s (the IDE reports it running).\nFix: check the request was sent, then dw pause s --first.\n',
  )
  expect(noLine.status).toBe(2)
  expect(noLine.stderr).toContain('dw pause: invalid place (a.ts)')
  expect([resumedBefore, resumed(debugging)]).toEqual([['sess-1'], ['sess-1']])
})

// Value: protects=issue 80: a prepared Pause whose Dialog the user left with Stop or a message leaves the debugger where it is
//   fails_when=the program runs on after the user asked something, and only a later look ends the step
//   seam=the values that the waiter of the Dialog hands to its step; no_claim=a Stop or a message while the IDE is waited for: the
//   waiter ends the step's process group
test('a prepared dw pause after Stop or a message exits 130 or 76 and sends the IDE nothing', async () => {
  // Arrange: dw is the step of dialog-1, and the user acts between 次へ and its first look
  const stepAfter = async (act: (debugging: DebugWalkthrough) => void): Promise<[number, unknown[]]> => {
    const debugging = await DebugWalkthrough.attached()
    const { scratch } = debugging
    const waiter = `${process.pid} dialog-1`
    scratch.write('ask-waiter', `${waiter}\n`)
    act(debugging)
    const args = ['pause', 's', ...prepared(debugging, 'a.ts:3')]
    const { status } = await scratch.start(args, {
      env: { DW_WAIT_OWNER: waiter, DW_WAIT_GENERATION: 'generation-1', DW_INBOX_BASE: '0' },
    }).done
    return [status, debugging.ide.requests()]
  }
  // Act
  const stopped = await stepAfter(({ scratch }) => void scratch.write('bridge/stop', 'on'))
  const asked = await stepAfter(
    ({ scratch }) => void scratch.write('bridge/inbox.jsonl', '{"text":"質問"}\n'),
  )
  // Assert
  expect(stopped).toEqual([130, []])
  expect(asked).toEqual([76, []])
})

// Value: protects=issue 354: a prepared Pause whose page is all there is counts as shown
//   fails_when=dw pause waits for the receipt of a Note that never comes, and ends with 4
test('dw pause succeeds by the page while the banner is off', async () => {
  // Arrange
  const debugging = await DebugWalkthrough.attached()
  debugging.pauses()
  debugging.scratch.write('settings.json', '{}')
  const place = ['--at', 'a.ts:3', '--title', 'Next', '--meaning', debugging.meaning]
  // Act
  const { status, stdout } = await debugging.scratch.dw('pause', 's', '--first', ...place)
  // Assert
  expect(status).toBe(0)
  expect(stdout).toContain('debug show: pause 1 a.ts:3\n')
  expect(debugging.noteIsThere()).toBe(false)
})
