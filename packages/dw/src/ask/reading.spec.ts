import { utimesSync } from 'node:fs'
import path from 'node:path'

import { expect, test } from 'vitest'

import { notesAreShown, plainNoteOf, showsNotes } from '../note/testing.ts'
import { eventually, SESSION, type Outcome, type Scratch } from '../testing/scratch.ts'
import { acknowledge, asking, type CardJson, cardOf, cardWalkthrough, press, send, YES } from './testing.ts'

/** A wait that ends at once and leaves its card. */
const LEAVES_CARD = { env: { DW_ASK_WAIT: '0' } }

/** What a card asks: its words, its answers, its buttons, and whether it is a reading card. */
const asks = ({ text, ok, no, buttons, read }: CardJson): unknown[] => [text, ok, no, buttons, read]

/** The card that `dw wait-user` with ARGS puts on the HUD. */
async function cardFor(scratch: Scratch, ...args: string[]): Promise<CardJson> {
  await scratch.start(['wait-user', ...args], LEAVES_CARD).done
  return cardOf(scratch)!
}

// Value: protects=the reading card has 次へ alone and the buttons of the HUD's reader
//   fails_when=--read is a word of the question, a label is missing, or read is not in the card
//   no_claim=how the HUD draws it, and Playground, which it has for code alone (issue 238)
test('dw wait-user --read opens the reading card: 次へ alone and the feedback buttons 読んでいます and Playground', async () => {
  // Arrange
  const { scratch } = cardWalkthrough()
  // Act
  const { card, done } = await asking(scratch, ['wait-user', '--read', 'ページ 3 を読んでください'])
  press(scratch, card)
  const { status } = await done
  const forCode = await cardFor(scratch, '--read', '--playground', 'ページ 4 を読んでください')
  // Assert
  expect([status, asks(card)]).toEqual([0, ['ページ 3 を読んでください', '次へ', '', ['読んでいます'], true]])
  expect(asks(forCode)).toEqual([
    'ページ 4 を読んでください',
    '次へ',
    '',
    ['読んでいます', 'Playground'],
    true,
  ])
})

// Value: protects=the button 質問 leaves the wait alone whatever the order of the options (#96)
//   fails_when=a second answer comes back beside 次へ; no_claim=the press
test.each([
  ['before', ['--no', '今日はここまで', '--read', 'X']],
  ['after', ['--read', 'X', '--no', '今日はここまで']],
])("--no %s --read is refused with the reading card's rule", async (_order, args) => {
  // Arrange
  const { scratch } = cardWalkthrough()
  // Act
  const { status, output } = await scratch.dw('wait-user', ...args)
  // Assert
  expect([status, output]).toEqual([
    1,
    'dw: --no does not go with --read: a reading card has one answer, 次へ. Ask a question with 質問\n',
  ])
  expect(cardOf(scratch)).toBeUndefined()
})

/** A reading card that its wait left open, and a new wait for it. */
async function waitAgain(): Promise<{ scratch: Scratch; line: string; left: number; again: Outcome }> {
  const { scratch } = cardWalkthrough()
  const { status: left } = await scratch.start(
    ['wait-user', '--read', 'ページ 4 を読んでください'],
    LEAVES_CARD,
  ).done
  const { pid, card, done } = await asking(scratch, ['wait-user', '--wait'])
  const line = scratch.read('bridge/ask-started')!.replace(`${pid} ${card.id}`, '<pid> <card>')
  press(scratch, card)
  return { scratch, line, left, again: await done }
}

test('the Bridge sees a new wait on the original reading card', async () => {
  // Act
  const { line } = await waitAgain()
  // Assert
  expect(line).toBe(`${SESSION} <pid> <card> 0`)
})

// Value: protects=--wait takes the card's own words; fails_when=it loses the label of 次へ or that it is a reading card
test('dw wait-user --wait accepts 次へ on the original reading card', async () => {
  // Act
  const { left, again } = await waitAgain()
  // Assert
  expect([left, again.status, again.output]).toEqual([75, 0, YES])
})

// Value: protects=an Answer in the Mirror stays when no wait began; fails_when=the Bridge sees a wait before there is a waiter
test('a missing or already answered card never signals wait entry to the Bridge', async () => {
  // Arrange
  const { scratch } = cardWalkthrough()
  // Act
  const missing = await scratch.dw('ask', '--wait')
  scratch.write('ask.json', '{"id":"already","text":"answered"}\n')
  scratch.write('ask-answer.already', 'already ok\n')
  const answered = await scratch.dw('ask', '--wait')
  // Assert
  expect([missing.status, missing.output]).toEqual([1, 'dw: no pending question to wait for\n'])
  expect(answered.status).toBe(0)
  expect(scratch.read('bridge/ask-started')).toBeUndefined()
})

