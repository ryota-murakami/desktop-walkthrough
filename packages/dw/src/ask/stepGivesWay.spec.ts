import { existsSync } from 'node:fs'

import { expect, test } from 'vitest'

import { eventually, type Scratch } from '../testing/scratch.ts'
import { existsInGroup, isAlive } from '../os/process.ts'
import { arm, cardWalkthrough, press, received, stepIs, stepOf, YES } from './testing.ts'

type Kind = 'note' | 'explain' | 'pause'

/** What comes over a walkthrough while its reading card is open, or while its step runs. */
type Event = (scratch: Scratch) => unknown

const newGeneration: Event = (scratch) => scratch.write('bridge/watch.gen', 'generation-2\n')
const otherWaiter: Event = (scratch) => scratch.write('ask-waiter', '4242 other-card')
const stop: Event = (scratch) => scratch.write('bridge/stop', 'on\n')
const typing: Event = (scratch) => scratch.write('typing', '')
const message: Event = (scratch) => scratch.write('bridge/inbox.jsonl', 'new\n')
const otherOwner: Event = (scratch) => scratch.write('bridge/owner', 'another-session')

const WHY: Record<number, string> = {
  75: '✍️ the user is typing in the HUD',
  76: '✍️ a new HUD message arrived',
  77: '⏭ superseded (newer card, another walkthrough or dw end)',
  130: '⏹ stopped by the user',
}

/** The mark that the HUD writes at a press of Playground on the card. */
const pressPlayground = (scratch: Scratch, card: string): string =>
  scratch.write('ask-playground', `${card} ${Math.floor(Date.now() / 1000)}`)

/** With the answer to a card whose Playground was pressed comes its reminder, and no word of a step that ran. */
function remindsOfPlayground(stdout: string): void {
  expect(stdout).not.toContain('Playground came first')
  if (stdout.includes(YES)) expect(stdout).toContain('↩ Playground since ')
}

/** The card gives way before the step starts: EVENT comes, then 次へ. */
async function givesWayBefore(
  kind: Kind,
  event: Event,
  wanted: number,
  afterPlayground = false,
): Promise<void> {
  // Arrange
  const { scratch } = cardWalkthrough()
  stepIs(scratch)
  const { card, done } = await arm(scratch, stepOf(scratch, kind))
  if (afterPlayground) pressPlayground(scratch, card.id)
  // Act
  event(scratch)
  press(scratch, card)
  const { status, stdout, stderr } = await done
  // Assert
  expect(status).toBe(wanted)
  expect(stderr).toContain(`${WHY[wanted]}: the --then step did not run.\n`)
  expect([received(scratch), scratch.read('bridge/acting')]).toEqual([undefined, undefined])
  // The line of another waiter stays
  expect(scratch.read('ask-waiter')).toBe(event === otherWaiter ? '4242 other-card' : undefined)
  if (afterPlayground) remindsOfPlayground(stdout)
}

/** A step that does not hear TERM and would write `published` after 10 s: no slow Mac ends it that late. */
const HOLDS = `trap '' TERM
echo "$$" > "$DW_HOME/backend"
/bin/sleep 10
touch "$DW_HOME/published"`

/** The step gives way while it runs: its group is gone, it wrote nothing, and dw is back after MS. */
async function givesWayDuring(
  kind: Kind,
  event: Event,
  wanted: number,
  options: { afterPlayground?: boolean; inbox?: string } = {},
): Promise<number> {
  // Arrange
  const { scratch } = cardWalkthrough()
  if (options.inbox !== undefined) scratch.write('bridge/inbox.jsonl', options.inbox)
  stepIs(scratch, HOLDS)
  const { card, done } = await arm(scratch, stepOf(scratch, kind))
  if (options.afterPlayground) pressPlayground(scratch, card.id)
  press(scratch, card)
  const backend = Number(await eventually(() => scratch.read('backend')?.trim()))
  const group = Number(scratch.read('bridge/acting'))
  expect(existsInGroup(group)).toBe(true)
  // Act
  const from = performance.now()
  event(scratch)
  const { status, stdout, stderr } = await done
  const ms = performance.now() - from
  // Assert: the backend's sleep has its ignored TERM too
  await eventually(() => !isAlive(backend) && !existsInGroup(group))
  expect(status).toBe(wanted)
  expect(stderr).toContain(`${WHY[wanted]}: the --then step was interrupted.\n`)
  expect(scratch.read('published')).toBeUndefined()
  if (options.afterPlayground) remindsOfPlayground(stdout)
  return ms
}

const BEFORE: [string, number, Event][] = [
  ['new', 77, newGeneration],
  ['replaced', 77, otherWaiter],
  ['stop', 130, stop],
  ['typing', 75, typing],
  ['question', 76, message],
]
const DURING: [string, number, Event][] = [
  ['during', 130, stop],
  ['inbox', 76, message],
  ['typing-during', 75, typing],
]
const DURING_OTHER_KINDS: [string, number, Event][] = [...DURING, ['owner-during', 77, otherOwner]]

