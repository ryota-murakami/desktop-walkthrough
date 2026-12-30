import { utimesSync } from 'node:fs'
import path from 'node:path'

import { expect, test } from 'vitest'

import { notesAreShown, plainNoteOf, showsNotes } from '../note/testing.ts'
import { SESSION, type Outcome, type Scratch } from '../testing/scratch.ts'
import {
  acknowledge,
  asking,
  type DialogJson,
  dialogOf,
  dialogWalkthrough,
  press,
  send,
  YES,
} from './testing.ts'

/** A wait that ends at once and leaves its Dialog. */
const LEAVES_DIALOG = { env: { DW_ASK_WAIT: '0' } }

/** What a Dialog asks: its words, its answers, its buttons, and whether it is a Next dialog. */
const asks = ({ text, ok, no, buttons, read }: DialogJson): unknown[] => [text, ok, no, buttons, read]

/** The Dialog that `dw wait-user` with ARGS puts on the HUD. */
async function dialogFor(scratch: Scratch, ...args: string[]): Promise<DialogJson> {
  await scratch.start(['wait-user', ...args], LEAVES_DIALOG).done
  return dialogOf(scratch)!
}

const PAGE = 'explain/pages/001.md'
const NOTE = '{"id":"n","seq":2,"anchor":[1,2,3,4]'
/** What the agent showed last, as files of the state folder: each explains code. */
const EXPLAINS_CODE: [string, Record<string, string>][] = [
  ['a Note of dw note --code', { 'explain/note.json': `${NOTE},"lines":"L3","linesChecked":true}` }],
  [
    'a Note whose text has a code block',
    { 'explain/note.json': `${NOTE}}`, 'explain/note.md': '```php\necho 1;\n```\n' },
  ],
  ['a page with a code block', { [PAGE]: '```ts\nconst total = 1\n```\n' }],
  ['a page with a code link', { [PAGE]: '[a.ts](https://github.com/acme/shop/blob/main/a.ts#L3)\n' }],
  ['the Note of a Pause', { 'explain/note.json': `${NOTE},"step":1}`, 'debug/note-pause': 's n a.ts:3\n' }],
]

// Value: protects=issues 316 and 354: a Next dialog has 次へ alone and words of dw's own: the page's number with 読んでいます,
//   else the plain question, whatever stands beside it
//   fails_when=a label is missing, read is not in the Dialog, or code beside the Dialog puts another button or a field about
//   it on the Dialog
//   seam=the Notes and pages are written as dw leaves them; no_claim=how the HUD draws the Dialog (W98, W228)
test('dw wait-user --next asks for 次へ alone, with 読んでいます beside a page or a Note, and names the page by its number', async () => {
  // Arrange
  const { scratch } = dialogWalkthrough()
  // Act
  const { dialog, done } = await asking(scratch, ['wait-user', '--next'])
  press(scratch, dialog)
  const { status } = await done
  const besideCode: unknown[] = []
  for (const [name, files] of EXPLAINS_CODE) {
    const { scratch: other } = dialogWalkthrough()
    other.record()
    for (const [file, text] of Object.entries(files)) other.write(file, text)
    if (files['explain/note.json']) other.write('explain/note-shown.json', '{"id":"n"}')
    const beside = await dialogFor(other, '--next')
    besideCode.push([name, asks(beside), 'code' in beside, other.journal().trimEnd().split('\n').at(-1)])
  }
  // Assert
  expect([status, asks(dialog)]).toEqual([0, ['続けますか', '次へ', '', [], true]])
  expect(besideCode).toEqual(
    EXPLAINS_CODE.map(([name]) =>
      name.startsWith('a page')
        ? [
            name,
            ['Explainer のページ 1 を読み終えたら', '次へ', '', ['読んでいます'], true],
            false,
            expect.stringMatching(/Explainer のページ 1 を読み終えたら（次へ／読んでいます）$/),
          ]
        : [
            name,
            ['続けますか', '次へ', '', ['読んでいます'], true],
            false,
            expect.stringMatching(/続けますか（次へ／読んでいます）$/),
          ],
    ),
  )
})

