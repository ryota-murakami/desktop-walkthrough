import type { LiveDocument, QuickAnswer, Row, TranscriptDocument } from '@dw/protocol'
import { act, render } from '@testing-library/react'
import { beforeEach, expect, test } from 'vitest'

import { App } from './App'
import { receiveLive, receiveSendLine, receiveTranscript, resetStore } from './store'

/** The question, the Session's reply to it, and a later question. */
const ROWS: Row[] = [
  { kind: 'prompt', id: 'p1', text: 'この表の 3 列目は何ですか', origin: 'composer' },
  { kind: 'reply', id: 'r1', text: 'total 列は合計金額です。', isFirstOfReply: true },
  { kind: 'prompt', id: 'p2', text: '次へ進んでください', origin: 'composer' },
]

/** A Transcript of the given Rows. */
function transcript(rows: Row[]): TranscriptDocument {
  return { v: 1, sessionId: 'session-1', dropped: 0, rows }
}

/** A Quick answer of the question `p1`, made from page 3. */
function quickAnswer(fields: Partial<QuickAnswer>): QuickAnswer {
  return {
    id: '0',
    question: 'この表の 3 列目は何ですか',
    answer: '3 列目は `total` で、注文の合計金額です。',
    page: 3,
    fromNote: false,
    promptRowId: 'p1',
    hasReply: false,
    ...fields,
  }
}

/** A live document of an idle Session with these Quick answers. */
function live(quick: QuickAnswer[] | undefined): LiveDocument {
  return { v: 1, isBusy: false, ...(quick === undefined ? {} : { quick }) }
}

/** What the Transcript draws, one entry per Row or Quick answer, in order: its text (the gutter's no-break space as a space). */
function drawn(container: HTMLElement): string[] {
  const block = container.querySelector('.transcript')
  return [...(block?.children ?? [])]
    .filter((child) => !child.classList.contains('columns-probe'))
    .map((child) => (child.textContent ?? '').replaceAll('\u00a0', ' '))
}

beforeEach(() => {
  resetStore()
})

// Value: protects=issue 80: a Quick answer stands right under the Prompt Row of its question, above the Session's reply,
//   hung with the result gutter and without the reply's bullet (a bullet would read as Claude's own words);
//   fails_when=the entry is not drawn, stands under another Row or at the end though its Row is known, or carries ⏺;
//   no_claim=the Bridge naming the Row (hooks/register.test.ts)
test('draws a Quick answer right under the Prompt Row of its question, hung with ⎿ and without ⏺', () => {
  // Arrange
  const { container } = render(<App />)

  // Act
  act(() => {
    receiveTranscript(transcript(ROWS))
    receiveLive(live([quickAnswer({})]))
  })

  // Assert
  expect(drawn(container)).toEqual([
    '❯この表の 3 列目は何ですか',
    '  ⎿  仮の答え（ページ 3 から）3 列目は total で、注文の合計金額です。',
    '⏺total 列は合計金額です。',
    '❯次へ進んでください',
  ])
})

// Value: protects=issue 80: while the Bridge has not seen the Row of its question (the terminal draws it a moment after
//   the send), a Quick answer stands at the end of the Transcript, and moves under its Row once the Row is named;
//   fails_when=an entry without a known Row is left out, or stays at the end once its Row is known;
//   no_claim=none beyond protects
test('draws a Quick answer at the end of the Transcript until the Row of its question is known', () => {
  // Arrange
  const { container } = render(<App />)
  act(() => {
    receiveTranscript(transcript(ROWS))
  })

  // Act
  act(() => {
    receiveLive(live([quickAnswer({ promptRowId: undefined })]))
  })
  const before = drawn(container)
  act(() => {
    receiveLive(live([quickAnswer({ promptRowId: 'p1' })]))
  })

  // Assert
  expect(before).toEqual([
    '❯この表の 3 列目は何ですか',
    '⏺total 列は合計金額です。',
    '❯次へ進んでください',
    '  ⎿  仮の答え（ページ 3 から）3 列目は total で、注文の合計金額です。',
  ])
  expect(drawn(container)).toEqual([
    '❯この表の 3 列目は何ですか',
    '  ⎿  仮の答え（ページ 3 から）3 列目は total で、注文の合計金額です。',
    '⏺total 列は合計金額です。',
    '❯次へ進んでください',
  ])
})

