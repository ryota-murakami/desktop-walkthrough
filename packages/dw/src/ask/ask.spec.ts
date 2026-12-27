import { spawn } from 'node:child_process'
import { chmodSync, existsSync, readdirSync, rmSync, statSync } from 'node:fs'
import path from 'node:path'

import { expect, onTestFinished, test } from 'vitest'

import { contained } from '../exit.ts'
import { gate } from '../session/gate.ts'
import { eventually, makeScratch, SESSION, type Scratch } from '../testing/scratch.ts'
import { type OpenCard, takeAnswer } from './answer.ts'
import { ask as askCommand } from './command.ts'
import { acknowledge, asking, cardOf, cardWalkthrough, holdCard, press, send } from './testing.ts'

/** A clock that only a wait moves, for a limit of minutes. AT is told the time at each wait. */
function countedClock(at: (waited: number) => void = () => {}): {
  now: () => number
  sleep: (ms: number) => Promise<void>
  waited: () => number
} {
  const began = Date.now()
  let waited = 0
  return {
    now: () => began + waited,
    sleep: (ms) => {
      waited += ms
      if (waited > 250_000) throw new Error('the gate waits on')
      at(waited)
      return Promise.resolve()
    },
    waited: () => waited,
  }
}

/** How long WORK takes, in ms. */
async function timed(work: () => Promise<unknown>): Promise<number> {
  const from = performance.now()
  await work()
  return performance.now() - from
}

// Value: protects=the Bridge learns that dw waited, though the answer came before its next look
//   fails_when=bridge/ask-started is written only for a wait that lasts; no_claim=what the Bridge does with it
test('the Bridge can see that dw ask waited even after a quick reply', async () => {
  // Arrange
  const { scratch } = cardWalkthrough()
  const { pid, card, done } = await asking(scratch, ['ask', '高速応答テスト'])
  // Act
  press(scratch, card)
  await done
  // Assert
  expect(scratch.read('bridge/ask-started')).toBe(`${SESSION} ${pid} ${card.id} 0`)
})

// Value: protects=dw ask hears the press at once; fails_when=it looks for the answer every half second
//   no_claim=the time a click takes on the real card
test('dw ask returns promptly after ask-answer.<id> (under 500 ms)', async () => {
  // Arrange
  const { scratch } = cardWalkthrough()
  const { card, done } = await asking(scratch, ['ask', '高速応答テスト'])
  // Act
  const ms = await timed(() => {
    press(scratch, card)
    return done
  })
  // Assert
  expect((await done).status).toBe(0)
  expect(ms).toBeLessThan(500)
})

// Value: protects=the bar can say which answer was given; fails_when=the command writes narration or another label
//   no_claim=when the HUD shows it
test('dw ask publishes the chosen label for its own card without changing narration', async () => {
  // Arrange
  const { scratch } = cardWalkthrough()
  const { card, done } = await asking(scratch, ['ask', '続けますか'])
  // Act
  press(scratch, card)
  await done
  // Assert
  expect(scratch.read('bridge/status-card')).toBe(card.id)
  expect(JSON.parse(scratch.read('bridge/answered.json')!)).toEqual({
    id: card.id,
    label: '続ける',
    paused: false,
  })
  expect(scratch.read('status.txt')).toBeUndefined()
})

// Value: protects=the bar never shows the answer to a card that it no longer shows (issue 173)
//   fails_when=the receipt goes out for any card, or one of a paused reading says paused false
//   seam=the function that takes an answer: a card that lost the bar while its dw waits comes from no single command
//   no_claim=the HUD reading the receipt
test("dw writes an answer's receipt only while the bar shows its card, paused for a reading that an earlier HUD's card paused", () => {
  // Arrange
  const scratch = makeScratch()
  scratch.write('bridge/status-card', 'read-1')
  scratch.write('ask-answer.read-1', 'read-1 no\n')
  scratch.write('ask-answer.ask-2', 'ask-2 ok\n')
  scratch.age('ask-answer.read-1', 60)
  const pressedAt = statSync(scratch.at('ask-answer.read-1')).mtimeMs
  const { dw } = scratch.call()
  const reading: OpenCard = { id: 'read-1', kind: 'wait-user', ok: '次へ', no: '中断', read: true }
  const question: OpenCard = { id: 'ask-2', kind: 'ask', ok: '続ける', no: 'キャンセル', read: false }
  // Act
  const paused = takeAnswer(dw, reading)
  const receipt = scratch.read('bridge/answered.json')
  const datedAs = statSync(scratch.at('bridge/answered.json')).mtimeMs
  rmSync(scratch.at('bridge/answered.json'))
  const other = takeAnswer(dw, question)
  // Assert: the receipt has the time of the press, so newer narration wins
  expect([paused, JSON.parse(receipt!)]).toEqual(['no', { id: 'read-1', label: '中断', paused: true }])
  expect(datedAs).toBeCloseTo(pressedAt, -1)
  expect([other, scratch.read('bridge/answered.json')]).toEqual(['ok', undefined])
})