// Value: protects=a question goes through the Mirror and leaves the Dialog open, whatever the order of the options (#96)
//   fails_when=a second answer comes back beside 次へ; no_claim=the press
test.each([
  ['before', ['--no', '今日はここまで', '--next']],
  ['after', ['--next', '--no', '今日はここまで']],
])("--no %s --next is refused with the Next dialog's rule", async (_order, args) => {
  // Arrange
  const { scratch } = dialogWalkthrough()
  // Act
  const { status, output } = await scratch.dw('wait-user', ...args)
  // Assert
  expect([status, output]).toEqual([
    2,
    'dw: --no does not go with --next: a Next dialog has one answer, 次へ. The user asks in the Mirror\n',
  ])
  expect(dialogOf(scratch)).toBeUndefined()
})

/** A Next dialog that its wait left open, and a new wait for it. */
async function waitAgain(): Promise<{ scratch: Scratch; line: string; left: number; again: Outcome }> {
  const { scratch } = dialogWalkthrough()
  const { status: left } = await scratch.start(['wait-user', '--next'], LEAVES_DIALOG).done
  const { pid, dialog, done } = await asking(scratch, ['wait-user', '--wait'])
  const line = scratch.read('bridge/ask-started')!.replace(`${pid} ${dialog.id}`, '<pid> <dialog>')
  press(scratch, dialog)
  return { scratch, line, left, again: await done }
}

test('the Bridge sees a new wait on the original Next dialog', async () => {
  // Act
  const { line } = await waitAgain()
  // Assert
  expect(line).toBe(`${SESSION} <pid> <dialog> 0`)
})

// Value: protects=--wait takes the Dialog's own words; fails_when=it loses the label of 次へ or that it is a Next dialog
test('dw wait-user --wait accepts 次へ on the original Next dialog', async () => {
  // Act
  const { left, again } = await waitAgain()
  // Assert
  expect([left, again.status, again.output]).toEqual([75, 0, YES])
})

// Value: protects=an Answer in the Mirror stays when no wait began; fails_when=the Bridge sees a wait before there is a waiter
test('a missing or already answered Dialog never signals wait entry to the Bridge', async () => {
  // Arrange
  const { scratch } = dialogWalkthrough()
  // Act
  const missing = await scratch.dw('ask', '--wait')
  scratch.write('ask.json', '{"id":"already","text":"answered"}\n')
  scratch.write('ask-answer.already', 'already ok\n')
  const answered = await scratch.dw('ask', '--wait')
  // Assert
  expect([missing.status, missing.output]).toEqual([
    77,
    'dw: no pending question to wait for. A press while nobody waited comes as a message of the HUD: read it, or go on from what the HUD shows now\n',
  ])
  expect(answered.status).toBe(0)
  expect(scratch.read('bridge/ask-started')).toBeUndefined()
})

// Value: protects=a Dialog for the user's own step is no Next dialog; fails_when=it has read or the Next dialog's buttons,
//   or its second answer is a pause
test("できない・中断 on a Dialog for the user's own step still asks what happened", async () => {
  // Arrange
  const { scratch } = dialogWalkthrough()
  const { dialog, done } = await asking(scratch, ['wait-user', 'ログインしてください'])
  // Act
  press(scratch, dialog, 'no')
  const { status, output } = await done
  // Assert
  expect(asks(dialog)).toEqual(['ログインしてください', '完了しました', 'できない・中断', [], undefined])
  expect([status, output]).toEqual([
    1,
    '❌ できない・中断: the user declined / could not do it: ask on the HUD what happened\n',
  ])
})

// Value: protects=the Next dialog's own labels go in once every option is read
//   fails_when=they write over a label given before --next
test('--ok and --button beside --next, before it and after it, rename the answers and add a button', async () => {
  // Arrange
  const { scratch } = dialogWalkthrough()
  // Act
  const after = await dialogFor(scratch, '--next', '--ok', '読みました', '--button', 'あとで')
  const before = await dialogFor(scratch, '--ok', '読みました', '--button', 'あとで', '--next')
  // Assert
  const wanted = ['続けますか', '読みました', '', ['あとで'], true]
  expect([asks(after), asks(before)]).toEqual([wanted, wanted])
})

// Value: protects=a question from the Mirror is answered first, and the Dialog stays for --wait
//   fails_when=the Dialog ignores it, goes, or loses read; no_claim=the Bridge's delivery
test('a message from the mirror while a Next dialog is open ends the wait with 76 and leaves the Dialog', async () => {
  // Arrange
  const { scratch } = dialogWalkthrough()
  const { done } = await asking(scratch, ['wait-user', '--next'])
  // Act
  acknowledge(scratch, send(scratch, 'この関数は何を返しますか'))
  const { status, stderr } = await done
  // Assert
  expect([status, dialogOf(scratch)?.read]).toEqual([76, true])
  expect(stderr).toContain('read it and answer it first')
})

