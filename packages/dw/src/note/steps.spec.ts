import { spawnSync } from 'node:child_process'
import { chmodSync, existsSync, mkdirSync, readdirSync, rmdirSync, rmSync, statSync } from 'node:fs'
import path from 'node:path'

import { expect, test } from 'vitest'

import { ideIsOpen } from '../mark/testing.ts'
import { eventually, type Outcome, type Scratch } from '../testing/scratch.ts'
import { noteWalkthrough, notesAreShown, pageData, plainNoteOf, runOf } from './testing.ts'

/** The files of the run, hidden ones too. */
const runFiles = (scratch: Scratch): string[] =>
  existsSync(scratch.at('explain/steps')) ? readdirSync(scratch.at('explain/steps')).toSorted() : []

/** A file beside the state folder. Gives its path. */
const file = (scratch: Scratch, name: string, text: string): string =>
  scratch.writeAt(path.join(scratch.folder, name), text)

/** The plan of a Call Stack of five frames, with a CR LF line end, an empty line and no last line end. */
const plan = (scratch: Scratch): string =>
  file(scratch, 'planned-steps.txt', 'ControllerA\r\n\r\nServiceB\nRuleC\nRepoD\nModelE')

const mode = (scratch: Scratch, name: string): string => (statSync(scratch.at(name)).mode & 0o777).toString(8)

/** Shows Notes one after another, each with its text and options. Gives their statuses. */
async function showSteps(scratch: Scratch, ...notes: string[][]): Promise<number[]> {
  const statuses: number[] = []
  for (const args of notes) statuses.push((await scratch.dw('note', ...args)).status)
  return statuses
}

// Value: protects=issue 81: the third dw note --step of a planned run leaves a page that holds the run: the count 3 of 5, the
//   steps before with their names, places and texts, the current one, and the two still to come; the Note's title is the
//   step's name; the run's files are the owner's alone
//   fails_when=a step is lost or numbered anew, an earlier step's text is not in the page, the plan's total is missing or
//   counts the empty line, the title must be typed again, or another account can read the texts
//   no_claim=how the page draws the rows (packages/codepreview/src/note.spec.ts), and the HUD's panel (W117)
test('three dw note --step of a planned run: the page holds the count 3 of 5, the earlier steps with their texts, and the steps to come', async () => {
  // Arrange
  const { scratch } = notesAreShown('注文の検証')
  // Act
  const statuses = await showSteps(
    scratch,
    ['一つ目の説明', '--step', 'ControllerA', '--place', 'A.php:10', '--planned', plan(scratch)],
    ['二つ目の説明', '--step', 'ServiceB', '--place', 'B.php:20-30'],
    ['三つ目の説明', '--step', 'RuleC'],
  )
  // Assert
  expect(statuses).toEqual([0, 0, 0])
  const run = runOf(scratch)
  expect([run.section, run.current]).toEqual(['注文の検証', 3])
  expect(run.steps.map(({ n, name, place }) => [n, name, place])).toEqual([
    [1, 'ControllerA', 'A.php:10'],
    [2, 'ServiceB', 'B.php:20-30'],
    [3, 'RuleC', undefined],
  ])
  const { steps } = pageData(scratch)
  expect([steps?.current, steps?.view, steps?.total]).toEqual([3, 3, 5])
  expect(steps?.rows.map(({ n, name, state, markdown }) => [n, name, state, markdown])).toEqual([
    [1, 'ControllerA', 'explained', '一つ目の説明\n'],
    [2, 'ServiceB', 'explained', '二つ目の説明\n'],
    [3, 'RuleC', 'current', '三つ目の説明\n'],
    [4, 'RepoD', 'planned', undefined],
    [5, 'ModelE', 'planned', undefined],
  ])
  expect(plainNoteOf(scratch)).toMatchObject({ title: 'RuleC', step: 3 })
  expect(mode(scratch, 'explain/steps')).toBe('700')
  expect([mode(scratch, 'explain/steps/run.json'), mode(scratch, 'explain/steps/1.md')]).toEqual([
    '600',
    '600',
  ])
})