// Value: protects=issue 80: 次へ runs the step of its own card alone: a newer card, Stop, typing and a message come first
//   fails_when=a step runs after one of them; seam=a stand-in runs the step
test.each(BEFORE)('wait-user --then: %s (exit %i)', (_name, wanted, event) =>
  givesWayBefore('note', event, wanted),
)

// Value: protects=issue 80: Stop, a message, typing and a new card end the step within 500 ms, with every program it started
//   fails_when=a helper outlives the wait, or the step goes on to publish; no_claim=the time a click takes
test.each(DURING)('wait-user --then: %s (exit %i)', async (_name, wanted, event) => {
  expect(await givesWayDuring('note', event, wanted)).toBeLessThanOrEqual(500)
})

test('wait-user --then: inbox-append (exit 76)', async () => {
  // A message behind the ones that were there before the card
  const append: Event = (scratch) => scratch.write('bridge/inbox.jsonl', 'earlier\nnew\n')
  expect(await givesWayDuring('note', append, 76, { inbox: 'earlier\n' })).toBeLessThanOrEqual(500)
})

/** Another card's waiter came while the step runs, with a step of its own: its marker and its line stay. */
async function replacedDuring(kind: Kind, afterPlayground = false): Promise<number> {
  let scratch: Scratch | undefined
  const replace: Event = (one) => {
    scratch = one
    one.write('bridge/acting', 'replacement\n')
    otherWaiter(one)
  }
  const ms = await givesWayDuring(kind, replace, 77, { afterPlayground })
  expect([scratch!.read('bridge/acting'), scratch!.read('ask-waiter')]).toEqual([
    'replacement\n',
    '4242 other-card',
  ])
  return ms
}

test('wait-user --then: replaced-during (exit 77)', async () => {
  expect(await replacedDuring('note')).toBeLessThanOrEqual(500)
})

// Value: protects=issue 80: Stop ends a step that waits for its text, and the card opened before a byte of that came
//   fails_when=dw reads the pipe itself before the card or the step is there
test('wait-user --then: stop-read (exit 130)', async () => {
  // Arrange: the writer of the pipe never ends
  const { scratch } = cardWalkthrough()
  stepIs(scratch, 'cat > "$DW_HOME/input" || exit 1\ntouch "$DW_HOME/published"')
  const { card, done } = await arm(scratch, ['note', '-'], { inputFrom: 'open' })
  press(scratch, card)
  await eventually(() => existsSync(scratch.at('input')))
  // Act
  const from = performance.now()
  stop(scratch)
  const { status } = await done
  // Assert
  expect(status).toBe(130)
  expect(performance.now() - from).toBeLessThanOrEqual(500)
  expect(scratch.read('published')).toBeUndefined()
})

const OTHER_KINDS = ['explain', 'pause'] as const
const each = <Row extends unknown[]>(rows: Row[]): [Kind, ...Row][] =>
  OTHER_KINDS.flatMap((kind) => rows.map((row): [Kind, ...Row] => [kind, ...row]))

// Value: protects=issue 197: a prepared page and a prepared Pause give way as a prepared Note does
//   fails_when=the looks are made for a Note's step alone
//   no_claim=what the real commands do when they are ended, and how soon: one code ends every kind (issue 222)
test.each(each(BEFORE))('wait-user --then %s: %s (exit %i)', (kind, _name, wanted, event) =>
  givesWayBefore(kind, event, wanted),
)
test.each(each(DURING_OTHER_KINDS))(
  'wait-user --then %s: %s (exit %i)',
  async (kind, _name, wanted, event) => void (await givesWayDuring(kind, event, wanted)),
)
test.each(OTHER_KINDS)('wait-user --then %s: replaced-during (exit 77)', async (kind) => {
  await replacedDuring(kind)
})

// Value: protects=issue 80: a page that runs after Playground gives way as one without it
//   fails_when=it runs past the looks, the line that the step ran is printed whatever it ended with, or the reminder goes
test.each(BEFORE)('wait-user --then explain after Playground: %s (exit %i)', (_name, wanted, event) =>
  givesWayBefore('explain', event, wanted, true),
)
test.each(DURING_OTHER_KINDS)(
  'wait-user --then explain after Playground: %s (exit %i)',
  async (_name, wanted, event) =>
    void (await givesWayDuring('explain', event, wanted, { afterPlayground: true })),
)
test('wait-user --then explain after Playground: replaced-during (exit 77)', async () => {
  await replacedDuring('explain', true)
})
test.each([
  ['failed', 1],
  // The status of a page that the HUD did not confirm
  ['unconfirmed', 3],
])('wait-user --then explain after Playground: %s (exit %i)', async (_name, wanted) => {
  // Arrange
  const { scratch } = cardWalkthrough()
  stepIs(scratch, `exit ${wanted}`)
  const { card, done } = await arm(scratch, stepOf(scratch, 'explain'))
  // Act
  pressPlayground(scratch, card.id)
  press(scratch, card)
  const { status, stdout, stderr } = await done
  // Assert
  expect(status).toBe(wanted)
  expect(stderr).toContain(`✗ the --then step ended with ${wanted} after 次へ`)
  remindsOfPlayground(stdout)
})