test('dw ask takes no --next', async () => {
  // Arrange
  const { scratch } = dialogWalkthrough()
  // Act
  const { status, output } = await scratch.dw('ask', '--next')
  // Assert
  expect([status, output, dialogOf(scratch)]).toEqual([2, 'dw: dw ask takes no --next\n', undefined])
})

// Value: protects=issue 81: a Dialog for a step says which one of how many: a count that the agent typed was wrong once the run
//   grew
//   fails_when=the Dialog has a total that the run has not, or the name of another step; no_claim=how the HUD draws it
test('dw wait-user --next --step names the step of the Note on screen and its count from the run, with the total only for a planned run', async () => {
  // Arrange
  const { scratch } = notesAreShown('注文の検証')
  const plan = scratch.writeAt(
    path.join(scratch.folder, 'planned-steps.txt'),
    'ControllerA\r\n\r\nServiceB\nRuleC\nRepoD\nModelE',
  )
  await scratch.dw('note', '一つ目', '--step', 'ControllerA', '--planned', plan)
  await scratch.dw('note', '二つ目', '--step', 'ServiceB')
  await scratch.dw('note', '三つ目', '--step', 'RuleC')
  // Act
  const planned = await dialogFor(scratch, '--next', '--step')
  scratch.write('step', '計画のない節')
  await scratch.dw('note', '一つ目', '--step', 'First')
  await scratch.dw('note', '二つ目', '--step', 'Second')
  const unplanned = await dialogFor(scratch, '--next', '--step')
  // The Note on screen is the one to read, also when it is not the step the run is at
  await scratch.dw('note', '一つ目を直した', '--step', 'First（直した）', '--replace', '1')
  const rewritten = await dialogFor(scratch, '--next', '--step')
  // Assert
  expect([planned, unplanned, rewritten].map(({ text }) => text)).toEqual([
    'Stepper 3/5「RuleC」',
    'Stepper 2「Second」',
    'Stepper 1「First（直した）」',
  ])
  expect(asks(planned).slice(1)).toEqual(['次へ', '', ['読んでいます'], true])
})

/** Runs `dw wait-user` with ARGS and says whether it refused them for WHY without a Dialog. */
async function isRefused(scratch: Scratch, why: string, ...args: string[]): Promise<boolean> {
  scratch.write('ask.json', '')
  const { status, stderr } = await scratch.start(['wait-user', ...args], LEAVES_DIALOG).done
  return status === 2 && stderr.includes(why) && scratch.read('ask.json') === ''
}

// Value: protects=no Dialog asks the user to read a step that is not on the screen
//   fails_when=the Dialog names step 2 beside an aside or a closed Note, has an empty name, or names a step of an earlier
//   section; seam=note-shown.json goes as the HUD takes it at ×
test('dw wait-user --next --step opens no Dialog while an aside shows, after the Note was closed, or in a new section, and --step needs --next', async () => {
  // Arrange: the HUD shows each Note once, so one that is closed stays closed
  const { scratch, hud } = dialogWalkthrough()
  let closed = ''
  hud.also(() => {
    const id = plainNoteOf(scratch)?.id
    if (id !== undefined && id !== closed)
      scratch.write('explain/note-shown.json', JSON.stringify({ id, frame: [10, 20, 460, 236] }))
  })
  scratch.program('curl', 'exit 22')
  scratch.write('step', '計画のない節')
  const NO_STEP = 'the Note on screen is no step of this section'
  // Act
  await scratch.dw('note', '一つ目', '--step', 'First')
  await scratch.dw('note', '脇道', '--title', '補足')
  const besideAnAside = await isRefused(scratch, NO_STEP, '--next', '--step')
  await scratch.dw('note', '二つ目', '--step', 'Second')
  const shownAgain = await dialogFor(scratch, '--next', '--step')
  closed = plainNoteOf(scratch)!.id
  scratch.write('explain/note-shown.json', '{}')
  const afterClose = await isRefused(scratch, NO_STEP, '--next', '--step')
  await scratch.dw('note', '二つ目をもう一度', '--step', 'Second', '--replace', '2')
  scratch.write('step', '次の節')
  const inNewSection = await isRefused(scratch, NO_STEP, '--next', '--step')
  const withoutNext = await isRefused(scratch, '--step goes with --next', '--step', '手順')
  // Assert
  expect([besideAnAside, afterClose, inNewSection, withoutNext]).toEqual([true, true, true, true])
  expect(shownAgain.text).toBe('Stepper 2「Second」')
})

