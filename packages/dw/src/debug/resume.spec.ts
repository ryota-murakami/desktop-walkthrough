import path from 'node:path'

import { expect, test } from 'vitest'

import { DebugWalkthrough, NO_IDE } from './testing.ts'

/** The Pause's own actions that the IDE was asked for. */
const asked = (debugging: DebugWalkthrough): unknown[] =>
  debugging.ide
    .calls('xdebug_control_session')
    .map(({ sessionId, action, timeout }) => [sessionId, action, timeout])

const stateOf = (debugging: DebugWalkthrough, session = 'sess-1'): string | undefined =>
  debugging.ide.scene.sessions?.[session]?.state

// Value: protects=dw debug resume checks its whole command before the session runs on
//   fails_when=the Pause and its Note are gone, and only then the command fails on its own argument
test('dw debug resume refuses a bad --wait before it resumes, and with a number resumes and then waits', async () => {
  // Arrange
  const debugging = await DebugWalkthrough.paused()
  debugging.ide.forget()
  // Act
  const badWait = await debugging.debug('resume', 's', '--wait', 'soon')
  const askedThen = asked(debugging)
  const stateThen = stateOf(debugging)
  const pauseThen = debugging.sessions()['s']?.pause?.n
  const withNumber = await debugging.debug('resume', 's', '--wait', '0')
  // Assert
  expect([badWait.status, askedThen, stateThen, pauseThen]).toEqual([1, [], 'paused', 1])
  expect(badWait.stderr).toContain('--wait takes whole seconds')
  expect([withNumber.status, withNumber.output]).toEqual([75, 'debug resume: s runs on\nrunning s\n'])
})

// Value: protects=a session that is not paused is not resumed, its Note stays, and a Pause that is over is forgotten; a --wait
//   longer than a wait takes is refused before the session runs on
//   fails_when=RESUME goes to a running session, the Note goes although nothing resumed, or `--wait 100000` resumes and then fails
test('dw debug resume refuses a session that is not paused and a --wait that is too long, before anything resumes', async () => {
  // Arrange: paused once, then resumed in the IDE
  const debugging = await DebugWalkthrough.paused()
  debugging.runsOn()
  debugging.scratch.write('explain/note.json', '{"id":"1"}')
  debugging.ide.forget()
  // Act
  const notPaused = await debugging.debug('resume', 's')
  const askedThen = asked(debugging)
  const pauseThen = debugging.sessions()['s']?.pause
  const hadNote = debugging.noteIsThere()
  debugging.pauses()
  await debugging.succeeds('wait')
  debugging.ide.forget()
  const tooLong = await debugging.debug('resume', 's', '--wait', '100000')
  // Assert
  expect([notPaused.status, askedThen, pauseThen, hadNote]).toEqual([1, [], null, true])
  expect(notPaused.stderr).toContain('dw: DEBUG_STATE s is running, not paused')
  expect(tooLong.status).toBe(1)
  expect(tooLong.stderr).toContain('--wait is 90 s at most')
  expect([asked(debugging), stateOf(debugging)]).toEqual([[], 'paused'])
})

// Value: protects=dw debug resume takes one session, and dw debug status forgets the Pause of a session it sees running
//   fails_when=`resume fe be` resumes `be` and says nothing of `fe`, or a Pause that is over keeps its number for the next one
test('dw debug resume refuses a second name, and dw debug status forgets the Pause of a session it sees running', async () => {
  // Arrange
  const debugging = await DebugWalkthrough.paused()
  debugging.ide.forget()
  // Act
  const twoNames = await debugging.debug('resume', 's', 'other')
  const askedThen = asked(debugging)
  debugging.runsOn()
  const { status, output } = await debugging.debug('status')
  // Assert
  expect([twoNames.status, askedThen]).toEqual([1, []])
  expect(twoNames.stderr).toContain('one session at a time')
  expect([status, output]).toEqual([0, 's running phpstorm "X" breakpoints 0\n'])
  expect(debugging.sessions()['s']?.pause).toBeNull()
})

