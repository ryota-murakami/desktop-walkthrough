import { spawnSync } from 'node:child_process'
import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  symlinkSync,
  utimesSync,
  writeFileSync,
} from 'node:fs'
import path from 'node:path'

import { expect, test } from 'vitest'

import { say } from '../narration/say.ts'
import {
  timingArchive,
  timingBegin,
  timingCommandBegin,
  timingCommandEnd,
  timingLines,
  timingMark,
  timingPageShown,
  timingTag,
} from '../session/timing.ts'
import { makeScratch, type Scratch } from '../testing/scratch.ts'
import { measure } from './measure.ts'

/** The moment most logs of these tests begin. */
const T = 1_797_340_000_000

type Line = [at: number, event: string, detail?: string]

/** The text of a log's file: times are ms after T. */
const lines = (...all: Line[]): string =>
  all.map(([at, event, detail = '']) => `${T + at}\t${event}\t${detail}\n`).join('')

/** The files of a log of the walkthrough gen-1 of the session sess-timing, whose tag is d1ad5422. */
type Log = Record<string, string>

/** Keeps a log in the Record `timed`, where dw timing finds it, and gives its folder. */
function keepLog(scratch: Scratch, log: Log): string {
  const folder = path.join(scratch.records, 'timed/timing/20261217-030400')
  for (const [name, text] of Object.entries({ walkthrough: 'd1ad5422', ...log })) {
    scratch.writeAt(path.join(folder, name), text)
  }
  return folder
}

/** What dw timing measures in a log, one measurement a line. */
async function measured(log: Log): Promise<string> {
  const scratch = makeScratch()
  keepLog(scratch, log)
  const { status, output } = await scratch.dw('timing', 'timed', '--tsv')
  expect(status).toBe(0)
  return output
}

/**
 * The command at 0; a tool call of 1 s; dw start from 15 s, the bar drawn at 17 s; the first page on screen at 32 s, its dw
 * explain back 0.9 s later; a Next dialog pressed at 394 s with the next Note chained behind the wait, on screen 1.1 s
 * later; a question from the Mirror at 500 s, answered from 500.5 s.
 */
const WALKTHROUGH: Log = {
  'turn-d1ad5422-1797340000000-1.tsv': lines(
    [0, 'prompt', 'skill'],
    [100, 'turn.start'],
    [8000, 'tool.start', 'other'],
    [9000, 'tool.end', 'other'],
    [15_000, 'tool.start', 'other'],
    [17_500, 'tool.end', 'other'],
    [30_000, 'tool.start', 'other'],
    [33_000, 'tool.end', 'other'],
    [60_000, 'tool.start', 'waiting'],
    [400_000, 'tool.end', 'waiting'],
    [401_000, 'turn.end'],
  ),
  'turn-d1ad5422-1797340500100-2.tsv': lines([500_100, 'turn.start'], [500_500, 'reply.first']),
  'dw.tsv': lines(
    [15_100, 'dw.start'],
    [17_400, 'dw.hud'],
    [395_300, 'dw.note', 'step'],
    [32_000, 'dw.page', 'front'],
  ),
  'hud.tsv': lines(
    [17_000, 'hud.shown'],
    [394_000, 'card.press', 'ok read'],
    [395_100, 'note.shown'],
    [500_000, 'mirror.sent'],
  ),
}