// Value: protects=a run is the steps of one section: after dw step the next --step is step 1 of a new run and the old texts
//   are gone, also under a section name that was used before; --first starts over inside a section; a Note without --step
//   shows no Stepper and leaves the run, and so does dw note --clear
//   fails_when=steps of an earlier section stay in the Stepper, an old text survives into the new run, --first appends, or a
//   plain Note or a clear of the Notes ends the run (step 4 of 5 came back as step 1 with no total)
test('dw step and --first start a new run (also under a section name used before), and a Note without --step or dw note --clear leaves the run', async () => {
  // Arrange
  const { scratch } = notesAreShown('注文の検証')
  await showSteps(
    scratch,
    ['一', '--step', 'ControllerA', '--planned', plan(scratch)],
    ['二', '--step', 'ServiceB'],
    ['三', '--step', 'RuleC'],
  )
  // Act
  await scratch.dw('note', '脇道の説明', '--title', '補足')
  const aside = { steps: pageData(scratch).steps, run: runOf(scratch).steps.length }
  await scratch.dw('note', '--clear')
  await scratch.dw('note', '四つ目の説明', '--step', 'RepoD')
  const afterClear = pageData(scratch).steps
  await scratch.dw('step', '保存の流れ')
  const atStep = runFiles(scratch)
  await scratch.dw('note', '新しい節の一つ目', '--step', 'SaveA')
  const newSection = { ...runOf(scratch), files: runFiles(scratch) }
  await scratch.dw('note', '二つ目', '--step', 'SaveB')
  await scratch.dw('note', 'やり直しの一つ目', '--step', 'Again', '--first')
  const startedOver = { ...runOf(scratch), files: runFiles(scratch) }
  await scratch.dw('step', '保存の流れ')
  await scratch.dw('note', '同じ名前の節の一つ目', '--step', 'SameName')
  const sameName = runOf(scratch)
  // Assert
  expect(aside).toEqual({ steps: undefined, run: 3 })
  expect([afterClear?.current, afterClear?.total]).toEqual([4, 5])
  expect(atStep).toEqual([])
  expect(newSection).toMatchObject({
    section: '保存の流れ',
    current: 1,
    planned: [],
    steps: [{ n: 1, name: 'SaveA' }],
    files: ['1.md', 'run.json'],
  })
  expect(startedOver).toMatchObject({
    current: 1,
    steps: [{ n: 1, name: 'Again' }],
    files: ['1.md', 'run.json'],
  })
  expect(sameName).toMatchObject({ section: '保存の流れ', current: 1, steps: [{ n: 1, name: 'SameName' }] })
})

// Value: protects=a step is known by its number: the same function explained twice is two steps, and --replace writes one
//   step's name and text again, keeps its place, leaves the current step where it is, and opens the Note on the written one
//   fails_when=the second call of a function overwrites the first, or --replace appends, moves the current step or loses the
//   place; no_claim=the line the page shows for a step that is not the current one (note.spec.ts of @dw/codepreview)
test('the same name twice is two steps, and --replace rewrites one step in place and opens the Note on it', async () => {
  // Arrange
  const { scratch } = notesAreShown('再帰')
  await showSteps(
    scratch,
    ['一回目', '--step', 'walk', '--place', 'Tree.php:12'],
    ['二回目', '--step', 'walk', '--place', 'Tree.php:12'],
    ['葉', '--step', 'leaf'],
  )
  // Act
  const { status } = await scratch.dw('note', '二回目を直した', '--step', 'walk（子）', '--replace', '2')
  // Assert
  expect(status).toBe(0)
  const run = runOf(scratch)
  expect(run.current).toBe(3)
  expect(run.steps.map(({ n, name, place }) => [n, name, place])).toEqual([
    [1, 'walk', 'Tree.php:12'],
    [2, 'walk（子）', 'Tree.php:12'],
    [3, 'leaf', undefined],
  ])
  const { steps } = pageData(scratch)
  expect([steps?.current, steps?.view, steps?.rows[1]?.markdown]).toEqual([3, 2, '二回目を直した\n'])
  expect(scratch.read('explain/steps/2.md')).toBe('二回目を直した\n')
})

