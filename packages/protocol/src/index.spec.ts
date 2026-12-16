import { expect, test } from 'vitest'

import { toolGalleryFixtures } from './fixtures-tools'
import { galleryFixtures, liveWhileToolRuns, turnInProgress } from './fixtures'
import { liveFixtures } from './fixtures-live'
import { liveDocumentSchema, rowSchema, transcriptDocumentSchema } from './index'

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

// Value: protects=issue 80: the Quick answers reach the page in the live document, and a field of it the page does not
//   know is dropped while the rest is kept, which is why the answers travel there and not as a Row;
//   fails_when=the live document's schema refuses its list of Quick answers, loses one of their fields, or refuses a
//   document over a field it does not know;
//   no_claim=how the page draws them (packages/mirror)
test('the Mirror keeps the Quick answers of a live state and drops a field it does not know', () => {
  // Arrange
  const quick = {
    id: '120',
    question: 'この表の 3 列目は何ですか',
    answer: '注文の **合計金額** です。',
    page: 3,
    fromNote: true,
    promptRowId: 'row-7',
    hasReply: false,
  }
  const document = { ...liveWhileToolRuns, quick: [quick], aNewerField: 1 }

  // Act
  const parsed = liveDocumentSchema.safeParse(document)

  // Assert
  expect(parsed.success).toBe(true)
  expect(parsed.data?.quick).toEqual([quick])
  expect(parsed.data && 'aNewerField' in parsed.data).toBe(false)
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