// Value: protects=a card for the user's own step is no reading card; fails_when=it has read or the reading card's buttons,
//   or its second answer is a pause
test("できない・中断 on a card for the user's own step still asks what happened", async () => {
  // Arrange
  const { scratch } = cardWalkthrough()
  const { card, done } = await asking(scratch, ['wait-user', 'ログインしてください'])
  // Act
  press(scratch, card, 'no')
  const { status, output } = await done
  // Assert
  expect(asks(card)).toEqual(['ログインしてください', '完了しました', 'できない・中断', [], undefined])
  expect([status, output]).toEqual([
    1,
    '❌ できない・中断: the user declined / could not do it: ask on the HUD what happened\n',
  ])
})

// Value: protects=the reading card's own labels go in once every option is read
//   fails_when=they write over a label given before --read, or a button lands before 読んでいます
test('--ok and --button beside --read, before it and after it, rename the answers and add a button', async () => {
  // Arrange
  const { scratch } = cardWalkthrough()
  // Act
  const after = await cardFor(scratch, '--read', 'X', '--ok', '読みました', '--button', 'あとで')
  const before = await cardFor(scratch, '--ok', '読みました', '--button', 'あとで', '--read', 'X')
  // Assert
  const wanted = ['X', '読みました', '', ['読んでいます', 'あとで'], true]
  expect([asks(after), asks(before)]).toEqual([wanted, wanted])
})

// Value: protects=a question from the Mirror is answered first, and the card stays for --wait
//   fails_when=the card ignores it, goes, or loses read; no_claim=the Bridge's delivery
test('a message from the mirror while a reading card is open ends the wait with 76 and leaves the card', async () => {
  // Arrange
  const { scratch } = cardWalkthrough()
  const { done } = await asking(scratch, ['wait-user', '--read', 'ページ 5 を読んでください'])
  // Act
  acknowledge(scratch, send(scratch, 'この関数は何を返しますか'))
  const { status, stderr } = await done
  // Assert
  expect([status, cardOf(scratch)?.read]).toEqual([76, true])
  expect(stderr).toContain('read it and answer it first')
})

test('dw ask takes no --read', async () => {
  // Arrange
  const { scratch } = cardWalkthrough()
  // Act
  const { status, output } = await scratch.dw('ask', '--read', '読んだら押してください')
  // Assert
  expect([status, output, cardOf(scratch)]).toEqual([1, 'dw: dw ask takes no --read\n', undefined])
})

// Value: protects=issue 81: a card for a step says which one of how many: a count that the agent typed was wrong once the run
//   grew
//   fails_when=the card has a total that the run has not, or the name of another step; no_claim=how the HUD draws it
test('dw wait-user --read --step names the step of the Note on screen and its count from the run, with the total only for a planned run', async () => {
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
  const planned = await cardFor(scratch, '--read', '--step')
  const withWords = await cardFor(scratch, '--read', '--step', '読み終えたら 次へ')
  scratch.write('step', '計画のない節')
  await scratch.dw('note', '一つ目', '--step', 'First')
  await scratch.dw('note', '二つ目', '--step', 'Second')
  const unplanned = await cardFor(scratch, '--read', '--step')
  // The Note on screen is the one to read, also when it is not the step the run is at
  await scratch.dw('note', '一つ目を直した', '--step', 'First（直した）', '--replace', '1')
  const rewritten = await cardFor(scratch, '--read', '--step')
  // Assert
  expect([planned, withWords, unplanned, rewritten].map(({ text }) => text)).toEqual([
    'ステップ 3/5「RuleC」のメモを読んでください',
    'ステップ 3/5「RuleC」のメモを読んでください 読み終えたら 次へ',
    'ステップ 2「Second」のメモを読んでください',
    'ステップ 1「First（直した）」のメモを読んでください',
  ])
  expect(asks(planned).slice(1)).toEqual(['次へ', '', ['読んでいます'], true])
})

/** Runs `dw wait-user` with ARGS and says whether it refused them for WHY without a card. */
async function isRefused(scratch: Scratch, why: string, ...args: string[]): Promise<boolean> {
  scratch.write('ask.json', '')
  const { status, stderr } = await scratch.start(['wait-user', ...args], LEAVES_CARD).done
  return status === 1 && stderr.includes(why) && scratch.read('ask.json') === ''
}