// Value: protects=a wait ends at its limit and leaves its card; fails_when=it ends early, or goes on
//   no_claim=how far past the limit a slow Mac carries it
test('DW_ASK_WAIT=2 dw ask ends with exit 75 after ~2 s (at least 1800 ms)', async () => {
  // Arrange
  const { scratch } = cardWalkthrough()
  let status = 0
  // Act
  const ms = await timed(async () => {
    const outcome = await scratch.start(['ask', '2秒上限テスト'], { env: { DW_ASK_WAIT: '2' } }).done
    status = outcome.status
    expect(outcome.stderr).toBe(
      "⏳ no answer after 2s (the question stays on the HUD; a later click arrives as a chat message): run 'dw ask --wait' to keep waiting, or end the turn\n",
    )
  })
  // Assert
  expect([status, cardOf(scratch)?.text]).toEqual([75, '2秒上限テスト'])
  expect(ms).toBeGreaterThanOrEqual(1800)
  expect(ms).toBeLessThan(15_000)
})

/**
 * dw ask on a clock of its own, whose HUD is gone from 1 s on for GONE_FOR seconds. The user answers at 14 s when they can.
 * Gives the status, what was said and the seconds that passed.
 */
async function askWhileHudIsGone(goneFor: number): Promise<[number, string, number]> {
  const scratch = makeScratch()
  scratch.own()
  scratch.write('hud.pid', String(process.pid))
  const began = Date.now()
  let now = began
  const sleep = (ms: number): Promise<void> => {
    now += ms
    const second = (now - began) / 1000
    const isThere = second < 1 || second >= 1 + goneFor
    if (isThere) scratch.write('hud.pid', String(process.pid))
    else rmSync(scratch.at('hud.pid'), { force: true })
    const card = cardOf(scratch)
    if (isThere && card && second >= 14) press(scratch, card)
    return Promise.resolve()
  }
  const { dw, printed } = scratch.call({ now: () => now, sleep })
  const status = await askCommand(dw, ['続けますか'])
  return [status, printed(), Math.round((now - began) / 1000)]
}

// Value: protects=a wait outlives a HUD that a new build replaces while the card is open; one that stays away ends it
//   fails_when=dw ask ends as soon as the HUD is not there, or never gives up
//   seam=the command as a function, on a clock of its own; no_claim=how long a new HUD takes to start
test('dw ask keeps waiting while the HUD is gone for 10 s and takes the answer after it, and ends with exit 3 after 15 s', async () => {
  // Act
  const back = await askWhileHudIsGone(10)
  const gone = await askWhileHudIsGone(1000)
  // Assert
  expect(back).toEqual([0, '✅ 続ける: the user answered yes / finished\n', 14])
  expect(gone).toEqual([3, '❓ the HUD closed before an answer: ask in the chat instead\n', 16])
})

