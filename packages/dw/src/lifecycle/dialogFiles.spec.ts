import { expect, test } from 'vitest'

import { makeScratch, type Scratch } from '../testing/scratch.ts'
import { readyToStart, succeeds } from '../testing/walkthrough.ts'

/** What an earlier walkthrough's Dialogs can leave. */
const CARD_FILES = {
  'ask.json': '{"id":"old-1","text":"前のカード"}',
  'ask-waiter': '99999 old-1',
  'ask-answer.old-1': 'old-1 ok\n',
  'ask-answer.old-2': 'old-2 no\n',
  // Left by a HUD that crashed at the press (issue 366)
  'ask-answer.old-3.pressed': 'old-3 ok',
  '.ask-pressed.json': '{"id":"old-3","text":"前のカード"}',
}

const plant = (scratch: Scratch): void => {
  for (const [name, text] of Object.entries(CARD_FILES)) scratch.write(name, text)
}
const left = (scratch: Scratch): string[] =>
  Object.keys(CARD_FILES).filter((name) => scratch.read(name) !== undefined)

// Value: protects=issue 71: the next walkthrough never reads a Dialog, a waiter or an answer of the one before;
//   fails_when=dw start leaves the old Dialog for the new HUD, or dw end leaves one of the others
//   no_claim=the HUD's reading of them as it starts
test('dw start and dw end remove ask.json, ask-waiter, every ask-answer.<id> and what a crash at a press left', async () => {
  // Arrange
  const scratch = makeScratch()
  readyToStart(scratch)
  plant(scratch)
  // Act
  await succeeds(scratch, 'start', '--name', 'dialog-files')
  const afterStart = left(scratch)
  plant(scratch)
  await succeeds(scratch, 'end')
  const afterEnd = left(scratch)
  // Assert
  expect([afterStart, afterEnd]).toEqual([[], []])
})

// Value: protects=no picture of the user's screen outlives the walkthrough, one that was cut off included; fails_when=the list of
//   leftovers loses its line for them, or its `*` no longer takes in half a file; seam=files planted in the state folder
//   no_claim=the names that hooks/sidePicture.ts writes, and that the Bridge removes them earlier (hooks/side.test.ts)
test('dw start and dw end remove every picture of a window, also half of one', async () => {
  // Arrange
  const scratch = makeScratch()
  readyToStart(scratch)
  const pictures = [
    'bridge/side-window-draft-1.jpg',
    'bridge/side-window-asked-0.jpg',
    'bridge/side-window-now-0.jpg.part.jpg',
  ]
  const leave = (): void => pictures.forEach((name) => scratch.write(name, 'a picture'))
  const stay = (): string[] => pictures.filter((name) => scratch.read(name) !== undefined)
  leave()
  // Act
  await succeeds(scratch, 'start', '--name', 'pictures')
  const afterStart = stay()
  leave()
  await succeeds(scratch, 'end')
  // Assert
  expect([afterStart, stay()]).toEqual([[], []])
})
