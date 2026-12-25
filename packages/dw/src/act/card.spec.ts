import { readdirSync, rmSync } from 'node:fs'

import { expect, test } from 'vitest'

import { eventually, makeScratch, type Outcome, type Scratch } from '../testing/scratch.ts'
import { readyToStart } from '../testing/walkthrough.ts'
import { actions, walkthrough } from '../windows/standIns.ts'
import { ask, press, type Asked } from './standIns.ts'

// These start the whole dw act: the bash one until `act` stands in COMMANDS, and the TypeScript one from then on

const AS_IS = ['--as-is', 'nothing to arrange']
const FRESH = 'dw act "<what to show>"'

/** Whether a request, a card or a waiter of a demonstration is left. */
const leftOf = (scratch: Scratch, { card }: Asked): (string | undefined)[] =>
  ['ask.json', 'ask-waiter', `bridge/demonstration-pending.${card}`, 'bridge/demonstration'].map((name) =>
    scratch.read(name),
  )
const pendingOf = (scratch: Scratch): string[] =>
  readdirSync(scratch.at('bridge')).filter((name) => name.startsWith('demonstration-pending.'))
const NOTHING = [undefined, undefined, undefined, undefined]

/** A HUD that crashed: its program is there, and the walkthrough runs. */
function crashed(): Scratch {
  const scratch = makeScratch()
  readyToStart(scratch)
  scratch.own()
  // The turn of the agent goes with the file
  rmSync(scratch.at('bridge/state.json'))
  return scratch
}

// An idle terminal can need a demonstration for its close even after the HUD crashed
test('dw act restores a crashed HUD to ask for approval before cleanup', async () => {
  // Arrange
  const scratch = crashed()
  // Act
  const asked = await ask(scratch, 'Close the walkthrough terminal', '--as-is', 'it only closes')
  const demonstration = scratch.read('bridge/demonstration')
  await scratch.dw('act', '--end')
  const { output } = await asked.done
  // Assert
  expect([asked.card !== undefined, demonstration]).toEqual([true, undefined])
  expect(output).toContain('dw: the HUD was not running: relaunched it\n')
  expect(scratch.hudStarts()).toHaveLength(1)
})

test('dw act leaves a HUD closed by the user alone', async () => {
  // Arrange
  const scratch = crashed()
  scratch.write('hud-closed-by-user', '')
  // Act
  const { status, output } = await scratch.dw('act', 'Close the walkthrough terminal', ...AS_IS)
  // Assert
  expect(status).toBe(1)
  expect(output).toContain('Run dw go first')
  expect([scratch.hudStarts(), scratch.read('ask.json')]).toEqual([[], undefined])
})

test('declining the Prompt card keeps the Mac with the user', async () => {
  // Arrange
  const { scratch } = walkthrough()
  const asked = await ask(scratch, 'show the grid', ...AS_IS)
  // Act
  press(scratch, asked, 'no')
  const { status, output } = await asked.done
  // Assert
  expect(status).toBe(1)
  expect(output).toContain('Leave the Mac with them')
  expect(scratch.read('bridge/demonstration')).toBeUndefined()
})

// Value: protects=issue 93: a card for a demonstration that nobody answered cannot be taken up like another question
//   fails_when=dw recommends ask --wait, or the card stays on the HUD
test('a timed-out demonstration withdraws the card and asks for a fresh dw act', async () => {
  // Arrange
  const { scratch } = walkthrough()
  // Act
  const { status, output } = await scratch.start(['act', 'time out', ...AS_IS], { env: { DW_ASK_WAIT: '0' } })
    .done
  // Assert
  expect(status).toBe(75)
  expect(output).toContain(FRESH)
  expect(output).not.toContain('ask --wait')
  expect([scratch.read('ask.json'), scratch.read('ask-waiter')]).toEqual([undefined, undefined])
  expect(pendingOf(scratch)).toEqual([])
})

// Value: protects=issue 93: Stop while the card is open
//   fails_when=a request that can be used, or a card without an answer, is left; no_claim=a real press
test('Stop withdraws the pending demonstration and its Prompt card before approval', async () => {
  // Arrange
  const { scratch } = walkthrough()
  const asked = await ask(scratch, 'stop before approval', ...AS_IS)
  // Act
  scratch.write('bridge/stop', 'on\n')
  const { status } = await asked.done
  // Assert
  expect(status).toBe(130)
  expect(leftOf(scratch, asked)).toEqual(NOTHING)
  expect(scratch.read('bridge/stop')).toBe('on\n')
})

test('a new message withdraws the demonstration and asks for a fresh dw act', async () => {
  // Arrange
  const { scratch } = walkthrough()
  const asked = await ask(scratch, 'read the message first', ...AS_IS)
  // Act: the message, and the Bridge's word that it took it
  scratch.write('bridge/inbox.jsonl', '{}\n')
  scratch.write('bridge/ack', '{"kind":"inbox","offset":3}\n')
  const { status, output } = await asked.done
  // Assert
  expect(status).toBe(76)
  expect(output).toContain(FRESH)
  expect(output).not.toContain('ask --wait')
  expect(leftOf(scratch, asked)).toEqual(NOTHING)
})