// Value: protects=issue 80: a wait that runs as a background task ends with the answer, not with a limit
//   fails_when=it wakes the agent at the limit only to wait again, --wait takes the limit back, or it hears no Stop
test('dw wait-user --until-answered waits past its time limit for the answer, also for a card it waits for again, and ends at once with a stop', async () => {
  // Arrange
  const { scratch } = cardWalkthrough()
  const limit = { env: { DW_ASK_WAIT: '1' } }
  const stillWaits = async (running: { done: Promise<unknown> }): Promise<boolean> => {
    let isOver = false
    void running.done.then(() => (isOver = true))
    await new Promise((resolve) => setTimeout(resolve, 1500))
    return !isOver
  }
  // Act: the answer comes after the limit
  const first = await asking(scratch, ['wait-user', '読んでください', '--until-answered'], limit)
  const waitsOn = await stillWaits(first)
  press(scratch, first.card)
  const answered = await first.done
  // Act: a wait that ended at its limit leaves its card, which is waited for again without one, until Stop
  const limited = await scratch.start(['wait-user', '読んでください'], limit).done
  const again = await asking(scratch, ['wait-user', '--wait', '--until-answered'], limit)
  const waitsAgain = await stillWaits(again)
  scratch.write('bridge/stop', 'on')
  const stopped = await again.done
  // Assert
  expect([waitsOn, answered.status, limited.status, waitsAgain, stopped.status]).toEqual([
    true,
    0,
    75,
    true,
    130,
  ])
  expect(stopped.stderr).toBe('⏹ stopped by the user: do not continue, wait for their message\n')
})

// Value: protects=issue 80: a wait without a limit ends when nobody can answer its card any more
//   fails_when=the background task of a walkthrough that was replaced waits for ever, or a card that a press took for one
//   call ends the wait; no_claim=how soon it ends
test('dw wait-user --until-answered ends with exit 77 once its card is gone, and keeps waiting through a press that puts the card back', async () => {
  // Arrange
  const { scratch } = cardWalkthrough()
  const { done } = await asking(scratch, ['wait-user', '読んでください', '--until-answered'])
  let isOver = false
  void done.then(() => (isOver = true))
  // Act: a press takes the card for more than a second and puts it back
  const putBack = holdCard(scratch)
  await new Promise((resolve) => setTimeout(resolve, 1200))
  putBack()
  await new Promise((resolve) => setTimeout(resolve, 2500))
  const outlivesPress = !isOver
  // Act: dw start and dw end remove it
  rmSync(scratch.at('ask.json'))
  const { status, stderr } = await done
  // Assert
  expect([outlivesPress, status]).toEqual([true, 77])
  expect(stderr).toBe(
    '⏭ the card of this wait is gone (another dw go, dw end, dw act or a newer card took its place): do not wait for it again\n',
  )
})

const READ_FIRST =
  "✉️ the user sent a message from the HUD while the question was open: read it and answer it first. The question stays on the HUD: run 'dw wait-user --wait' afterwards to wait for it again\n"
const NOT_CONFIRMED = 'but delivery was not confirmed within 2 s'

// Value: protects=a message ends the wait as soon as the session has it, and the card stays
//   fails_when=the wait goes on, waits 2 s although the Bridge has said so, or takes the card away
//   no_claim=the Bridge's delivery (its word is written here)
test('dw wait-user exits 76 promptly on inbox growth + matching ack offset (under 1500 ms)', async () => {
  // Arrange
  const { scratch } = cardWalkthrough()
  const { done } = await asking(scratch, ['wait-user', '読んでください'])
  // Act
  const ms = await timed(() => {
    acknowledge(scratch, send(scratch))
    return done
  })
  // Assert
  const { status, stderr } = await done
  expect([status, stderr, cardOf(scratch)?.text]).toEqual([76, READ_FIRST, '読んでください'])
  expect(ms).toBeLessThan(1500)
})

// Value: protects=dw wait-user --wait takes an answer that came while nobody waited; fails_when=it forgets the question or
//   waits for another press
test('dw wait-user --wait after exit 76 returns an existing answer for the open question immediately (under 1500 ms)', async () => {
  // Arrange
  const { scratch } = cardWalkthrough()
  const { card, done } = await asking(scratch, ['wait-user', '読んでください'])
  acknowledge(scratch, send(scratch))
  await done
  scratch.write(`ask-answer.${card.id}`, `${card.id} ok\n`)
  let status = 1
  // Act
  const ms = await timed(async () => ({ status } = await scratch.dw('wait-user', '--wait')))
  // Assert
  expect(status).toBe(0)
  expect(ms).toBeLessThan(1500)
})

