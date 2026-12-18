import { expect, test } from 'vitest'

import { toolGalleryFixtures } from './fixtures-tools'
import { galleryFixtures, liveWhileToolRuns, turnInProgress } from './fixtures'
import { liveFixtures } from './fixtures-live'
import { liveDocumentSchema, pageMessageSchema, rowSchema, transcriptDocumentSchema } from './index'

test('the Mirror accepts the transcript of a turn in progress', () => {
  // Arrange
  const document = turnInProgress

  // Act
  const parsed = transcriptDocumentSchema.safeParse(document)

  // Assert
  expect(parsed.success).toBe(true)
})

test('the Mirror refuses a transcript written for another protocol version', () => {
  // Arrange
  const document = { ...turnInProgress, v: 2 }

  // Act
  const parsed = transcriptDocumentSchema.safeParse(document)

  // Assert
  expect(parsed.success).toBe(false)
})

test('a live state can mark the restored inbox boundary without affecting older Bridges', () => {
  // Arrange
  const document = { ...liveWhileToolRuns, answers: [], restoredInboxOffset: 18 }

  // Act
  const live = liveDocumentSchema.parse(document)

  // Assert
  expect(live.restoredInboxOffset).toBe(18)
  expect(liveDocumentSchema.parse(liveWhileToolRuns).restoredInboxOffset).toBeUndefined()
  expect(liveDocumentSchema.safeParse({ ...document, restoredInboxOffset: -1 }).success).toBe(false)
})

test('the Mirror refuses a live state whose spinner names a mode Claude Code does not have', () => {
  // Arrange
  const document = { ...liveWhileToolRuns, spinner: { word: 'Puzzling', suffix: '…', mode: 'daydreaming' } }

  // Act
  const parsed = liveDocumentSchema.safeParse(document)

  // Assert
  expect(parsed.success).toBe(false)
})

test('the Mirror accepts every Row of its gallery', () => {
  // Arrange
  const rows = galleryFixtures.flatMap((fixture) => fixture.rows)

  // Act
  const failures = rows.filter((row) => !rowSchema.safeParse(row).success)

  // Assert
  expect(failures).toEqual([])
})

test('the Mirror accepts every live state of its live-area gallery', () => {
  // Arrange
  const documents = liveFixtures.flatMap((fixture) => fixture.timeline.map((step) => step.live))

  // Act
  const failures = documents.filter((document) => !liveDocumentSchema.safeParse(document).success)

  // Assert
  expect(failures).toEqual([])
  expect(documents.length).toBeGreaterThan(0)
})

test('the Mirror accepts every tool Row of its gallery', () => {
  // Arrange
  const rows = toolGalleryFixtures.flatMap((fixture) => fixture.rows)

  // Act
  const failures = rows.filter((row) => !rowSchema.safeParse(row).success)

  // Assert
  expect(failures).toEqual([])
})

// Value: protects=issue 98: the HUD owns the Input box even when the page sends Answer actions.
//   fails_when=the schema takes a Prompt, an interrupt, focus or a Draft directly from the page.
//   no_claim=what the HUD's side accepts (hud/MirrorPage.swift)
test('the page tells the HUD that it is ready and nothing about an Input box', () => {
  // Arrange
  const messages = [
    { type: 'ready' },
    { type: 'submit', text: 'run the tests' },
    { type: 'interrupt' },
    { type: 'release' },
    { type: 'focus', isFocused: true },
    { type: 'draft', hasDraft: true },
  ]

  // Act
  const accepted = messages.map((message) => pageMessageSchema.safeParse(message).success)

  // Assert
  expect(accepted).toEqual([true, false, false, false, false, false])
})