// Value: protects=a --step command that cannot be right is refused before anything changes, and before a line is marked in the
//   IDE
//   fails_when=one of them is taken (a kept step would never give way, a plan would change under the reader), or a refusal
//   still writes the run or the Note
test('dw note refuses --step with --keep, --place with --code, a --replace or --planned that does not fit, a plan it cannot read, and step options without --step, before it marks a line', async () => {
  // Arrange: a run of three steps, in a demonstration beside an IDE
  const { scratch, ide } = ideIsOpen()
  await showSteps(scratch, ['一', '--step', 'a'], ['二', '--step', 'b'], ['三', '--step', 'c'])
  const before = scratch.stamps('explain/steps/run.json', 'explain/note.json', 'explain/note.html')
  const unreadable = file(scratch, 'unreadable.txt', 'A\nB\n')
  chmodSync(unreadable, 0o000)
  const code = ['--code', `${ide.rule}:1-2`, '--in', 'w-21']
  const refused: [string[], string][] = [
    [['--step', 's', '--keep'], 'do not go together'],
    [['--step', 's', '--place', 'A:1', ...code], 'leave out --place'],
    [['--step', 's', '--replace', '9'], 'there is no step 9 in this run (it has 3)'],
    [['--step', 's', '--replace', 'two'], 'takes the number of a step'],
    [['--step', 's', '--planned', plan(scratch)], 'goes with the first step of a run'],
    [['--place', 'A:1'], 'go with --step'],
    [['--step', 's', '--first', '--replace', '1'], 'no step to --replace'],
    [['--step', 's', '--first', '--planned', file(scratch, 'empty.txt', '')], 'names no step'],
    [['--step', 's', '--first', '--planned', unreadable], 'could not be read'],
    [['--step', 's', '--replace', '9', ...code], 'there is no step 9'],
  ]
  // Act
  const said: [number, string][] = []
  for (const [options] of refused) {
    const { status, output } = await scratch.dw('note', 'x', ...options)
    said.push([status, output])
  }
  // Assert
  expect(said).toEqual(refused.map(([, words]) => [1, expect.stringContaining(words) as string]))
  expect(ide.opened()).toEqual([])
  expect(scratch.stamps('explain/steps/run.json', 'explain/note.json', 'explain/note.html')).toEqual(before)
})

/** The reason a command ends with. What it says of the libraries, which no test fetches, stands before it. */
const lastLine = ({ stderr }: Outcome): string | undefined => stderr.trimEnd().split('\n').at(-1)

/** A run of COUNT steps on file, each with a text of BYTES. */
function longRun(scratch: Scratch, count: number, bytes: number): void {
  const steps = Array.from({ length: count }, (_, at) => ({ n: at + 1, name: `s${at + 1}` }))
  for (const { n } of steps) scratch.write(`explain/steps/${n}.md`, 'a'.repeat(bytes))
  const run = { section: '上限', planned: [], steps, current: count, written: count, selection: null }
  scratch.write('explain/steps/run.json', JSON.stringify(run))
}