// Value: protects=no card asks the user to read a step that is not on the screen
//   fails_when=the card names step 2 beside an aside or a closed Note, has an empty name, or names a step of an earlier
//   section; seam=note-shown.json goes as the HUD takes it at ×
test('dw wait-user --read --step opens no card while an aside shows, after the Note was closed, or in a new section, and --step needs --read', async () => {
  // Arrange: the HUD shows each Note once, so one that is closed stays closed
  const { scratch, hud } = cardWalkthrough()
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
  const besideAnAside = await isRefused(scratch, NO_STEP, '--read', '--step')
  await scratch.dw('note', '二つ目', '--step', 'Second')
  const shownAgain = await cardFor(scratch, '--read', '--step')
  closed = plainNoteOf(scratch)!.id
  scratch.write('explain/note-shown.json', '{}')
  const afterClose = await isRefused(scratch, NO_STEP, '--read', '--step')
  await scratch.dw('note', '二つ目をもう一度', '--step', 'Second', '--replace', '2')
  scratch.write('step', '次の節')
  const inNewSection = await isRefused(scratch, NO_STEP, '--read', '--step')
  const withoutRead = await isRefused(scratch, '--step goes with --read', '--step', '手順')
  // Assert
  expect([besideAnAside, afterClose, inNewSection, withoutRead]).toEqual([true, true, true, true])
  expect(shownAgain.text).toBe('ステップ 2「Second」のメモを読んでください')
})

/** Seconds since 1970 of a press on Playground, and its reminder. */
const PRESSED = 1_765_775_100
const at = new Date(PRESSED * 1000)
const REMINDER = `↩ Playground since ${[at.getHours(), at.getMinutes()].map((part) => String(part).padStart(2, '0')).join(':')}: check what the walkthrough set up (branch, files, services, debug sessions, data, windows) before the next step\n`

/** The mark that the HUD writes at the first press of Playground on a card. */
const pressPlayground = (scratch: Scratch, card: string): string =>
  scratch.write('ask-playground', `${card} ${PRESSED}`)

// Value: protects=issue 74: the agent hears after the answer that the user had something prepared that runs the code
//   fails_when=dw reads no mark, prints the line elsewhere, or leaves the mark for the next answer
//   no_claim=the HUD's writing of the mark
test('after a Playground press, 次へ and a resumed reading pause print the reminder on the next line and use the mark up', async () => {
  // Arrange
  const { scratch } = cardWalkthrough()
  // Act
  const first = await asking(scratch, ['wait-user', '--read', 'ページ 4 を読んでください'])
  pressPlayground(scratch, first.card.id)
  press(scratch, first.card)
  const next = await first.done
  const markAfterNext = scratch.read('ask-playground')
  // A reading card that an earlier HUD left has a second answer
  const older = '{"id":"older","read":true,"ok":"次へ","no":"今回はここまで","text":"次を試してください"}'
  scratch.write('ask.json', older)
  const second = await asking(scratch, ['wait-user', '--wait'])
  pressPlayground(scratch, 'older')
  press(scratch, second.card, 'no')
  const pause = await second.done
  // Assert
  expect([next.status, next.stdout, markAfterNext]).toEqual([0, `${YES}${REMINDER}`, undefined])
  expect([pause.status, pause.stdout, scratch.read('ask-playground')]).toEqual([
    1,
    `⏸ 今回はここまで: the user paused the reading: ask nothing. Say it on the bar and wait for their message\n${REMINDER}`,
    undefined,
  ])
})

test('dw wait-user --wait on a reading card left open prints the reminder of a Playground press', async () => {
  // Arrange
  const { scratch } = cardWalkthrough()
  const { id } = await cardFor(scratch, '--read', 'ページ 6 を読んでください')
  pressPlayground(scratch, id)
  // Act
  const { card, done } = await asking(scratch, ['wait-user', '--wait'])
  press(scratch, card)
  const { status, stdout } = await done
  // Assert
  expect([status, stdout]).toEqual([0, `${YES}${REMINDER}`])
})

