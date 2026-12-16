import type { Row } from '@dw/protocol'
import { afterEach, expect, test } from 'vitest'

import { currentTranscript, receiveTranscript, resetStore } from './store'

afterEach(resetStore)

/** A Transcript document of the given Rows. */
const document = (rows: Row[]) => ({ v: 1, sessionId: 'session-1', dropped: 0, rows })

test('keeps a Row that did not change as it was when a new Transcript arrives', () => {
  // Arrange
  const reply: Row = { kind: 'reply', id: 'r1', text: 'Tests pass.', isFirstOfReply: true }
  const running: Row = {
    kind: 'tool',
    id: 't1',
    tool: 'Bash',
    input: { command: 'pnpm test' },
    isRunning: true,
    isErrored: false,
    isInterrupted: false,
  }
  receiveTranscript(document([reply, running]))
  const before = currentTranscript()?.rows ?? []

  // Act: the same reply read again from JSON, and the call now done
  const isAccepted = receiveTranscript(
    document([{ ...reply }, { ...running, isRunning: false, output: { stdout: 'ok', stderr: '' } }]),
  )
  const after = currentTranscript()?.rows ?? []

  // Assert
  expect(isAccepted).toBe(true)
  expect(after[0]).toBe(before[0])
  expect(after[1]).not.toBe(before[1])
  expect(after[1]).toEqual({ ...running, isRunning: false, output: { stdout: 'ok', stderr: '' } })
})

// Value: protects=issue 80: a Row of a kind a newer Bridge writes is left out and the rest of the Transcript is drawn;
//   before, one such Row made the page refuse that Transcript and every one after it, and the Mirror stood still;
//   fails_when=the store refuses the document for a Row of an unknown kind, or draws that Row;
//   no_claim=a Row of a known kind that does not fit (the next case)
test('skips a Row of a kind it does not know and shows the rest of the Transcript', () => {
  // Arrange
  const prompt: Row = { kind: 'prompt', id: 'p1', text: 'この表は何ですか', origin: 'composer' }
  const reply: Row = { kind: 'reply', id: 'r1', text: '注文の一覧です。', isFirstOfReply: true }

  // Act
  const isAccepted = receiveTranscript({
    v: 1,
    sessionId: 'session-1',
    dropped: 0,
    rows: [prompt, { kind: 'hologram', id: 'x', text: 'from a newer Bridge' }, reply],
  })

  // Assert
  expect(isAccepted).toBe(true)
  expect(currentTranscript()?.rows).toEqual([prompt, reply])
})

test('refuses a Transcript with a Row of a known kind that does not fit and keeps the last good one', () => {
  // Arrange
  const reply: Row = { kind: 'reply', id: 'r1', text: 'Tests pass.', isFirstOfReply: true }
  receiveTranscript(document([reply]))

  // Act
  const isAccepted = receiveTranscript({
    v: 1,
    sessionId: 'session-1',
    dropped: 0,
    rows: [{ kind: 'reply', id: 'x' }],
  })

  // Assert
  expect(isAccepted).toBe(false)
  expect(currentTranscript()?.rows).toEqual([reply])
})