// Value: protects=a run cannot grow without end inside every later Note's page: a step's text over 32 KB, a run over 400 KB of
//   texts and a 41st step are refused, and say which limit; the texts of a run that is over do not count against the next one
//   fails_when=a limit is not checked, is checked after the run was written, or counts the files a run that starts over is
//   about to remove; no_claim=that the numbers are the right ones
test("a step's text over 32 KB, a run's texts over 400 KB and a 41st step are refused, and a run that starts over does not count the old texts", async () => {
  // Arrange: a run of 12 steps whose texts hold 393,216 bytes
  const { scratch } = notesAreShown('上限')
  longRun(scratch, 12, 32_768)
  const text = (bytes: number): string => file(scratch, `${bytes}.md`, 'a'.repeat(bytes))
  // Act
  const tooLong = await scratch.dw('note', text(32_769), '--step', 'long')
  const tooMuch = await scratch.dw('note', text(20_000), '--step', 's13')
  const files = runFiles(scratch)
  const fresh = await scratch.dw('note', text(20_000), '--step', 'fresh', '--first')
  const started = { steps: runOf(scratch).steps.length, files: runFiles(scratch) }
  longRun(scratch, 40, 1)
  const tooMany = await scratch.dw('note', '四十一', '--step', 's41')
  // Assert
  expect([tooLong.status, lastLine(tooLong)]).toEqual([
    1,
    'dw: the text of a step is 32769 bytes: 32768 at most (a Note is a few sentences; the long version goes on a page)',
  ])
  expect([tooMuch.status, lastLine(tooMuch)]).toEqual([
    1,
    'dw: the steps of this run hold 413216 bytes of text: 409600 at most; start a new section (dw step), or a new run with --first',
  ])
  expect(files).not.toContain('13.md')
  expect([fresh.status, started]).toEqual([0, { steps: 1, files: ['1.md', 'run.json'] }])
  expect([tooMany.status, lastLine(tooMany)]).toEqual([
    1,
    'dw: a run holds 40 steps at most: start a new section (dw step), or a new run with --first',
  ])
})

// Value: protects=a failure on the way never costs a step that was explained: a run file that cannot be read stops the command
//   (it is not taken for "no run"), a step whose text is missing is said, and a text that cannot be read or is empty shows no
//   Note and replaces no step
//   fails_when=a damaged run.json starts the count over, an unreadable file rewrites a step with an empty text, or a press on a
//   step would show nothing without a word; no_claim=how a file gets damaged
test('a text that cannot be read, an empty text, a missing step text and a run file that cannot be read stop dw note --step and cost no step', async () => {
  // Arrange: a run of two steps
  const { scratch } = notesAreShown('壊れた流れ')
  await showSteps(scratch, ['一つ目', '--step', 'one'], ['二つ目', '--step', 'two'])
  const before = scratch.stamps('explain/steps/run.json', 'explain/steps/2.md')
  const locked = file(scratch, 'locked.md', 'x\n')
  chmodSync(locked, 0o000)
  // Act
  const unreadable = await scratch.dw('note', locked, '--step', 'two（直した）', '--replace', '2')
  const empty = await scratch.dw('note', '   ', '--step', '空')
  const twoLines = await scratch.dw('note', 'x', '--step', '幅', '--width', '460\nx')
  const kept = scratch.stamps('explain/steps/run.json', 'explain/steps/2.md')
  rmSync(scratch.at('explain/steps/1.md'))
  const missing = await scratch.dw('note', '三つ目', '--step', 'three')
  const steps = runOf(scratch).steps.length
  scratch.write('explain/steps/1.md', '一つ目\n')
  scratch.write('explain/steps/run.json', 'not a run\n')
  const damaged = await scratch.dw('note', '三つ目', '--step', 'three')
  // Assert
  expect([unreadable.status, empty.status, twoLines.status]).toEqual([1, 1, 1])
  expect(unreadable.stderr).toContain('its text could not be read or is empty')
  expect(empty.stderr).toContain('its text could not be read or is empty')
  expect(twoLines.stderr).toBe('dw: --width takes a number of points\n')
  expect(kept).toEqual(before)
  expect([missing.status, steps]).toEqual([1, 2])
  expect(missing.stderr).toContain('dw: the text of step 1 is missing')
  expect(damaged.status).toBe(1)
  expect(damaged.stderr).toContain('dw: the run of steps on file cannot be read')
  expect(runFiles(scratch)).toEqual(['1.md', '2.md', 'run.json'])
})