// Value: protects=issue 80: dw timing splits each wait into the time a tool call ran and the rest, measured to the moment the
//   HUD showed the thing, and marks each row against its limit
//   fails_when=a wait ends at dw's own later mark while the HUD wrote one, lines are read in the order of their writing, a
//   tool call's time is counted outside its wait, or the limits are not those of the issue
//   seam=a log written by hand; no_claim=that the writers write these lines (U321, U322, hooks/register.test.ts)
test("dw timing measures each stretch to the HUD's own moment and splits it into commands and the rest, against the limits of issue 80", async () => {
  // Arrange
  const scratch = makeScratch()
  keepLog(scratch, WALKTHROUGH)
  // Act
  const tsv = await scratch.dw('timing', 'timed', '--tsv')
  const table = await scratch.dw('timing', 'timed')
  // Assert
  expect([tsv.status, table.status]).toEqual([0, 0])
  expect(tsv.output).toBe(
    'hud\t17000\t3000\t14000\t0\t0\t3000\t14000\t0\n' +
      'first-page\t32000\t5500\t26500\t0\t0\t5500\t26500\t0\n' +
      'next-prepared\t1100\t1100\t0\t0\t0\t1100\t0\t0\n' +
      'question\t500\t0\t500\t0\t0\t0\t500\t0\n',
  )
  expect(table.output).toBe(
    '  n    median 95 of 100     worst  commands   outside    dw+HUD    WebKit answering  limit      from → to\n' +
      '  1    17.0 s    17.0 s    17.0 s     3.0 s    14.0 s     0.0 s     0.0 s     0.0 s    5 s  ✗   /desktop-walkthrough → the HUD on screen\n' +
      '  1    32.0 s    32.0 s    32.0 s     5.5 s    26.5 s     0.0 s     0.0 s     0.0 s   20 s  ✗   /desktop-walkthrough → the first explanation\n' +
      '  1     1.1 s     1.1 s     1.1 s     1.1 s     0.0 s     0.0 s     0.0 s     0.0 s    3 s  ok  次へ → the next Note or page, prepared\n' +
      '  0         -         -         -         -         -         -         -         -   10 s      次へ → the next Note or page, not prepared\n' +
      '  1     0.5 s     0.5 s     0.5 s     0.0 s     0.5 s     0.0 s     0.0 s     0.0 s    5 s  ok  a Mirror question → the first line of the answer\n' +
      '  0         -         -         -         -         -         -         -         -  1.5 s      a Side question → the first character of the answer\n' +
      '  0         -         -         -         -         -         -         -         -   10 s      a Side question → an answer with a lookup\n',
  )
})

// Value: protects=issue 320: how long the user waits for the answer to a Side question, and what 95 of 100 stay under
//   fails_when=a lookup counts as one slow answer, a question that got none counts, or the 95th is the worst or the median
//   seam=a log written by hand; no_claim=that the HUD writes these lines (W423, W430)
test('dw timing measures Side questions to the first character, and those with a lookup on their own', async () => {
  // Arrange: 20 answers of 0.5 s to 1.45 s, one with a lookup, one that Stop ended
  const answers = Array.from({ length: 20 }, (_, n): Line[] => [
    [n * 10_000, 'side.sent'],
    [n * 10_000 + 500 + n * 50, 'side.text'],
  ]).flat()
  const log = {
    'hud.tsv': lines(
      ...answers,
      [300_000, 'side.sent'],
      [301_000, 'side.look'],
      [306_000, 'side.text'],
      [400_000, 'side.sent'],
      [500_000, 'side.sent'],
      [502_000, 'side.text'],
    ),
  }
  const scratch = makeScratch()
  keepLog(scratch, log)
  // Act
  const { output } = await scratch.dw('timing', 'timed')
  // Assert
  expect(output).toContain(
    ' 22     1.0 s     1.4 s     2.0 s     0.0 s     1.0 s     0.0 s     0.0 s     0.0 s  1.5 s  ✗   a Side question → the first character of the answer\n',
  )
  expect(output).toContain(
    '  1     6.0 s     6.0 s     6.0 s     0.0 s     6.0 s     0.0 s     0.0 s     0.0 s   10 s  ok  a Side question → an answer with a lookup\n',
  )
})

/** The HUD at 2 s and the page at 16 s, a tool call open from 3.5 s to 13.5 s, and the given lines of the Bridge. */
const withQuestion = (...question: Line[]): Log => ({
  'turn-d1ad5422-1-1.tsv': lines(
    [0, 'prompt', 'skill'],
    [1000, 'tool.start', 'other'],
    [3000, 'tool.end', 'other'],
    [3500, 'tool.start', 'waiting'],
    ...question,
    [13_500, 'tool.end', 'waiting'],
  ),
  'hud.tsv': lines([2000, 'hud.shown']),
  'dw.tsv': lines([16_000, 'dw.page', 'front']),
})