/** A message that comes while a card is open, about which the Bridge says ACK. Gives how the wait ended and after how long. */
async function messageWith(
  acks: (scratch: Scratch) => void,
  before?: string,
): Promise<{ status: number; stderr: string; ms: number }> {
  const { scratch } = cardWalkthrough()
  if (before !== undefined) acknowledge(scratch, send(scratch, before))
  const { done } = await asking(scratch, ['wait-user', '読んでください'])
  const ms = await timed(() => {
    acks(scratch)
    return done
  })
  const { status, stderr } = await done
  return { status, stderr, ms }
}

// Value: protects=the word of the Bridge about an earlier message does not count for a new one
//   fails_when=the wait ends early and says that the message arrived
test('stale ack with smaller offset does not count; dw wait-user exits 76 unconfirmed after ~2 s (at least 1800 ms)', async () => {
  // Act
  const { status, stderr, ms } = await messageWith((scratch) => void send(scratch), '古いメッセージ')
  // Assert
  expect(status).toBe(76)
  expect(stderr).toContain(NOT_CONFIRMED)
  expect(ms).toBeGreaterThanOrEqual(1800)
})

// Value: protects=the word of the Bridge about a later message does not count for the one before, which it gave up
//   fails_when=an offset past both messages is enough
test('ack with startOffset past skipped message does not confirm delivery; exits 76 unconfirmed after ~2 s (at least 1800 ms)', async () => {
  // Act
  const { status, stderr, ms } = await messageWith((scratch) => {
    const startOffset = send(scratch, '失敗メッセージA')
    acknowledge(scratch, send(scratch, '後続メッセージB'), { startOffset })
  })
  // Assert
  expect(status).toBe(76)
  expect(stderr).toContain(NOT_CONFIRMED)
  expect(ms).toBeGreaterThanOrEqual(1800)
})

// Value: protects=the word of the Bridge about Stop is none about a message; fails_when=its kind is not looked at
test('control ack does not count for inbox delivery; dw wait-user exits 76 after ~2 s (at least 1800 ms)', async () => {
  // Act
  const { status, ms } = await messageWith((scratch) =>
    acknowledge(scratch, send(scratch), { kind: 'control', startOffset: undefined }),
  )
  // Assert
  expect(status).toBe(76)
  expect(ms).toBeGreaterThanOrEqual(1800)
})

// Value: protects=an answer wins over a message whose delivery is still waited for
//   fails_when=the wait looks for no answer during those 2 s
test('answer written while waiting for inbox ack returns exit 0 before the 2 s deadline (under 1800 ms)', async () => {
  // Arrange
  const { scratch } = cardWalkthrough()
  const { card, done } = await asking(scratch, ['ask', 'ack待ち中の回答テスト'])
  // Act
  const ms = await timed(async () => {
    send(scratch)
    await new Promise((resolve) => setTimeout(resolve, 250))
    press(scratch, card)
    await done
  })
  // Assert
  expect((await done).status).toBe(0)
  expect(ms).toBeLessThan(1800)
})

// Value: protects=a press that came while ask-waiter was there is never lost
//   fails_when=the wait ends with 76 without another look for the answer once its line is gone
//   seam=the answer is written by a look at the line, as fast as this process can
test('answer written after matching-ack ask-waiter removal is returned promptly (under 1500 ms)', async () => {
  // Arrange: dw holds the lock of the card's files while it takes its line away; the answer comes before it lets it go
  const { scratch } = cardWalkthrough()
  const { card, done } = await asking(scratch, ['ask', '終了直前の回答テスト'])
  const release = scratch.hold('.ask-lock')
  // Act
  const ms = await timed(async () => {
    acknowledge(scratch, send(scratch))
    // The wait has seen the message by then, and waits for the lock
    await new Promise((resolve) => setTimeout(resolve, 400))
    press(scratch, card)
    release()
    await done
  })
  // Assert
  expect((await done).status).toBe(0)
  expect(ms).toBeLessThan(1500)
})