// Value: protects=dw step changes the section and ends the run together or not at all, so the old run cannot go on counting
//   under the new section's name; and the number that dw debug show gave a Pause on its page is compared with the run's
//   fails_when=dw step writes the new section and passes over the run it could not lock, or a Pause whose page says step 9
//   becomes another step without a word; no_claim=how long dw waits for the lock
test("dw step fails and changes nothing while the Notes' lock is held, and a Pause whose page gave it another number is said", async () => {
  // Arrange
  const { scratch } = notesAreShown('節 A')
  await scratch.dw('note', '一つ目', '--step', 'one')
  const release = scratch.hold('explain/.note-lock')
  // Act
  const held = await scratch.start(['step', '節 B'], { env: { DW_LOCK_WAIT: '0' } }).done
  const whileHeld = [scratch.read('step'), runOf(scratch).steps.length]
  release()
  const free = await scratch.dw('step', '節 B')
  const after = [scratch.read('step'), runFiles(scratch).length]
  const ofPause = ['--step-key', 'pause:s:1:1', '--step-expect', '9']
  const pause = await scratch.dw('note', '停止の説明', '--step', '停止', ...ofPause)
  // Assert
  expect([held.status, ...whileHeld]).toEqual([1, '節 A', 1])
  expect([free.status, ...after]).toEqual([0, '節 B', 0])
  expect(pause.status).toBe(0)
  expect(pause.stderr).toContain('dw: this Pause is step 1 of the run, and its page says step 9')
})

// Value: protects=dw step ends a run only when it goes through
//   fails_when=a stopped dw step, or one that could not write the section, still removes the steps: the next one was step 1
test("dw step leaves the run when Stop is on, and when the section's name cannot be written", async () => {
  // Arrange
  const { scratch } = notesAreShown('止めた節')
  await scratch.dw('note', '一つ目', '--step', 'one')
  // Act
  scratch.write('bridge/stop', 'on\n')
  const stopped = await scratch.dw('step', '次の節')
  const withStop = [scratch.read('step'), runOf(scratch).steps.length]
  rmSync(scratch.at('bridge/stop'))
  rmSync(scratch.at('step'))
  mkdirSync(scratch.at('step'))
  const unwritable = await scratch.dw('step', '次の節')
  rmdirSync(scratch.at('step'))
  // Assert
  expect([stopped.status, ...withStop]).toEqual([130, '止めた節', 1])
  expect(unwritable.status).toBe(1)
  expect(unwritable.stderr).toContain('the run of steps is as it was')
  expect(runOf(scratch).steps.length).toBe(1)
})

/** `chflags uchg`: macOS refuses to rename, replace or remove the file. */
const lock = (target: string): void => void spawnSync('/usr/bin/chflags', ['uchg', target])
const unlock = (folder: string): void => void spawnSync('/usr/bin/chflags', ['-R', 'nouchg', folder])

// Value: protects=a step that was written is taken back when its Note cannot be put on screen, and when the run's own file cannot
//   be replaced: the run and the texts are what they were, and the same command again adds the step once
//   fails_when=the text of step 1 is the failed replacement's under the old name, a Note that never showed counts as a step (the
//   retry made it two), or files stay beside the run; seam=macOS's user immutable flag
test('a step whose run or Note could not be put in place is taken back whole, and the same command again adds it once', async () => {
  // Arrange: a run of two steps
  const { scratch } = notesAreShown('取り消し')
  await showSteps(scratch, ['一つ目', '--step', 'one'], ['二つ目', '--step', 'two'])
  const run = scratch.read('explain/steps/run.json')
  // Act: the run cannot be replaced, then the Note's page cannot, then both can
  lock(scratch.at('explain/steps/run.json'))
  const noRun = await scratch.dw('note', '一つ目を直した', '--step', 'one（直した）', '--replace', '1')
  const afterRun = [scratch.read('explain/steps/1.md'), scratch.read('explain/steps/run.json')]
  unlock(scratch.at('explain'))
  lock(scratch.at('explain/note.html'))
  const noPage = await scratch.dw('note', '三つ目', '--step', 'three')
  const afterPage = [scratch.read('explain/steps/3.md'), scratch.read('explain/steps/run.json')]
  unlock(scratch.at('explain'))
  const again = await scratch.dw('note', '三つ目', '--step', 'three')
  // Assert
  expect([noRun.status, ...afterRun]).toEqual([1, '一つ目\n', run])
  expect([noPage.status, ...afterPage]).toEqual([1, undefined, run])
  expect(noPage.stderr).toContain('The step was not added')
  expect(again.status).toBe(0)
  expect(runOf(scratch)).toMatchObject({
    current: 3,
    steps: [{ name: 'one' }, { name: 'two' }, { name: 'three' }],
  })
  expect(runFiles(scratch)).toEqual(['1.md', '2.md', '3.md', 'run.json'])
  expect(readdirSync(scratch.at('explain')).toSorted()).toEqual(
    expect.not.arrayContaining([expect.stringMatching(/part|\.note-(?!lock)|^\.note\./)]) as string[],
  )
})