// Value: protects=issue 261: the time the user takes over a question in the chat is in no figure but the last, answering
//   fails_when=a user who thinks for 9 s makes the first page 9 s late, or a log cut off after question.asked hides the rest
//   of the wait; no_claim=that the Bridge writes the two lines (hooks/register.test.ts)
test("dw timing takes the user's time over a question in the chat out of the wait and shows it beside it, and nothing for a question without both lines", async () => {
  // Arrange
  const both = withQuestion([4000, 'question.asked'], [13_000, 'question.answered'])
  const scratch = makeScratch()
  keepLog(scratch, both)
  // Act
  const table = await scratch.dw('timing', 'timed')
  const [asked, onlyAsked, onlyAnswered, inTwoTurns] = await Promise.all([
    measured(both),
    measured(withQuestion([4000, 'question.asked'])),
    measured(withQuestion([13_000, 'question.answered'])),
    measured(
      withQuestion(
        [4000, 'question.asked'],
        [4500, 'turn.end'],
        [5000, 'tool.start', 'waiting'],
        [13_000, 'question.answered'],
      ),
    ),
  ])
  // Assert
  expect(asked).toBe(
    'hud\t2000\t1000\t1000\t0\t0\t1000\t1000\t0\nfirst-page\t7000\t3000\t4000\t0\t0\t3000\t4000\t9000\n',
  )
  expect(table.output).toContain(
    '  1     7.0 s     7.0 s     7.0 s     3.0 s     4.0 s     0.0 s     0.0 s     9.0 s   20 s  ok  /desktop-walkthrough → the first explanation\n',
  )
  expect(onlyAsked).toContain('first-page\t16000\t12000\t4000\t0\t0\t12000\t4000\t0\n')
  expect(onlyAnswered).toContain('first-page\t16000\t12000\t4000\t0\t0\t12000\t4000\t0\n')
  expect(inTwoTurns).toContain('first-page\t16000\t11500\t4500\t0\t0\t11500\t4500\t0\n')
})

// Value: protects=what ends "次へ → the next Note or page": the step's own Note, never a kept answer or a page that rendered
//   before the press; a tool call after the press makes it "not prepared"; with no line for a page behind the app's window
//   the first thing on screen is the Note that follows
//   fails_when=次へ ends at an answer's Note, a wait comes out negative, or a prepared step counts a turn of the model
test("dw timing ends a press at the step's own Note, never at a page that was on screen before the press or at an answer", async () => {
  // Arrange
  const pressed: Log = {
    'turn-d1ad5422-1-1.tsv': lines(
      [0, 'tool.start', 'waiting'],
      [2000, 'tool.end', 'waiting'],
      [3000, 'tool.start', 'other'],
      [9000, 'tool.end', 'other'],
    ),
    'dw.tsv': lines([900, 'dw.page', 'front']),
    'hud.tsv': lines(
      [500, 'mirror.sent'],
      [1000, 'card.press', 'ok read'],
      [1500, 'note.shown', 'keep'],
      [8000, 'note.shown'],
    ),
  }
  const pageBehind: Log = {
    'dw.tsv': lines([0, 'dw.start'], [900, 'dw.hud']),
    'hud.tsv': lines([1000, 'hud.shown'], [3000, 'note.shown']),
  }
  // Act
  const [afterPress, behind] = await Promise.all([measured(pressed), measured(pageBehind)])
  // Assert
  expect(afterPress).toBe(
    'question\t1000\t1000\t0\t0\t0\t1000\t0\t0\nnext\t7000\t6000\t1000\t0\t0\t6000\t1000\t0\n',
  )
  expect(behind).toBe(
    'hud\t1000\t900\t100\t0\t0\t900\t100\t0\nfirst-page\t3000\t900\t2100\t0\t0\t900\t2100\t0\n',
  )
})