// Value: protects=issue 80: the label says what the Quick answer was made from, in the page's suggestion colour: the
//   page, the Note, or both, so the user knows its status and its source;
//   fails_when=a label names another source, or is drawn in another colour than --suggestion;
//   no_claim=none beyond protects
test('labels a Quick answer with what it was made from, in the suggestion colour', () => {
  // Arrange
  const { container } = render(<App />)
  act(() => {
    receiveTranscript(transcript(ROWS))
  })

  // Act
  act(() => {
    receiveLive(
      live([
        quickAnswer({ id: '0' }),
        quickAnswer({ id: '1', page: undefined, fromNote: true, promptRowId: undefined }),
        quickAnswer({ id: '2', fromNote: true, promptRowId: undefined }),
      ]),
    )
  })
  const labels = [...container.querySelectorAll<HTMLElement>('.quick-label')]

  // Assert
  expect(labels.map((label) => label.textContent)).toEqual([
    '仮の答え（ページ 3 から）',
    '仮の答え（メモから）',
    '仮の答え（ページ 3 とメモから）',
  ])
  expect(labels.map((label) => label.style.color)).toEqual([
    'var(--suggestion)',
    'var(--suggestion)',
    'var(--suggestion)',
  ])
})

// Value: protects=issue 80: once the Session's own answer has begun, the Quick answer's text dims and its label points
//   down to it, so the two answers never stand with equal weight;
//   fails_when=the label stays as it was or the text keeps the reply's colour after the Session answered;
//   no_claim=the contrast of the dimmed text (the page's --inactive as it is)
test("dims a Quick answer and points down to Claude's answer once the Session has answered", () => {
  // Arrange
  const { container } = render(<App />)
  act(() => {
    receiveTranscript(transcript(ROWS))
    receiveLive(live([quickAnswer({})]))
  })

  // Act
  act(() => {
    receiveLive(live([quickAnswer({ hasReply: true })]))
  })
  const text = container.querySelector<HTMLElement>('.quick-text')

  // Assert
  expect(container.querySelector('.quick-label')?.textContent).toBe('仮の答え（Claude の答えは下）')
  expect(text?.classList.contains('dim-inactive')).toBe(true)
})

// Value: protects=issue 80: VoiceOver reads a new Quick answer once, label first, from a polite live region that is
//   there from the start; it does not read it again when it dims, nor read the answers that were on screen before
//   the page loaded;
//   fails_when=the region is missing or not polite, the text comes before the label, or a change of the label is read
//   as a new answer;
//   no_claim=how VoiceOver itself speaks the region (the VM)
test('reads a new Quick answer once, label first, and not again when it dims', () => {
  // Arrange: the page loads while one Quick answer is already on screen
  const { container } = render(<App />)
  act(() => {
    receiveTranscript(transcript(ROWS))
    receiveLive(live([quickAnswer({ id: '0' })]))
  })
  const region = container.querySelector('[aria-live="polite"]')
  const atLoad = region?.textContent

  // Act: a second one arrives, then it dims
  act(() => {
    receiveLive(
      live([
        quickAnswer({ id: '0' }),
        quickAnswer({ id: '1', promptRowId: 'p2', answer: '次の **ページ** に進みます。' }),
      ]),
    )
  })
  const onArrival = region?.textContent
  act(() => {
    receiveLive(
      live([
        quickAnswer({ id: '0' }),
        quickAnswer({ id: '1', promptRowId: 'p2', answer: '次の **ページ** に進みます。', hasReply: true }),
      ]),
    )
  })

  // Assert
  expect(atLoad).toBe('')
  expect(onArrival).toBe('仮の答え（ページ 3 から）。次の ページ に進みます。')
  expect(region?.textContent).toBe('仮の答え（ページ 3 から）。次の ページ に進みます。')
})

// Value: protects=issue 80: under the Input box the page shows the HUD's line about the Prompt sent last, in the bar's
//   words, dim, and nothing once the HUD takes it away; a value that is no line is refused and the line stays;
//   fails_when=the line is not drawn, drawn elsewhere than under the Input box, or stays after the HUD said null;
//   no_claim=when the HUD says which words (the acting check, W142)
test("shows the HUD's line about the Prompt sent last under the Input box, and nothing once the HUD takes it away", () => {
  // Arrange
  const { container } = render(<App />)

  // Act
  let isAccepted = false
  act(() => {
    isAccepted = receiveSendLine('Claude Code に届きました')
  })
  const line = container.querySelector('.input-box + .send-line')?.textContent
  const dimmed = container.querySelector('.send-line .dim-inactive')?.textContent
  let isRefused = true
  act(() => {
    isRefused = !receiveSendLine({ text: 'not a line' })
  })
  const afterRefusal = container.querySelector('.send-line')?.textContent
  act(() => {
    receiveSendLine(null)
  })

  // Assert
  expect(isAccepted).toBe(true)
  expect(line).toBe('Claude Code に届きました')
  expect(dimmed).toBe('Claude Code に届きました')
  expect(isRefused).toBe(true)
  expect(afterRefusal).toBe('Claude Code に届きました')
  expect(container.querySelector('.send-line')).toBeNull()
})