/** A section in which no HUD confirms a Note, so that dw note waits once the Note is in place. */
function noHudConfirms(): Scratch {
  const scratch = noteWalkthrough()
  scratch.write('hud-closed-by-user', '')
  scratch.write('step', 'TERM の節')
  return scratch
}

/** The numbers of the run's steps, and the step that the Note in place is. */
const inPlace = (scratch: Scratch): unknown[] => [
  runOf(scratch).steps.map(({ n }) => n),
  plainNoteOf(scratch)?.['step'],
]

// Value: protects=issue 172: a prepared dw note --step whose watcher sends it TERM between the write of the run and the Note's
//   goes on until both are in place; a KILL still ends it, and so does a TERM once both are there
//   fails_when=dw note ends at that TERM: the run counts a step that no Note shows; or a Note that waits for its frame
//   outlives a TERM; no_claim=a KILL between the two
test("a prepared Note's step and its Note are both in place when TERM comes between them; KILL still ends it, and TERM does again after", async () => {
  // Arrange
  const [between, after] = [noHudConfirms(), noHudConfirms()]
  // Act: TERM the moment the run is there, and a KILL once the Note is
  const noted = between.start(['note', '一つ目の説明', '--step', 'one'])
  const run = between.at('explain/steps/run.json')
  await eventually(() => {
    // Without a turn of the event loop in between: the two files lie a moment apart
    const end = Date.now() + 50
    while (Date.now() < end) if (existsSync(run)) return true
    return false
  })
  process.kill(noted.pid, 'SIGTERM')
  await eventually(() => plainNoteOf(between))
  spawnSync('/bin/kill', ['-KILL', String(noted.pid)], { stdio: 'ignore' })
  const ended = await noted.done
  // TERM once both are in place
  const second = after.start(['note', '一つ目の説明', '--step', 'one'])
  await eventually(() => plainNoteOf(after))
  process.kill(second.pid, 'SIGTERM')
  const termed = await second.done
  // Assert: the first one ended by either signal
  expect([137, 143]).toContain(ended.status)
  expect(inPlace(between)).toEqual([[1], 1])
  expect(termed.status).toBe(143)
  expect(inPlace(after)).toEqual([[1], 1])
})

// Value: protects=a step's name is one line wherever it shows: a name of two lines broke the list on a Pause's page and the
//   reading card; no_claim=how the pages draw it
test("a step's name and place are kept as one line", async () => {
  // Arrange
  const { scratch } = notesAreShown('一行')
  // Act
  const step = ['--step', 'alpha\n\n**beta**', '--place', 'A.php:1\tB']
  const { status } = await scratch.dw('note', '説明', ...step)
  // Assert
  expect(status).toBe(0)
  expect(runOf(scratch).steps[0]).toMatchObject({ name: 'alpha  **beta**', place: 'A.php:1 B' })
})