/** Dates a mark as the HUD leaves it: an empty file whose time is the moment. */
function markAt(file: string, ms: number): void {
  mkdirSync(path.dirname(file), { recursive: true })
  writeFileSync(file, '')
  utimesSync(file, ms / 1000, ms / 1000)
}

const BUILD = '0B1C2D3E-4F50-4A6B-8C7D-9E0F1A2B3C4D'

// Value: protects=which pages get a line, and with what time: a page that a dw explain put in front, at the moment the HUD
//   saw that very build render first. A page behind the window, a build without a mark, a mark that is a link and a name that
//   is no id get none; marks that are left do not go into the Record
//   fails_when=a correction to an earlier page ends a press of 次へ, a page behind the window counts as on screen, or ids of
//   builds are kept; no_claim=that the HUD makes the mark at the first render (U323)
test("a page gets a line of the timing log only when its dw explain put it in front and the HUD marked that build's first render, at the mark's own moment", async () => {
  // Arrange
  const scratch = makeScratch()
  const record = scratch.record('marked')
  const { dw } = scratch.call()
  const pages = scratch.at('timing/pages')
  markAt(path.join(pages, BUILD), T + 32_123)
  markAt(path.join(pages, '1797340000123-4242-7'), T)
  markAt(path.join(pages, 'aaaa-left'), T)
  symlinkSync(scratch.write('elsewhere', ''), path.join(pages, 'bbbb-1111'))
  const report = (build: string): string => scratch.at('explain/rendered', `${build}.json`)
  // Act
  await timingPageShown(dw, 'back', report('1797340000123-4242-7'), 0)
  await timingPageShown(dw, 'front', report('no-mark-0000'), 0)
  await timingPageShown(dw, 'front', report('bbbb-1111'), 0)
  await timingPageShown(dw, 'front', scratch.at('explain/pages.json'), 0)
  await timingPageShown(dw, 'front', '', 0)
  const before = scratch.read('timing/dw.tsv')
  await timingPageShown(dw, 'front', report(BUILD), 0)
  const line = scratch.read('timing/dw.tsv')
  const left = readdirSync(pages)
  scratch.write('timing/dw.tsv', `${T}\tdw.start\t\n`)
  timingArchive(dw)
  // Assert
  expect(before).toBeUndefined()
  expect(line).toBe('1797340032123\tdw.page\tfront\n')
  expect(left).toEqual(['aaaa-left'])
  expect(readdirSync(path.join(record, 'timing', readdirSync(path.join(record, 'timing'))[0]!))).toEqual([
    'dw.tsv',
  ])
})