// Value: protects=a Next dialog that an earlier version left has a second answer, and its press asks nothing of the user
//   fails_when=the press reads as "could not do it", so the agent asks what happened; no_claim=which versions wrote one
test('the second answer of a Next dialog that an earlier version left pauses the reading', async () => {
  // Arrange
  const { scratch } = dialogWalkthrough()
  const older = '{"id":"older","read":true,"ok":"次へ","no":"今回はここまで","text":"次を試してください"}'
  scratch.write('ask.json', older)
  // Act
  const { dialog, done } = await asking(scratch, ['wait-user', '--wait'])
  press(scratch, dialog, 'no')
  const { status, stdout } = await done
  // Assert
  expect([status, stdout]).toEqual([
    1,
    '⏸ 今回はここまで: the user paused the reading: ask nothing. Say it on the bar and wait for their message\n',
  ])
})

/** What the agent showed, as dw and the HUD leave it on file. Each word stands for one thing. */
type Shown =
  /** The page, of 12:00 */
  | 'page'
  /** The agent has turned to an app since */
  | 'aside'
  /** Asked of the panel, and not read by the HUD yet */
  | 'back'
  | 'hide'
  | 'show'
  /** A Note of 12:05, with a place, without one, and with the word that it is about none */
  | 'note with a place'
  | 'note without a place'
  | 'note about nothing on the screen'
  /** A kept Note of 11:00, and one of 5 ms after the page */
  | 'older kept Note'
  | 'kept Note right after the page'
  /** The user's switch for the dark layer */
  | 'dimming is off'

function shows(scratch: Scratch, all: readonly Shown[]): void {
  const dated = (file: string, time: string, ms = 0): void => {
    const then = new Date(new Date(`2026-12-23T${time}:00`).getTime() + ms)
    utimesSync(file, then, then)
  }
  const note = (fields: string): void => {
    dated(scratch.write('explain/note.json', `{"id":"n","seq":2,${fields}}`), '12:05')
    scratch.write('explain/note-shown.json', '{"id":"n"}')
  }
  const kept = (time: string, ms = 0): void => {
    dated(scratch.write('explain/kept/k.json', '{"id":"k","seq":1,"anchor":[1,2,3,4]}'), time, ms)
    scratch.write('explain/kept/k-shown.json', '{"id":"k"}')
  }
  const files: Record<Shown, () => void> = {
    page: () => dated(scratch.write('explain/pages/001.md', '# カートの合計\n'), '12:00'),
    aside: () => void scratch.write('explain/aside', ''),
    back: () => void scratch.write('explain/visibility-request', 'back'),
    hide: () => void scratch.write('explain/visibility-request', 'hide'),
    show: () => void scratch.write('explain/visibility-request', 'show'),
    'note with a place': () => note('"anchor":[1,2,3,4]'),
    'note without a place': () => note('"anchor":null'),
    'note about nothing on the screen': () => note('"anchor":null,"noAnchor":true'),
    'older kept Note': () => kept('11:00'),
    'kept Note right after the page': () => kept('12:00', 5),
    'dimming is off': () => void scratch.write('settings.json', '{"explain.dimming": 0}'),
  }
  for (const one of all) files[one]()
}

/** What stands on the screen, the Dialog that comes, and what it says of the page and of its place. */
const DIALOGS: [Shown[], string[], [boolean | undefined, number[] | null]][] = [
  [['page'], ['wait-user', '--next'], [true, null]],
  [
    ['page', 'older kept Note'],
    ['wait-user', '--next'],
    [true, null],
  ],
  [
    ['page', 'dimming is off'],
    ['wait-user', '--next'],
    [true, null],
  ],
  [
    ['page', 'aside'],
    ['wait-user', '--next'],
    [undefined, null],
  ],
  [
    ['page', 'back'],
    ['wait-user', '--next'],
    [undefined, null],
  ],
  [
    ['page', 'hide'],
    ['wait-user', '--next'],
    [undefined, null],
  ],
  [
    ['page', 'note with a place'],
    ['wait-user', '--next'],
    [undefined, null],
  ],
  [
    ['page', 'aside', 'show'],
    ['wait-user', '--next'],
    [true, null],
  ],
  [
    ['page', 'note without a place'],
    ['wait-user', '--next'],
    [undefined, null],
  ],
  [
    ['page', 'kept Note right after the page'],
    ['wait-user', '--next'],
    [undefined, null],
  ],
  [
    ['page', 'note about nothing on the screen'],
    ['wait-user', '--next'],
    [undefined, null],
  ],
  [['page'], ['wait-user', '--next', '--no-anchor'], [undefined, null]],
  [['page'], ['wait-user', '--next', '--anchor', '1,2,3,4'], [undefined, [1, 2, 3, 4]]],
  [['page'], ['ask', '続けますか'], [undefined, null]],
  [['page'], ['wait-user', 'ログインしてください'], [undefined, null]],
  [['older kept Note'], ['wait-user', '--next'], [undefined, null]],
  [[], ['wait-user', '--next'], [undefined, null]],
  [[], ['wait-user', '--next', '--no-anchor'], [undefined, null]],
  [['dimming is off'], ['wait-user', '--next'], [undefined, null]],
]

