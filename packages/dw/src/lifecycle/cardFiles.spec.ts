import { expect, test } from 'vitest'

import { makeScratch, type Scratch } from '../testing/scratch.ts'
import { readyToStart, succeeds } from '../testing/walkthrough.ts'

/** What an earlier walkthrough's Prompt cards can leave. */
const CARD_FILES = {
  'ask.json': '{"id":"old-1","text":"前のカード"}',
  'ask-waiter': '99999 old-1',
  'ask-answer.old-1': 'old-1 ok\n',
  'ask-answer.old-2': 'old-2 no\n',
  'ask-playground': 'old-1 1765775100',
  'ask-playground-used': 'old-1 1765775000',
}

const plant = (scratch: Scratch): void => {
  for (const [name, text] of Object.entries(CARD_FILES)) scratch.write(name, text)
}
const left = (scratch: Scratch): string[] =>
  Object.keys(CARD_FILES).filter((name) => scratch.read(name) !== undefined)

// Value: protects=issue 71: the next walkthrough never reads a card, a waiter, an answer or a Playground mark of the one
//   before; fails_when=dw start leaves the old card for the new HUD, or dw end leaves one of the others
//   no_claim=the HUD's reading of them as it starts
test('dw start and dw end remove ask.json, ask-waiter, every ask-answer.<id>, ask-playground and ask-playground-used', async () => {
  // Arrange
  const scratch = makeScratch()
  readyToStart(scratch)
  plant(scratch)
  // Act
  await succeeds(scratch, 'start', '--name', 'card-files')
  const afterStart = left(scratch)
  plant(scratch)
  await succeeds(scratch, 'end')
  const afterEnd = left(scratch)
  // Assert
  expect([afterStart, afterEnd]).toEqual([[], []])
})