// Value: protects=whose lines are read, and which: only this walkthrough's files, only lines of the closed lists, the files
//   of one turn in the order it wrote them, and the tag that the Bridge computes
//   fails_when=an earlier walkthrough's prompt starts a measurement in this one, whatever got into a file is printed, or dw's
//   tag differs from the Bridge's; no_claim=the Bridge's own tags (hooks/register.test.ts holds the same four values)
test("dw timing reads this walkthrough's files alone, in the order a turn wrote them, lets no line through that is not of the closed lists, and tags a walkthrough as the Bridge does", async () => {
  // Arrange
  const own: Log = {
    'dw.tsv': lines([1000, 'dw.start'], [2000, 'dw.hud']),
    'turn-d1ad5422-1-1.tsv':
      lines([900, 'tool.start', 'other'], [2500, 'tool.end', 'other']) +
      'not a line of the log\n1797340000001\tprompt\tskill\tand a fourth field\n1797340000002\tPrompt\tskill\n' +
      '1797340000003\ttool.start\tprivate message 123\n1797340000004\tpage.rendered\t\n',
  }
  const others: Log = {
    // The walkthrough before of this session, and one of another session
    'turn-d2ad55b5-1-1.tsv': lines([-60_000, 'prompt', 'skill'], [1200, 'turn.end']),
    'turn-d465ecfa-1-1.tsv': lines([-30_000, 'prompt', 'skill'], [1300, 'turn.end']),
  }
  // A turn that went on in further files, with one millisecond across each file's end
  const chunks: Log = {
    'turn-d1ad5422-1797340000000-3.tsv': lines([0, 'tool.start', 'other'], [1000, 'tool.end', 'other']),
    'turn-d1ad5422-1797340000000-3-1.tsv': lines(
      [1000, 'tool.start', 'waiting'],
      [2000, 'tool.end', 'waiting'],
    ),
    'turn-d1ad5422-1797340000000-3-10.tsv': lines([2000, 'tool.start', 'skill'], [3000, 'tool.end', 'skill']),
    'turn-d1ad5422-1797340000000-3-2.tsv': lines([2000, 'tool.start', 'other'], [2000, 'tool.end', 'other']),
  }
  const [withOthers, nameless, inChunks] = [makeScratch(), makeScratch(), makeScratch()]
  const all = keepLog(withOthers, { ...own, ...others })
  const unnamed = keepLog(nameless, { ...own, walkthrough: '' })
  const split = keepLog(inChunks, chunks)
  // Act
  const { output } = await withOthers.dw('timing', 'timed', '--tsv')
  // Assert
  expect(output).toBe('hud\t1000\t1000\t0\t0\t0\t1000\t0\t0\n')
  expect(timingLines(all)).toHaveLength(4)
  expect(timingLines(unnamed)).toHaveLength(2)
  expect(timingLines(split).map(({ event, detail }) => `${event} ${detail}`)).toEqual([
    'tool.start other',
    'tool.end other',
    'tool.start waiting',
    'tool.end waiting',
    'tool.start other',
    'tool.end other',
    'tool.start skill',
    'tool.end skill',
  ])
  expect([
    timingTag('', ''),
    timingTag('a', 'b'),
    timingTag('sess-15', 'gen-1'),
    timingTag('0b1c2d3e-4f50-4a6b-8c7d-9e0f1a2b3c4d', '1797340000-4242-7'),
  ]).toEqual(['0f0c6cdd', '28e4c710', '4ae12bf2', '24368e7d'])
})

const makePipe = (file: string): void => void spawnSync('/usr/bin/mkfifo', [file])

// Value: protects=the timing log never holds dw up: a pipe or a link where a file of the log belongs is neither read nor
//   written. A pipe would block for good, and dw end reads the log while it holds the walkthrough's lock
//   fails_when=a read, a mark or the move into the Record waits on a pipe, or a mark is written through a link
//   no_claim=the HUD's and the Bridge's own writes (U319, hooks/register.test.ts)
test('a pipe or a link where a file of the timing log belongs is neither read nor written, and holds neither dw timing, a mark nor the move into the record up', async () => {
  // Arrange
  const scratch = makeScratch()
  const record = scratch.record('piped')
  const { dw } = scratch.call()
  const log = keepLog(scratch, { 'dw.tsv': lines([0, 'dw.start'], [500, 'dw.hud']) })
  makePipe(path.join(log, 'hud.tsv'))
  makePipe(path.join(log, 'turn-d1ad5422-1-1.tsv'))
  mkdirSync(scratch.at('timing'))
  makePipe(scratch.at('timing/dw.tsv'))
  const linked = makeScratch()
  const elsewhere = linked.write('elsewhere.tsv', '')
  mkdirSync(linked.at('timing'))
  symlinkSync(elsewhere, linked.at('timing/dw.tsv'))
  // Act
  const read = await scratch.dw('timing', 'timed', '--tsv')
  timingMark(dw, 'dw.hud')
  timingMark(linked.call().dw, 'dw.hud')
  scratch.write('timing/walkthrough', 'd1ad5422')
  scratch.write('timing/turn-d1ad5422-1-2.tsv', lines([0, 'prompt', 'skill']))
  const moved = timingArchive(dw)
  // Assert
  expect([read.status, read.output]).toEqual([0, 'hud\t500\t500\t0\t0\t0\t500\t0\t0\n'])
  expect(readFileSync(elsewhere, 'utf8')).toBe('')
  expect(moved).toBe(true)
  expect(existsSync(scratch.at('timing'))).toBe(false)
  expect(readdirSync(path.join(record, 'timing'))).toHaveLength(1)
})