// Value: protects=issue 243: a Next dialog is for the page when the page is what the agent showed last, and only then
//   fails_when=a Dialog after a Note, dw explain --back or a demonstration brings the page over what it explains, an older
//   kept Note holds the page back, or a question counts; no_claim=what the HUD does with "page", and who writes explain/aside
test('a Next dialog is for the page when the page was shown last, and for none after a Note, a demonstration or --back', async () => {
  // Act
  const seen: unknown[] = []
  for (const [shown, args] of DIALOGS) {
    const { scratch } = dialogWalkthrough()
    shows(scratch, shown)
    await scratch.start(args, LEAVES_DIALOG).done
    const { page, anchor } = dialogOf(scratch)!
    seen.push([shown, args, [page, anchor]])
  }
  // A page the user switched off is not on the screen
  const { scratch: switchedOff } = dialogWalkthrough()
  shows(switchedOff, ['page'])
  switchedOff.write('settings.json', '{"explain.on": 0}')
  await switchedOff.start(['wait-user', '--next'], LEAVES_DIALOG).done
  // The Dialog that is open keeps its own word on it
  const { scratch } = dialogWalkthrough()
  shows(scratch, ['page'])
  scratch.write('ask.json', '{"id":"open","text":"前の質問","read":true}\n')
  await scratch.start(['wait-user', '--wait', '--next'], LEAVES_DIALOG).done
  // Assert
  expect(seen).toEqual(DIALOGS)
  expect([dialogOf(switchedOff)?.text, dialogOf(switchedOff)?.page]).toEqual(['続けますか', undefined])
  expect(scratch.read('ask.json')).toBe('{"id":"open","text":"前の質問","read":true}\n')
})

/** What dw note says of a place, whether its file says that it needs none, and whether the next Dialog is about an app. */
async function notePlace(
  before: Shown | 'a Dialog for a page' | undefined,
  ...args: string[]
): Promise<unknown[]> {
  const { scratch, hud } = dialogWalkthrough()
  scratch.program('curl', 'exit 22')
  showsNotes(scratch, hud)
  if (before === 'a Dialog for a page') scratch.write('ask.json', '{"id":"c","page":true}')
  else if (before) shows(scratch, [before])
  const { status, stderr } = await scratch.dw('note', ...args)
  return [
    status,
    stderr.includes('nothing is dark around this Note'),
    plainNoteOf(scratch)!['noAnchor'],
    scratch.read('explain/aside') !== undefined,
  ]
}

// Value: protects=issue 243: dw note says the same of a Note without a place, and a Dialog after a Note with a place brings no
//   page over that place, also once the user has closed the Note
//   fails_when=the line comes with --no-anchor, with --anchor, beside a page or while a Dialog for a page is open, or the Note
//   does not keep that it needs none; no_claim=the Note with --code, whose place dw reads itself
test('dw note says when it names no place: not with --anchor or --no-anchor, nor beside a page; one with a place turns the next Dialog to the app', async () => {
  // Act
  const plain = await notePlace(undefined, 'この行です')
  const placed = await notePlace(undefined, 'この行です', '--anchor', '1,2,3,4')
  const aboutNothing = await notePlace(undefined, '用意しています', '--no-anchor')
  const besidePage = await notePlace('page', '用意しています')
  const besideDialog = await notePlace('a Dialog for a page', '用意しています')
  // Assert: the status, the line, noAnchor, and explain/aside
  expect([plain, placed, aboutNothing, besidePage, besideDialog]).toEqual([
    [0, true, undefined, false],
    [0, false, undefined, true],
    [0, false, true, false],
    [0, false, undefined, false],
    [0, false, undefined, false],
  ])
})