// Value: protects=issue 50: the session runs on without a wait for its next Pause, and the Note of the Pause that is over goes;
//   issue 78: a Note that the reader keeps stays
//   fails_when=the command stands still until the next breakpoint, the Note of an old Pause stays beside a running program, or
//   the answer that the reader kept goes with it; no_claim=the HUD removing the popup
test('dw debug resume sends RESUME with timeout 0 and removes the Note, or keeps it with --keep-note, and leaves kept Notes', async () => {
  // Arrange
  const debugging = await DebugWalkthrough.paused()
  const { scratch } = debugging
  scratch.write('explain/note.json', '{"id":"1"}')
  scratch.write('explain/kept/9-9.json', '{"id":"9-9","seq":1}')
  debugging.ide.forget()
  // Act
  const keeping = await debugging.debug('resume', 's', '--keep-note')
  const keptNote = [debugging.noteIsThere(), stateOf(debugging)]
  debugging.pauses()
  const plain = await debugging.debug('resume', 's')
  // Assert
  expect([keeping.status, ...keptNote]).toEqual([0, true, 'running'])
  expect([plain.status, debugging.noteIsThere()]).toEqual([0, false])
  expect(scratch.read('explain/kept/9-9.json')).toBeDefined()
  expect(asked(debugging)).toEqual([
    ['sess-1', 'RESUME', 0],
    ['sess-1', 'RESUME', 0],
  ])
})

/** Sessions `s` and `t`, both paused at a.ts:3, and the Note of t's Pause on screen. */
async function noteOfAnother(): Promise<DebugWalkthrough> {
  const debugging = await DebugWalkthrough.attached()
  await debugging.secondPaused()
  await showNoteOf(debugging, 't')
  return debugging
}

const showNoteOf = async (debugging: DebugWalkthrough, session: string): Promise<void> => {
  const { meaning } = debugging
  const texts = ['--title', '送信', '--meaning', meaning]
  await debugging.succeeds('show', session, ...texts, '--no-shot', '--no-page')
}

/** What note-pause says: the session of the Note on screen, and the place on a line of its own. */
const noted = ({ scratch }: DebugWalkthrough): [string | undefined, string | undefined] => {
  const [first, place] = (scratch.read('debug/note-pause') ?? '').split('\n')
  return [first?.split(' ')[0], place]
}

// Value: protects=the Note that shows another session's Pause is not about the one that runs on
//   fails_when=the user reads the Note of t's Pause, and it goes because s was resumed
//   no_claim=a Note that dw note showed after the Pause: it goes with the next resume
test("dw debug resume leaves the Note of another session's Pause, and removes it when that session runs on", async () => {
  // Arrange
  const debugging = await noteOfAnother()
  const [shownBy] = noted(debugging)
  // Act
  const other = await debugging.debug('resume', 's')
  const afterOther = debugging.noteIsThere()
  const own = await debugging.debug('resume', 't')
  // Assert
  expect([shownBy, other.status, afterOther]).toEqual(['t', 0, true])
  expect([own.status, debugging.noteIsThere()]).toEqual([0, false])
})

// Value: protects=issue 59: the Note of another session goes too once the user resumed that session in the IDE; and dw debug
//   show names itself only for the Note that it wrote
//   fails_when=a Note stays for a Pause that the program left long ago, or a show claims the Note of another process, whose own
//   resume then leaves it; seam=the HUD's look rewrites the Note's id to one of another process as soon as it is there
test('dw debug resume removes the Note of a Pause that is over, and a show names no session for a Note it did not write', async () => {
  // Arrange
  const debugging = await noteOfAnother()
  // Act: t is resumed in the IDE, then s with dw
  debugging.runsOn('sess-2')
  const { status } = await debugging.debug('resume', 's')
  const isThere = debugging.noteIsThere()
  // Another dw debug show puts its Note there as this one's comes on screen
  debugging.pauses()
  const { scratch, meaning } = debugging
  scratch.write('debug/note-pause', '')
  debugging.noteIsWhole = undefined
  debugging.hud.also(() => {
    const note = scratch.read('explain/note.json')
    if (note === undefined || note.includes('1797340000-1-7')) return
    const { id } = JSON.parse(note) as { id: string }
    scratch.write('explain/note.json', note.replace(id, '1797340000-1-7'))
    scratch.write('explain/note-shown.json', JSON.stringify({ id, frame: [10, 20, 460, 236] }))
  })
  await debugging.succeeds('show', 's', '--title', '別', '--meaning', meaning, '--no-shot', '--no-page')
  // Assert
  expect([status, isThere]).toEqual([0, false])
  expect(scratch.read('explain/note.json')).toContain('1797340000-1-7')
  expect(scratch.read('debug/note-pause')).toBe('')
})