// Value: protects=without a tool call around dw start its time counts as commands, also when the HUD never came up; an older
//   HUD's log is read by dw's own marks; a tool call whose end carries an earlier time counts to the end of its turn alone
//   fails_when=a slow dw start is reported as time outside commands, everything after a dw start without its HUD counts as
//   commands, an older HUD leaves every row empty, or a clock set back makes a wait negative
test("dw timing counts dw start as a command when no tool call stands around it, reads an older HUD's log by dw's marks, and bounds a lost end to its turn", async () => {
  // Arrange
  const olderHud: Log = {
    walkthrough: '',
    'dw.tsv': lines([0, 'dw.start'], [2400, 'dw.hud'], [5000, 'dw.page', 'front']),
  }
  const neverUp: Log = {
    'dw.tsv': lines([0, 'dw.start']),
    'turn-d1ad5422-1-1.tsv': lines(
      [10_000, 'turn.start'],
      [15_000, 'tool.start', 'other'],
      [16_000, 'tool.end', 'other'],
    ),
    'hud.tsv': lines([17_000, 'note.shown']),
  }
  const clockSetBack: Log = {
    'dw.tsv': lines([50, 'dw.start']),
    'turn-d1ad5422-1-1.tsv': lines(
      [0, 'tool.start', 'other'],
      [-5000, 'tool.end', 'other'],
      [3000, 'turn.end'],
    ),
    'hud.tsv': lines([2000, 'hud.shown'], [9000, 'card.press', 'ok read'], [10_000, 'note.shown']),
  }
  // Act
  const found = await Promise.all([measured(olderHud), measured(neverUp), measured(clockSetBack)])
  // Assert
  expect(found).toEqual([
    'hud\t2400\t2400\t0\t0\t0\t2400\t0\t0\nfirst-page\t5000\t2400\t2600\t0\t0\t2400\t2600\t0\n',
    'first-page\t17000\t11000\t6000\t0\t0\t11000\t6000\t0\n',
    'hud\t1950\t1950\t0\t0\t0\t1950\t0\t0\nfirst-page\t9950\t2950\t7000\t0\t0\t2950\t7000\t0\nnext-prepared\t1000\t0\t1000\t0\t0\t0\t1000\t0\n',
  ])
})

// Value: protects=issue 80: the start is counted from the moment dw start began, though it makes its log later
//   fails_when=the bar's first 700 ms go under other tools, or the start goes on once dw start has ended
//   seam=the functions dw start calls, with a HUD that draws 700 ms into it; no_claim=a live HUD or model
test('dw timing counts startup under dw + HUD, from dw start until it exits', () => {
  // Arrange
  const scratch = makeScratch()
  const { dw } = scratch.call({ now: () => T + 900 })
  // Act
  timingBegin(dw, T, 'sess-start', 'gen-start')
  timingMark(dw, 'dw.hud', '', T + 700)
  timingCommandEnd(dw)
  const log = timingLines(scratch.at('timing'))
  // Assert
  expect(log.map(({ event }) => event)).toEqual(['dw.start', 'dw.in', 'dw.hud', 'dw.out'])
  expect(measure(log)).toEqual([
    {
      wait: 'hud',
      total: 700,
      commands: 700,
      outside: 0,
      dw: 700,
      webkit: 0,
      tools: 0,
      model: 0,
      answering: 0,
    },
  ])
})