// Value: protects=dw gate goes on soon after the user stopped typing; fails_when=it looks once a second
//   no_claim=how long the HUD takes to say so
test('dw gate resumes promptly after typing flag is removed (under 1200 ms)', async () => {
  // Arrange
  const { scratch, hud } = cardWalkthrough()
  hud.typing(true)
  const gate = scratch.start(['gate'], { env: { DW_GATE_WAIT: '10' } })
  await eventually(() => gate.output().includes('the user is typing'))
  // Act
  const ms = await timed(() => {
    hud.typing(false)
    return gate.done
  })
  // Assert
  expect((await gate.done).status).toBe(0)
  expect(ms).toBeLessThan(1200)
})

// Value: protects=issue 124: the card carries its own line for the bar, and narration keeps its line and its time
//   fails_when=the line is missing, or the card writes status.txt; no_claim=the HUD showing it
test.each([
  ['ask', ['ask', '見えますか'], '❓ 確認待ち：見えますか（HUDの 続ける／キャンセル で答えてください）'],
  [
    'wait-user',
    ['wait-user', '--read', '読んでください'],
    '🙋 あなたの番：読んでください（終わったらHUDの「次へ」）',
  ],
])(
  'dw %s leaves status.txt unchanged through the answer to its Prompt card',
  async (_command, args, line) => {
    // Arrange
    const { scratch } = cardWalkthrough()
    scratch.write('status.txt', 'A\n')
    scratch.age('status.txt', 3600)
    const before = scratch.stamps('status.txt')
    // Act
    const { card, done } = await asking(scratch, args)
    press(scratch, card)
    const { status } = await done
    // Assert
    expect([status, card.line]).toEqual([0, line])
    expect(scratch.stamps('status.txt')).toEqual(before)
  },
)

// Value: protects=issue 71: a press or the bar never finds an empty ask.json, which reads as a question without a card
//   fails_when=dw opens ask.json itself for writing; seam=the file is looked at without a pause while dw writes it, for
//   ten cards; no_claim=a dw that is killed before its rename
test('while dw writes a card, ask.json is never an empty file: it is written to a name of its own and renamed', async () => {
  // Arrange
  const { scratch } = cardWalkthrough()
  const seen = new Set<string>()
  // Act: a big card, over the one before it
  for (let round = 1; round <= 10; round++) {
    const text = `${round}枚目 ${'書いている途中のカード'.repeat(2000)}`
    const asked = scratch.start(['ask', text], { env: { DW_ASK_WAIT: '0' } })
    let isOver = false
    void asked.done.then(() => (isOver = true))
    while (!isOver) {
      const file = scratch.at('ask.json')
      const isWhole = !existsSync(file) || cardIsWhole(scratch)
      seen.add(isWhole ? 'whole' : 'cut')
      await new Promise((resolve) => setImmediate(resolve))
    }
  }
  // Assert
  expect([...seen]).toEqual(['whole'])
  expect(cardOf(scratch)?.text).toContain('10枚目')
})

function cardIsWhole(scratch: Scratch): boolean {
  try {
    return cardOf(scratch)?.id !== undefined
  } catch {
    return false
  }
}

// Value: protects=issue 236: a card says where the thing it explains is, for the HUD to light
//   fails_when=the place is dropped, written as text, or kept from the card before; no_claim=what the HUD does with it
test('dw ask and dw wait-user --read hand the HUD the place of what the card explains (--anchor), and none without it', async () => {
  // Arrange
  const { scratch } = cardWalkthrough()
  const anchorOf = async (...args: string[]): Promise<number[] | null> => {
    await scratch.start(args, { env: { DW_ASK_WAIT: '0' } }).done
    return cardOf(scratch)!.anchor
  }
  // Act
  const asked = await anchorOf('ask', 'この行を消しますか', '--anchor', '10,20.5,300,40')
  const read = await anchorOf('wait-user', '--read', 'この関数を読んでください', '--anchor', '-5,0,30,40')
  const none = await anchorOf('ask', '続けますか')
  // Assert
  expect([asked, read, none]).toEqual([[10, 20.5, 300, 40], [-5, 0, 30, 40], null])
})