// Value: protects=issue 243: --no-anchor beside a place is a mistake that the agent hears of before anything shows, also for
//   a prepared Note
//   fails_when=one of the two wins without a word, a question takes --no-anchor, or the open Dialog is written over
test('--no-anchor with a place, or on a Dialog that is no new Next dialog, is refused, and the open Dialog stays', async () => {
  // Arrange
  const { scratch } = dialogWalkthrough()
  shows(scratch, ['page'])
  const open = '{"id":"open","text":"前の質問","read":true}\n'
  scratch.write('ask.json', open)
  const calls: [string, string][] = [
    ['wait-user --next --no-anchor --anchor 1,2,3,4', 'leave out --anchor, or leave out --no-anchor'],
    ['ask x --no-anchor', '--no-anchor goes with --next'],
    ['wait-user --wait --no-anchor', '--no-anchor goes with --next'],
    ['wait-user --wait --next --no-anchor', '--no-anchor goes with --next'],
    ['note x --no-anchor --anchor 1,2,3,4', 'leave out --anchor and --code'],
    ['wait-user --next --then note x --no-anchor --anchor 1,2,3,4', 'leave out --anchor and --code'],
  ]
  // Act
  const refused = await Promise.all(calls.map(([words]) => scratch.dw(...words.split(' '))))
  // Assert
  for (const [index, { status, output }] of refused.entries()) {
    expect(status).not.toBe(0)
    expect(output).toContain(calls[index]![1])
  }
  expect(scratch.read('ask.json')).toBe(open)
})

/** The times of an event in dw's timing log, in ms. */
const marks = (scratch: Scratch, event: string): number[] =>
  scratch
    .read('timing/dw.tsv')!
    .split('\n')
    .map((line) => line.split('\t'))
    .filter(([, name]) => name === event)
    .map(([time]) => Number(time))

// Value: protects=issue 80: the time the user reads is not dw's: the first page's time under dw holds what came before the
//   Dialog and after the press alone
//   fails_when=dw.out comes when the command ends, or a second one is written at its end
//   no_claim=a real Dialog on a real HUD (the bench)
test('a wait of 3 s and the note after it count under dw only what came after the press', async () => {
  // Arrange
  const { scratch, hud } = dialogWalkthrough()
  scratch.program('curl', 'exit 22')
  showsNotes(scratch, hud)
  scratch.write('timing/dw.tsv', `${Date.now()}\tdw.start\t\n`)
  // Act
  const { dialog, done } = await asking(scratch, ['wait-user', '--next'])
  await new Promise((resolve) => setTimeout(resolve, 3000))
  scratch.write('timing/hud.tsv', `${Date.now()}\tcard.press\tok read\n`)
  press(scratch, dialog)
  const waited = await done
  const noted = await scratch.dw('note', '# A note\n\nRead.')
  const { stdout } = await scratch.dw('timing', '--tsv')
  // Assert
  expect([waited.status, noted.status]).toEqual([0, 0])
  const [firstOut] = marks(scratch, 'dw.out')
  const [, secondIn] = marks(scratch, 'dw.in')
  expect(secondIn! - firstOut!).toBeGreaterThanOrEqual(2500)
  const [, total, , , byDw] = /^first-page.*$/m.exec(stdout)![0].split('\t').map(Number)
  expect(total).toBeGreaterThanOrEqual(2500)
  expect(byDw).toBeLessThanOrEqual(total! - 2000)
})

// Value: protects=issue 354: the Dialog of a step is as short as any other, and speaks of no Note that the user switched off
//   fails_when=a long name of a step makes the Dialog higher than its text has room for, or the step of a banner that is off
//   is named
test('dw wait-user --next --step cuts a long name of a step, and is refused while the banner is off', async () => {
  // Arrange
  const { scratch } = notesAreShown('注文の検証')
  await scratch.dw('note', '一つ目', '--step', '長'.repeat(200))
  // Act
  const { text } = await dialogFor(scratch, '--next', '--step')
  scratch.write('settings.json', '{"note.on": 0}')
  scratch.write('ask.json', '')
  const { status, stderr } = await scratch.start(['wait-user', '--next', '--step'], LEAVES_DIALOG).done
  // Assert
  expect(text).toBe(`Stepper 1「${'長'.repeat(52)}…」`)
  expect([status, stderr]).toEqual([78, expect.stringContaining('Note is OFF')])
  expect(scratch.read('ask.json')).toBe('')
})