// Value: protects=issue 80: every millisecond of a wait is in one stage, the first that holds (WebKit, then dw, then a tool
//   call, then the model), and the four add up to the total, as do commands and the rest
//   fails_when=a millisecond is in two stages or in none, the time before the wait is counted, dw commands that overlap are
//   added, or the page's drawing is counted as dw; no_claim=that dw and the HUD write these lines (U370, W179)
test('dw timing gives each stretch nine fields, and WebKit, dw, tools and the model add up to it with no time counted twice', async () => {
  // Arrange
  const stages: Log = {
    'turn-d1ad5422-1.tsv': lines(
      [0, 'tool.start', 'other'],
      [500, 'prompt', 'skill'],
      [1500, 'tool.end', 'other'],
      [1600, 'tool.start', 'other'],
      [2000, 'tool.end', 'other'],
      [5200, 'reply.first'],
    ),
    'dw.tsv': lines(
      [800, 'dw.in'],
      [1000, 'dw.in'],
      [1200, 'dw.out'],
      [1400, 'dw.out'],
      [2100, 'dw.in'],
      [2500, 'hud.page'],
      [2900, 'dw.page', 'front'],
      [3000, 'dw.out'],
      [4000, 'dw.in'],
      [4500, 'dw.out'],
    ),
    'hud.tsv': lines(
      [3100, 'hud.shown'],
      [4000, 'card.press', 'ok read'],
      [4500, 'note.shown'],
      [5000, 'mirror.sent'],
    ),
  }
  // Act
  const split = await measured(stages)
  // Assert: total = commands + outside = dw + WebKit + tools + model
  expect(split).toBe(
    'first-page\t2400\t1400\t1000\t1000\t400\t800\t200\t0\n' +
      'hud\t2600\t1400\t1200\t1100\t400\t800\t300\t0\n' +
      'next-prepared\t500\t0\t500\t500\t0\t0\t0\t0\n' +
      'question\t200\t0\t200\t0\t0\t0\t200\t0\n',
  )
})

// Value: protects=issue 80: while a walkthrough keeps a log, dw say writes dw.in as it begins and dw.out as it ends
//   fails_when=the log lacks the pair, or a dw say outside a walkthrough starts a program for a mark that has nowhere to go
test('dw say during a walkthrough writes dw.in and dw.out, and outside one starts no process for them', async () => {
  // Arrange
  const during = makeScratch()
  mkdirSync(during.at('timing'))
  const outside = makeScratch()
  const started: string[] = []
  const { dw } = outside.call()
  const noting: typeof dw = {
    ...dw,
    run: (program, ...rest) => (started.push(program), dw.run(program, ...rest)),
  }
  // Act
  const inWalkthrough = await during.dw('say', 'x')
  timingCommandBegin(noting)
  const alone = await say(noting, ['y'])
  timingCommandEnd(noting)
  // Assert
  expect([inWalkthrough.status, alone]).toEqual([0, 0])
  expect(timingLines(during.at('timing')).map(({ event }) => event)).toEqual(['dw.in', 'dw.out'])
  expect(started).toEqual([])
  expect(existsSync(outside.at('timing'))).toBe(false)
})

// Value: protects=issue 80: a page that was handed to its web view and then rendered is hud.page and dw.page, in that order
//   fails_when=the hand-over is missing or dated as the render, or a mark is left; no_claim=that the HUD leaves them (U370)
test("a page's hand-over is hud.page and its render is dw.page, and both marks are taken away", async () => {
  // Arrange
  const scratch = makeScratch()
  const { dw } = scratch.call()
  markAt(scratch.at('timing/pages', `${BUILD}.in`), T + 32_400)
  markAt(scratch.at('timing/pages', BUILD), T + 32_800)
  // Act
  await timingPageShown(dw, 'front', scratch.at('explain/rendered', `${BUILD}.json`), 0)
  // Assert
  expect(scratch.read('timing/dw.tsv')).toBe('1797340032400\thud.page\t\n1797340032800\tdw.page\tfront\n')
  expect(readdirSync(scratch.at('timing/pages'))).toEqual([])
})