// Value: protects=the Note stays only while its session sits at the place it was written for
//   fails_when=the Note of line 3 stands beside a program that sits at line 5
//   no_claim=a note-pause that an earlier dw wrote: it names no place, and paused is enough
test("dw debug resume keeps another session's Note only while that session sits at the place the Note shows", async () => {
  // Arrange
  const debugging = await noteOfAnother()
  const [, place] = noted(debugging)
  // Act
  await debugging.succeeds('resume', 's')
  const atItsPlace = debugging.noteIsThere()
  debugging.pauses()
  debugging.pauses('sess-2', { line: 5 })
  await debugging.succeeds('wait', 's')
  await debugging.succeeds('resume', 's')
  // Assert
  expect([place, atItsPlace]).toEqual(['a.ts:3', true])
  expect(debugging.noteIsThere()).toBe(false)
})

// Value: protects=a session that cannot be asked is not known to run on
//   fails_when=its Note goes only because its IDE was slow or closed for a moment
test('dw debug resume keeps the Note of another session whose IDE does not answer', async () => {
  // Arrange
  const debugging = await noteOfAnother()
  debugging.editSession('t', { endpoint: NO_IDE })
  // Act
  const { status } = await debugging.debug('resume', 's')
  // Assert
  expect([status, debugging.noteIsThere()]).toEqual([0, true])
})

// Value: protects=the place is compared as it is, and a Pause whose place the IDE does not report is not known to be over
//   fails_when=the place loses its first space on the way into note-pause, or a Pause without a place counts as another one
//   no_claim=a file's name with a line break in it
test("dw debug resume keeps another session's Note for a file whose name begins with a space, and for a Pause reported without a place", async () => {
  // Arrange
  const debugging = await DebugWalkthrough.attached()
  await debugging.secondPaused()
  await pauseInCopy(debugging, ' lead.ts')
  await showNoteOf(debugging, 't')
  const [, place] = noted(debugging)
  // Act
  await debugging.succeeds('resume', 's')
  const nameWithSpace = debugging.noteIsThere()
  debugging.pauses()
  debugging.ide.changeSession('sess-2', { position: null })
  await debugging.succeeds('wait', 's')
  await debugging.succeeds('resume', 's')
  // Assert
  expect([place, nameWithSpace]).toEqual([' lead.ts:3', true])
  expect(debugging.noteIsThere()).toBe(true)
})

/** The session `t` sits at line 3 of a copy of a.ts, and dw has seen it. */
async function pauseInCopy(debugging: DebugWalkthrough, name: string): Promise<string> {
  const { scratch, project } = debugging
  const file = scratch.writeAt(path.join(project, name), 'one\ntwo\n  send(count, apiKey)\n')
  debugging.pauses('sess-2', { file })
  await debugging.succeeds('wait', 't')
  return file
}

// Value: protects=a status line whose place begins like the IDE's word is one with a place
//   fails_when=it counts as a Pause reported without one: the Note of a session that moved on stays
//   no_claim=a file's name with a line break
test("dw debug resume reads a Pause in a file named like the IDE as a place: another session's Note stays there, and goes once that session moved there from the Note's place", async () => {
  // Arrange
  const debugging = await DebugWalkthrough.attached()
  await debugging.secondPaused()
  const file = await pauseInCopy(debugging, 'phpstorm "demo".ts')
  await showNoteOf(debugging, 't')
  const [, place] = noted(debugging)
  // Act: at its place; then the Note is written for a.ts:3, and t moves on to the file named like the IDE
  await debugging.succeeds('resume', 's')
  const atItsPlace = debugging.noteIsThere()
  debugging.pauses()
  debugging.pauses('sess-2')
  await debugging.succeeds('wait', 's')
  await debugging.succeeds('wait', 't')
  await showNoteOf(debugging, 't')
  debugging.pauses('sess-2', { file })
  await debugging.succeeds('resume', 's')
  // Assert
  expect([place, atItsPlace]).toEqual(['phpstorm "demo".ts:3', true])
  expect(debugging.noteIsThere()).toBe(false)
})

// Value: protects=issue 50: a Pause that outlasted its Hold limit is resumed all the same, and the user hears that the request
//   it held may have timed out
//   fails_when=the warning is missing, or makes the resume a failure
//   seam=the Pause's recorded start is moved back; no_claim=what the held request really did
test('dw debug resume warns with DEBUG_HOLD when the Pause outlasted its Hold limit, and still resumes with exit 0', async () => {
  // Arrange
  const debugging = await DebugWalkthrough.paused('--hold-limit', '1')
  const { pause } = debugging.sessions()['s']!
  debugging.editSession('s', { pause: { ...pause, since: pause!.since - 5 } })
  // Act
  const { status, output } = await debugging.debug('resume', 's')
  // Assert
  expect(status).toBe(0)
  expect(output).toMatch(/^dw: DEBUG_HOLD s was paused [0-9]* s, over its hold limit of 1 s/m)
  expect(stateOf(debugging)).toBe('running')
})