test('dw act --end cancels a pending approval without a press', async () => {
  // Arrange
  const { scratch } = walkthrough()
  const asked = await ask(scratch, 'a canceled demonstration', ...AS_IS)
  // Act
  const end = await scratch.dw('act', '--end')
  const { status, output } = await asked.done
  // Assert
  expect([end.status, end.output]).toEqual([0, 'demonstration ended\n'])
  expect(status).toBe(1)
  expect(output).toContain('no longer current')
  expect(leftOf(scratch, asked)).toEqual(NOTHING)
})

// A press that is on its way cannot undo the end, and the end takes no other question away
test('dw act --end leaves the next question alone and a late press cannot start the demonstration', async () => {
  // Arrange
  const { scratch } = walkthrough()
  const asked = await ask(scratch, 'a replaced demonstration', ...AS_IS)
  scratch.write('ask.json', '{"id":"replacement"}')
  scratch.write('ask-waiter', `${process.pid} replacement`)
  // Act
  await scratch.dw('act', '--end')
  scratch.write(`ask-answer.${asked.card}`, `${asked.card} ok`)
  const { status, output } = await asked.done
  // Assert
  expect(status).toBe(1)
  expect(output).toContain('no longer current')
  expect(leftOf(scratch, asked)).toEqual([
    '{"id":"replacement"}',
    `${process.pid} replacement`,
    undefined,
    undefined,
  ])
})

// Value: protects=issue 80: a yes that is pressed while the Input box holds a Draft ends dw act with a reason
//   fails_when=dw act ends with 75 and no word, as for a prepared step; no_claim=what the HUD draws meanwhile
test('an approval pressed over a Draft ends dw act with the reason and leaves no demonstration', async () => {
  // Arrange: the HUD shows no demonstration while the user types
  const { scratch, hud } = walkthrough()
  hud.typing(true)
  hud.showsDemonstrations = false
  const asked = await ask(scratch, 'approve with a Draft in the box', ...AS_IS)
  // Act
  press(scratch, asked)
  const { status, output } = await asked.done
  // Assert
  expect(status).toBe(1)
  expect(output).toContain('the HUD did not confirm the demonstration')
  expect(output).toContain('Input box')
  expect(scratch.read('bridge/demonstration')).toBeUndefined()
})

// Value: protects=issue 80: Stop between the yes and the HUD's sign ends dw act with its line
//   fails_when=it ends with 130 and no word, as for a prepared step; no_claim=a real press
test('Stop between the approval and the display ends dw act with 130 and says so', async () => {
  // Arrange
  const { scratch, hud } = walkthrough()
  hud.showsDemonstrations = false
  const asked = await ask(scratch, 'stop after approval', ...AS_IS)
  press(scratch, asked)
  await eventually(() => scratch.read('bridge/demonstration') !== undefined)
  // Act
  scratch.write('bridge/stop', 'on\n')
  const { status, output } = await asked.done
  // Assert
  expect(status).toBe(130)
  expect(output).toContain('⏹ stopped by the user')
})

/** A demonstration that the user said yes to, whose sign the HUD shows once LOOK has ended. */
async function clicks(look: (scratch: Scratch) => Promise<Outcome | undefined>): Promise<{
  scratch: Scratch
  early: Outcome | undefined
  act: Outcome
}> {
  const { scratch, hud } = walkthrough()
  scratch.program('agent-desktop', `echo '{"ok":true}'`)
  hud.showsDemonstrations = false
  const asked = await ask(scratch, 'show the grid', ...AS_IS)
  press(scratch, asked)
  await eventually(() => scratch.read('bridge/demonstration') !== undefined)
  const early = await look(scratch)
  hud.showsDemonstrations = true
  return { scratch, early, act: await asked.done }
}

test('even after approval a click waits for the HUD display', async () => {
  // Act
  const { scratch, early } = await clicks((one) => one.dw('ad', 'click', '@e2'))
  // Assert
  expect(early!.status).toBe(1)
  expect(early!.output).toContain('outside a demonstration')
  expect(actions(scratch)).toEqual([])
})

test('the matching HUD display allows the first action', async () => {
  // Act
  const { scratch, act } = await clicks(() => Promise.resolve(undefined))
  const click = await scratch.dw('ad', 'click', '@e2')
  // Assert
  expect([act.status, act.output]).toEqual([
    0,
    '✅ 実演を始める: the user answered yes / finished\ndemonstration started, the screen as it is (nothing to arrange). Run dw act --end after the last action\n',
  ])
  expect([click.status, actions(scratch)]).toEqual([0, ['click @e2']])
})