// Value: protects=issue 80: a page that came up with a problem is on screen: the wait after 次へ ends when it was drawn, and
//   its line says so. A page the HUD did not draw has no line, one it drew too late for dw explain names no problem, and one
//   its Record could not keep, which dw explain leaves before the HUD drew it, has its line too
//   fails_when=a page counts only when its dw explain ended with 0, any status but 0 reads as a problem, or dw looks for the
//   HUD's mark once; no_claim=that the HUD leaves its marks for a page with a problem (the bench's sessions show it)
test('a page that came up with a problem ends the wait after 次へ when it was drawn, and its line of the timing log says so; a page its record could not keep has a line too', async () => {
  // Arrange
  const scratch = makeScratch()
  scratch.write('timing/walkthrough', 'd1ad5422\n')
  scratch.write('timing/hud.tsv', lines([0, 'card.press', 'ok read']))
  scratch.write(
    'timing/turn-d1ad5422-1-1.tsv',
    lines([2000, 'tool.start', 'other'], [3000, 'tool.end', 'other']),
  )
  const mark = (build: string): string => scratch.at('timing/pages', build)
  markAt(mark('aaaa-1111'), T + 500)
  markAt(mark('cccc-3333'), T + 37_000)
  markAt(mark('dddd-4444'), T + 50_000)
  // The HUD draws the last page while dw waits for it
  let looks = 0
  const { dw } = scratch.call({
    sleep: () => {
      looks++
      if (looks === 3) markAt(mark('eeee-5555'), T + 60_000)
      return Promise.resolve()
    },
  })
  const shown = (build: string, status: number): Promise<void> =>
    timingPageShown(dw, 'front', scratch.at('explain/rendered', `${build}.json`), status)
  // Act: a page with a problem, one that was not drawn, the corrected page, one drawn too late, one its Record did not keep
  await shown('aaaa-1111', 1)
  await shown('bbbb-2222', 3)
  await shown('cccc-3333', 0)
  await shown('dddd-4444', 3)
  await shown('eeee-5555', 1)
  // Assert
  expect(scratch.read('timing/dw.tsv')).toBe(
    '1797340000500\tdw.page\tfront problem\n1797340037000\tdw.page\tfront\n' +
      '1797340050000\tdw.page\tfront\n1797340060000\tdw.page\tfront problem\n',
  )
  expect(measure(timingLines(scratch.at('timing')))).toEqual([
    {
      wait: 'next-prepared',
      total: 500,
      commands: 0,
      outside: 500,
      dw: 0,
      webkit: 0,
      tools: 0,
      model: 500,
      answering: 0,
    },
  ])
})

// Value: protects=issue 354: the first words written on the screen end the wait for the first explanation, for the next one
//   after 次へ and for an answer
//   fails_when=a walkthrough that explains by Annotations alone has no such row, or a later Annotation counts again
//   seam=a log written by hand; no_claim=when the HUD draws them
test('an Annotation ends the wait for the first explanation, for the next one and for an answer', async () => {
  // Arrange
  const log: Log = {
    'turn-d1ad5422-1797340000000-1.tsv': lines([0, 'prompt', 'skill']),
    'dw.tsv': lines(
      [1_000, 'dw.start'],
      [9_000, 'dw.annotate'],
      [12_000, 'dw.annotate'],
      [21_500, 'dw.annotate'],
      [32_000, 'dw.annotate'],
    ),
    'hud.tsv': lines([2_000, 'hud.shown'], [20_000, 'card.press', 'ok read'], [30_000, 'mirror.sent']),
  }
  // Act
  const rows = (await measured(log)).trimEnd().split('\n')
  // Assert
  expect(rows.map((row) => row.split('\t').slice(0, 2))).toEqual([
    ['hud', '2000'],
    ['first-page', '9000'],
    ['next-prepared', '1500'],
    ['question', '2000'],
  ])
})