// Value: protects=issue 236: a place that is none is refused before a card shows
//   fails_when=the HUD would light a wrong place, or --wait takes a place that nothing reads
test('dw ask refuses an --anchor that is no place, and one with --wait, and leaves the open card as it was', async () => {
  // Arrange
  const { scratch } = cardWalkthrough()
  const open = '{"id":"open","text":"前のカード"}\n'
  scratch.write('ask.json', open)
  const wrong = ['1,2,3', '1,2,0,4', '1,2,3,-4', 'left']
  // Act
  const refused = await Promise.all(wrong.map((place) => scratch.dw('ask', 'x', '--anchor', place)))
  const again = await scratch.dw('ask', '--wait', '--anchor', '1,2,3,4')
  // Assert
  expect(refused.map(({ status, output }) => [status, output])).toEqual(
    wrong.map(() => [
      1,
      'dw: dw ask: --anchor takes X,Y,W,H: screen points from the top-left corner, with a width and a height above 0\n',
    ]),
  )
  expect([again.status, again.output]).toEqual([
    1,
    'dw: dw ask: --anchor goes with a new card, not with --wait\n',
  ])
  expect(scratch.read('ask.json')).toBe(open)
})

// Value: protects=issue 71: a card that a press holds for one call is waited for, and not taken for no question
//   fails_when=--wait reads ask.json once; seam=the command as a function: its pause of 50 ms puts the card back
test('dw ask --wait looks for ask.json a second time after 50 ms, and waits for a card the HUD put back', async () => {
  // Arrange
  const scratch = makeScratch()
  scratch.own()
  scratch.write('hud.pid', String(process.pid))
  scratch.env['DW_ASK_WAIT'] = '0'
  const pauses: number[] = []
  const sleep = (ms: number): Promise<void> => {
    if (pauses.push(ms) === 1) scratch.write('ask.json', '{"id":"held-1","text":"押した直後のカード"}')
    return Promise.resolve()
  }
  const { dw, printed } = scratch.call({ sleep })
  // Act
  const status = await askCommand(dw, ['--wait'])
  // Assert
  expect([status, pauses[0]]).toEqual([75, 50])
  expect(printed()).toContain('no answer after 0s')
})

// Value: protects=issue 71: an answer goes to the dw of its own card, and a dw takes away its own line alone
//   fails_when=ask-waiter holds a pid alone, the end of the first dw removes the second one's line, or it takes its answer
//   no_claim=which dw the HUD counts as waiting
test("two dw waiting: ask-waiter names the card, the first dw neither takes the second's answer nor removes its waiter", async () => {
  // Arrange
  const { scratch } = cardWalkthrough()
  const first = await asking(scratch, ['ask', '一つ目のカード'], { env: { DW_ASK_WAIT: '2' } })
  const second = await asking(scratch, ['ask', '二つ目のカード'])
  const secondLine = `${second.pid} ${second.card.id}`
  // Act
  const { status } = await first.done
  const lineAfterFirst = scratch.read('ask-waiter')
  press(scratch, second.card)
  const answered = await second.done
  // Assert
  expect([status, lineAfterFirst]).toEqual([75, secondLine])
  expect([answered.status, answered.stdout]).toEqual([0, '✅ 続ける: the user answered yes / finished\n'])
  expect([scratch.read('ask-waiter'), scratch.read(`ask-answer.${second.card.id}`)]).toEqual([
    undefined,
    undefined,
  ])
})

/**
 * Renames FILE away as soon as it is there, as fast as a process can, into OUT0, OUT1, …: the HUD taking answers back. The
 * signal 0 throws, and so ends it, once the process of the tests is gone.
 */
const TAKES_BACK = `const { renameSync, writeFileSync } = require('node:fs')
const [file, out] = process.argv.slice(1)
writeFileSync(out + 'ready', '')
for (let taken = 0; process.kill(${process.pid}, 0); ) try { renameSync(file, out + taken); taken++ } catch {}`