// Value: protects=issues 74 and 185: a press on another card is no news for this one
//   fails_when=any mark gives a reminder or is removed at an answer, or a new card leaves the marks of the one before
test('a card without a Playground press prints no reminder, a mark of another card stays, and a new card removes the mark and the used mark', async () => {
  // Arrange
  const { scratch } = cardWalkthrough()
  // Act
  const { card, done } = await asking(scratch, ['wait-user', '--read', 'ページ 7 を読んでください'])
  pressPlayground(scratch, 'some-other-card')
  press(scratch, card)
  const { status, stdout } = await done
  const markOfOther = scratch.read('ask-playground')
  scratch.write('ask-playground-used', `some-other-card ${PRESSED}`)
  await cardFor(scratch, '--read', 'ページ 8 を読んでください')
  // Assert
  expect([status, stdout, markOfOther]).toEqual([0, YES, `some-other-card ${PRESSED}`])
  expect([scratch.read('ask-playground'), scratch.read('ask-playground-used')]).toEqual([
    undefined,
    undefined,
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
    dated(scratch.write('explain/note.json', `{"id":"n","seq":2,"code":"-",${fields}}`), '12:05')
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

const TEXT = '読んでください'
const NO_PLACE = `note: nothing is dark around this card: it names no place on the screen. Give the place with --anchor X,Y,W,H. --no-anchor: the text is about nothing on the screen.\n`
const NO_PLACE_BESIDE_PAGE = `note: nothing is dark around this card: it names no place on the screen. Give the place with --anchor X,Y,W,H, or run dw explain --show before a card for the page. --no-anchor: the text is about nothing on the screen.\n`

/** What stands on the screen, the card that comes, what it says of the page and of its place, and what the agent hears. */
const CARDS: [Shown[], string[], [boolean | undefined, number[] | null], string][] = [
  [['page'], ['wait-user', '--read', TEXT], [true, null], ''],
  [['page', 'older kept Note'], ['wait-user', '--read', TEXT], [true, null], ''],
  [['page', 'dimming is off'], ['wait-user', '--read', TEXT], [true, null], ''],
  [['page', 'aside'], ['wait-user', '--read', TEXT], [undefined, null], NO_PLACE_BESIDE_PAGE],
  [['page', 'back'], ['wait-user', '--read', TEXT], [undefined, null], NO_PLACE_BESIDE_PAGE],
  [['page', 'hide'], ['wait-user', '--read', TEXT], [undefined, null], NO_PLACE_BESIDE_PAGE],
  [['page', 'note with a place'], ['wait-user', '--read', TEXT], [undefined, null], ''],
  [['page', 'aside', 'show'], ['wait-user', '--read', TEXT], [true, null], ''],
  [['page', 'note without a place'], ['wait-user', '--read', TEXT], [undefined, null], NO_PLACE],
  [['page', 'kept Note right after the page'], ['wait-user', '--read', TEXT], [undefined, null], ''],
  [['page', 'note about nothing on the screen'], ['wait-user', '--read', TEXT], [undefined, null], ''],
  [['page'], ['wait-user', '--read', TEXT, '--no-anchor'], [undefined, null], ''],
  [['page'], ['wait-user', '--read', TEXT, '--anchor', '1,2,3,4'], [undefined, [1, 2, 3, 4]], ''],
  [['page'], ['ask', '続けますか'], [undefined, null], ''],
  [['page'], ['wait-user', 'ログインしてください'], [undefined, null], ''],
  [['older kept Note'], ['wait-user', '--read', TEXT], [undefined, null], ''],
  [[], ['wait-user', '--read', TEXT], [undefined, null], NO_PLACE],
  [[], ['wait-user', '--read', TEXT, '--no-anchor'], [undefined, null], ''],
  [['dimming is off'], ['wait-user', '--read', TEXT], [undefined, null], ''],
]

// Value: protects=issue 243: a reading card is for the page when the page is what the agent showed last, and only then; and
//   the agent hears of a place it forgot, once, and of nothing else
//   fails_when=a card after a Note, dw explain --back or a demonstration brings the page over what it explains, an older
//   kept Note holds the page back, a question counts, or the line comes beside a page, beside a Note with a place or with the
//   switch off; no_claim=what the HUD does with "page", and who writes explain/aside
test('a reading card is for the page when the page was shown last, and dw says in one line when nothing will be dark', async () => {
  // Act
  const seen: unknown[] = []
  for (const [shown, args] of CARDS) {
    const { scratch } = cardWalkthrough()
    shows(scratch, shown)
    const { stderr } = await scratch.start(args, LEAVES_CARD).done
    const { page, anchor } = cardOf(scratch)!
    seen.push([shown, args, [page, anchor], stderr.replace(/^⏳.*\n/m, '')])
  }
  // The card that is open keeps its own word on it: --wait says nothing
  const { scratch } = cardWalkthrough()
  shows(scratch, ['page', 'aside'])
  scratch.write('ask.json', '{"id":"open","text":"前のカード","read":true}\n')
  const again = await scratch.start(['wait-user', '--wait', '--read'], LEAVES_CARD).done
  // Assert
  expect(seen).toEqual(CARDS)
  expect(again.stderr).not.toContain('nothing is dark')
  expect(scratch.read('ask.json')).toBe('{"id":"open","text":"前のカード","read":true}\n')
})

/** What dw note says of a place, whether its file says that it needs none, and whether the next card is about an app. */
async function notePlace(
  before: Shown | 'card for a page' | undefined,
  ...args: string[]
): Promise<unknown[]> {
  const { scratch, hud } = cardWalkthrough()
  scratch.program('curl', 'exit 22')
  showsNotes(scratch, hud)
  if (before === 'card for a page') scratch.write('ask.json', '{"id":"c","page":true}')
  else if (before) shows(scratch, [before])
  const { status, stderr } = await scratch.dw('note', ...args)
  return [
    status,
    stderr.includes('nothing is dark around this Note'),
    plainNoteOf(scratch)!['noAnchor'],
    scratch.read('explain/aside') !== undefined,
  ]
}

// Value: protects=issue 243: dw note says the same of a Note without a place, and a card after a Note with a place brings no
//   page over that place, also once the user has closed the Note
//   fails_when=the line comes with --no-anchor, with --anchor, beside a page or while a card for a page is open, or the Note
//   does not keep that it needs none; no_claim=the Note with --code, whose place dw reads itself
test('dw note says when it names no place: not with --anchor or --no-anchor, nor beside a page; one with a place turns the next card to the app', async () => {
  // Act
  const plain = await notePlace(undefined, 'この行です')
  const placed = await notePlace(undefined, 'この行です', '--anchor', '1,2,3,4')
  const aboutNothing = await notePlace(undefined, '用意しています', '--no-anchor')
  const besidePage = await notePlace('page', '用意しています')
  const besideCard = await notePlace('card for a page', '用意しています')
  // Assert: the status, the line, noAnchor, and explain/aside
  expect([plain, placed, aboutNothing, besidePage, besideCard]).toEqual([
    [0, true, undefined, false],
    [0, false, undefined, true],
    [0, false, true, false],
    [0, false, undefined, false],
    [0, false, undefined, false],
  ])
})

// Value: protects=issue 243: --no-anchor beside a place is a mistake that the agent hears of before anything shows, also for
//   a prepared Note
//   fails_when=one of the two wins without a word, a question takes --no-anchor, or the open card is written over
test('--no-anchor with a place, or on a card that is not a new one to read, is refused, and the open card stays', async () => {
  // Arrange
  const { scratch } = cardWalkthrough()
  shows(scratch, ['page'])
  const open = '{"id":"open","text":"前のカード","read":true}\n'
  scratch.write('ask.json', open)
  const calls: [string, string][] = [
    ['wait-user --read x --no-anchor --anchor 1,2,3,4', 'leave out --anchor, or leave out --no-anchor'],
    ['ask x --no-anchor', '--no-anchor goes with --read'],
    ['wait-user --wait --no-anchor', '--no-anchor goes with --read'],
    ['wait-user --wait --read --no-anchor', '--no-anchor goes with --read'],
    ['note x --no-anchor --anchor 1,2,3,4', 'leave out --anchor and --code'],
    ['wait-user --read x --then note x --no-anchor --anchor 1,2,3,4', 'leave out --anchor and --code'],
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
//   card and after the press alone
//   fails_when=dw.out comes when the command ends, or a second one is written at its end
//   no_claim=a real card on a real HUD (the bench)
test('a wait of 3 s and the note after it count under dw only what came after the press', async () => {
  // Arrange
  const { scratch, hud } = cardWalkthrough()
  scratch.program('curl', 'exit 22')
  showsNotes(scratch, hud)
  scratch.write('timing/dw.tsv', `${Date.now()}\tdw.start\t\n`)
  // Act
  const { card, done } = await asking(scratch, ['wait-user', '--read', 'read this'])
  await new Promise((resolve) => setTimeout(resolve, 3000))
  scratch.write('timing/hud.tsv', `${Date.now()}\tcard.press\tok read\n`)
  press(scratch, card)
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