// Value: protects=issue 71: an answer is delivered once: what the HUD took back for a message is not dw's too
//   fails_when=dw reads the answer and removes it afterwards; seam=the function that takes an answer, beside a program that
//   takes the same file; no_claim=the HUD's side
test('an answer the HUD took back in the same instant is not taken by dw too: dw takes ask-answer.<id> by rename', async () => {
  // Arrange
  const scratch = makeScratch()
  const { dw } = scratch.call()
  const card: OpenCard = { id: 'card-1', kind: 'ask', ok: '続ける', no: 'キャンセル', read: false }
  const out = path.join(scratch.folder, 'taken-back-')
  const hud = spawn(process.execPath, ['-e', TAKES_BACK, scratch.at('ask-answer.card-1'), out], {
    stdio: 'ignore',
  })
  onTestFinished(() => void hud.kill('SIGKILL'))
  await eventually(() => existsSync(`${out}ready`))
  let byDw = 0
  // Act
  for (let round = 0; round < 300; round++) {
    scratch.write('ask-answer.card-1', 'card-1 ok\n')
    if (takeAnswer(dw, card) === 'ok') byDw++
    else await eventually(() => !existsSync(scratch.at('ask-answer.card-1')))
  }
  hud.kill('SIGKILL')
  // Assert: each answer went to one of the two
  const byHud = readdirSync(scratch.folder).filter((name) => /^taken-back-[0-9]+$/.test(name)).length
  expect(byDw + byHud).toBe(300)
})

// Value: protects=a yes stays a yes when the line about it cannot be printed: a full disk under the output's file
//   fails_when=the answer is used up and the command ends with 1, which the agent reads as キャンセル
//   seam=the call's own output refuses the text
test('dw ask ends with 0 for a yes, and says so on standard error, when standard output takes no line', async () => {
  // Arrange
  const { scratch } = cardWalkthrough()
  const said: string[] = []
  const { dw } = scratch.call({
    out: () => {
      throw new Error('ENOSPC: no space left on device, write')
    },
    err: (text) => void said.push(text),
  })
  const asked = askCommand(dw, ['続けますか'])
  // Act
  press(scratch, await eventually(() => cardOf(scratch)))
  // Assert
  expect(await asked).toBe(0)
  expect(said.join('')).toContain('dw: standard output could not be written\n')
})

// Value: protects=a question reaches the user although the bar's own file cannot be written
//   fails_when=no card opens, and the message names ask.json, which could be written
test('dw ask shows its card when bridge/status-card cannot be written', async () => {
  // Arrange
  const { scratch } = cardWalkthrough()
  scratch.write('bridge/status-card', 'an older card')
  chmodSync(scratch.at('bridge/status-card'), 0o444)
  // Act
  const { status } = await scratch.start(['ask', '続けますか'], { env: { DW_ASK_WAIT: '1' } }).done
  // Assert
  expect(status).toBe(75)
  expect(cardOf(scratch)?.text).toBe('続けますか')
})

// Value: protects=a command never hangs behind a user who types, whatever DW_GATE_WAIT holds
//   fails_when=a value that is no number takes the limit away; seam=time is counted, not waited for
test('gate keeps its limit of 100 s for a DW_GATE_WAIT that is no number', async () => {
  // Arrange
  const { scratch, hud } = cardWalkthrough()
  hud.typing(true)
  scratch.env['DW_GATE_WAIT'] = 'abc'
  const clock = countedClock()
  const { dw, printed } = scratch.call(clock)
  // Act
  const status = await contained(async () => (await gate(dw), 0), dw.err)
  // Assert
  expect([status, clock.waited()]).toEqual([75, 100_000])
  expect(printed()).toContain('still typing after 100s')
})

// Value: protects=issue 346: dw ends before the 120 s after which Claude Code moves a call to the background, where dw act would
//   go on and take the screen late
//   fails_when=the Question field and the Input box have a limit each, or a user who goes from the one to the other is not
//   waited for; seam=time is counted, not waited for; no_claim=Claude Code's own limit
test('gate waits 100 s in all for a user who goes from the Question field to the Input box and back', async () => {
  // Arrange: 60 s in the Question field, 30 s in the Input box, and then the Question field again
  const { scratch } = cardWalkthrough()
  scratch.write('side-typing', '')
  const clock = countedClock((waited) => {
    if (waited === 60_000) {
      rmSync(scratch.at('side-typing'))
      scratch.write('typing', '')
    }
    if (waited === 90_000) {
      rmSync(scratch.at('typing'))
      scratch.write('side-typing', '')
    }
  })
  const { dw, printed } = scratch.call(clock)
  // Act
  const status = await contained(async () => (await gate(dw), 0), dw.err)
  // Assert
  expect([status, clock.waited()]).toEqual([75, 100_000])
  expect(printed()).toContain('still writing a question')
})
