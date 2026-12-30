import { liveWhileToolRuns, turnInProgress } from '@dw/protocol/fixtures'
import type { TranscriptDocument } from '@dw/protocol'
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, expect, test } from 'vitest'

import { App } from './App'
import { receiveAnswers, receiveLive, receiveTranscript, resetStore } from './store'

/**
 * Attach real clamping scroll geometry to a scroll box under happy-dom (which has no layout engine): the Transcript's
 * `.mirror-scroll` unless `selector` names another, such as an Answer's `.answer-content`.
 */
function attachScrollGeometry(
  container: HTMLElement,
  initial: { clientHeight: number; scrollHeight: number },
  selector = '.mirror-scroll',
) {
  const scrollEl = container.querySelector<HTMLElement>(selector)
  if (!scrollEl) throw new Error(`expected ${selector} element`)
  let clientHeight = initial.clientHeight
  let scrollHeight = initial.scrollHeight
  let scrollTop = 0

  Object.defineProperties(scrollEl, {
    clientHeight: {
      configurable: true,
      get: () => clientHeight,
    },
    scrollHeight: {
      configurable: true,
      get: () => scrollHeight,
    },
    scrollTop: {
      configurable: true,
      get: () => scrollTop,
      set: (value: number) => {
        scrollTop = Math.max(0, Math.min(value, Math.max(0, scrollHeight - clientHeight)))
      },
    },
  })

  return {
    element: scrollEl,
    setGeometry(next: { clientHeight?: number; scrollHeight?: number }) {
      if (next.clientHeight !== undefined) clientHeight = next.clientHeight
      if (next.scrollHeight !== undefined) scrollHeight = next.scrollHeight
      // Mirror a real browser clamping scrollTop when content shrinks or the viewport grows
      scrollTop = Math.max(0, Math.min(scrollTop, Math.max(0, scrollHeight - clientHeight)))
    },
  }
}

function transcriptDoc(sessionId: string, rowIds: string[], dropped = 0): TranscriptDocument {
  return {
    v: 1,
    sessionId,
    dropped,
    rows: rowIds.map((id) => ({ kind: 'reply', id, text: `Reply ${id}`, isFirstOfReply: true })),
  }
}

beforeEach(() => {
  resetStore()
})

afterEach(() => {
  Reflect.deleteProperty(document, 'visibilityState')
  delete window.dwMirror
  delete window.dwMirrorPosted
})

test('shows the prompt of a turn the HUD handed over', () => {
  // Arrange
  render(<App />)

  // Act
  act(() => {
    receiveTranscript(turnInProgress)
  })

  // Assert
  expect(screen.getByText('run the tests').isConnected).toBe(true)
})

test('keeps the last transcript when the HUD hands over something that is not a transcript', () => {
  // Arrange
  render(<App />)
  act(() => {
    receiveTranscript(turnInProgress)
  })

  // Act
  let accepted = true
  act(() => {
    accepted = receiveTranscript({ rows: 'nonsense' })
  })

  // Assert
  expect(accepted).toBe(false)
  expect(screen.getByText('run the tests').isConnected).toBe(true)
})

test('scrolls to the newest Row immediately when the first Transcript arrives', () => {
  // Arrange
  const { container } = render(<App />)
  const scroll = attachScrollGeometry(container, { clientHeight: 200, scrollHeight: 100 })

  // Act: first Transcript arrives and makes content taller than the viewport
  act(() => {
    scroll.setGeometry({ scrollHeight: 900 })
    receiveTranscript(transcriptDoc('session-1', ['r1', 'r2']))
  })

  // Assert
  expect(scroll.element.scrollTop).toBe(700)
})

test('keeps following new Rows when shrink clamps scrollTop right before a new Transcript arrives', () => {
  // Arrange
  const { container } = render(<App />)
  const scroll = attachScrollGeometry(container, { clientHeight: 200, scrollHeight: 1000 })
  act(() => {
    receiveTranscript(transcriptDoc('session-1', ['r1', 'r2']))
  })

  // Act: zoom out or spinner hiding shrinks maxScrollTop (clamping scrollTop to 500), then a new Row arrives before scroll fires
  scroll.setGeometry({ scrollHeight: 700 })
  act(() => {
    scroll.setGeometry({ scrollHeight: 850 })
    receiveTranscript(transcriptDoc('session-1', ['r1', 'r2', 'r3']))
  })
  fireEvent.scroll(scroll.element)
  act(() => {
    scroll.setGeometry({ scrollHeight: 950 })
    receiveTranscript(transcriptDoc('session-1', ['r1', 'r2', 'r3', 'r4']))
  })

  // Assert
  expect(scroll.element.scrollTop).toBe(750)
})

test('re-pins and scrolls to the latest Row when switching to another Session after the reader scrolled up', () => {
  // Arrange
  const { container } = render(<App />)
  const scroll = attachScrollGeometry(container, { clientHeight: 200, scrollHeight: 1000 })
  act(() => {
    receiveTranscript(transcriptDoc('session-1', ['r1', 'r2']))
  })
  scroll.element.scrollTop = 150
  fireEvent.scroll(scroll.element)

  // Act: another Session arrives
  act(() => {
    scroll.setGeometry({ scrollHeight: 1200 })
    receiveTranscript(transcriptDoc('session-2', ['s2-r1', 's2-r2']))
  })

  // Assert
  expect(scroll.element.scrollTop).toBe(1000)
})

test('re-pins and scrolls to the latest Row when a fresh Transcript replaces all Rows in the same Session', () => {
  // Arrange
  const { container } = render(<App />)
  const scroll = attachScrollGeometry(container, { clientHeight: 200, scrollHeight: 1000 })
  act(() => {
    receiveTranscript(transcriptDoc('session-1', ['r1', 'r2']))
  })
  scroll.element.scrollTop = 150
  fireEvent.scroll(scroll.element)

  // Act: fresh Transcript with disjoint Rows replaces the old one (e.g. /clear)
  act(() => {
    scroll.setGeometry({ scrollHeight: 900 })
    receiveTranscript(transcriptDoc('session-1', ['fresh-1', 'fresh-2']))
  })

  // Assert
  expect(scroll.element.scrollTop).toBe(700)
})

test('leaves the reader where they scrolled up when new Rows arrive in the same Session', () => {
  // Arrange
  const { container } = render(<App />)
  const scroll = attachScrollGeometry(container, { clientHeight: 200, scrollHeight: 1000 })
  act(() => {
    receiveTranscript(transcriptDoc('session-1', ['r1', 'r2']))
  })
  scroll.element.scrollTop = 150
  fireEvent.scroll(scroll.element)

  // Act: another Row arrives in the same Session
  act(() => {
    scroll.setGeometry({ scrollHeight: 1200 })
    receiveTranscript(transcriptDoc('session-1', ['r1', 'r2', 'r3']))
  })

  // Assert
  expect(scroll.element.scrollTop).toBe(150)
})

test('scrolls to the bottom when the document becomes visible after mounting at zero height', () => {
  // Arrange: Mirror mounted hidden (`clientHeight === 0`) with an existing Transcript
  const { container } = render(<App />)
  const scroll = attachScrollGeometry(container, { clientHeight: 0, scrollHeight: 1000 })
  act(() => {
    receiveTranscript(transcriptDoc('session-1', ['r1', 'r2']))
  })
  fireEvent.scroll(scroll.element)

  // Act: web view becomes visible with real height
  scroll.setGeometry({ clientHeight: 200 })
  Object.defineProperty(document, 'visibilityState', { configurable: true, value: 'visible' })
  fireEvent(document, new Event('visibilitychange'))

  // Assert
  expect(scroll.element.scrollTop).toBe(800)
})

test('leaves the reader where they scrolled up when the document becomes visible again', () => {
  // Arrange
  const { container } = render(<App />)
  const scroll = attachScrollGeometry(container, { clientHeight: 200, scrollHeight: 1000 })
  act(() => {
    receiveTranscript(transcriptDoc('session-1', ['r1', 'r2']))
  })
  scroll.element.scrollTop = 150
  fireEvent.scroll(scroll.element)

  // Act: Mirror is revealed again without switching Sessions
  Object.defineProperty(document, 'visibilityState', { configurable: true, value: 'visible' })
  fireEvent(document, new Event('visibilitychange'))

  // Assert
  expect(scroll.element.scrollTop).toBe(150)
})

test('keeps following the bottom when the window resizes while pinned', () => {
  // Arrange
  const { container } = render(<App />)
  const scroll = attachScrollGeometry(container, { clientHeight: 200, scrollHeight: 1000 })
  act(() => {
    receiveTranscript(transcriptDoc('session-1', ['r1', 'r2']))
  })

  // Act: window narrows so lines wrap taller, resize runs before the frame scroll event
  scroll.setGeometry({ clientHeight: 150, scrollHeight: 1300 })
  fireEvent(window, new Event('resize'))
  fireEvent.scroll(scroll.element)

  // Assert
  expect(scroll.element.scrollTop).toBe(1150)
})

test('window.dwMirror.scrollToBottom re-pins and scrolls to the latest Row after scrolling up', async () => {
  // Arrange
  const { container } = render(<App />)
  const scroll = attachScrollGeometry(container, { clientHeight: 200, scrollHeight: 1000 })
  const { installHost } = await import('./host')
  installHost()
  act(() => {
    receiveTranscript(transcriptDoc('session-1', ['r1', 'r2']))
  })
  scroll.element.scrollTop = 150
  fireEvent.scroll(scroll.element)

  // Act: HUD explicitly requests scrollToBottom, then another Row arrives
  act(() => {
    window.dwMirror?.scrollToBottom()
  })
  act(() => {
    scroll.setGeometry({ scrollHeight: 1200 })
    receiveTranscript(transcriptDoc('session-1', ['r1', 'r2', 'r3']))
  })

  // Assert
  expect(scroll.element.scrollTop).toBe(1000)
})

test('leaves an unpinned reader in place when window resize reflow shifts scrollTop to the prior bottom', () => {
  // Arrange: reader scrolled up from the bottom (800)
  const { container } = render(<App />)
  const scroll = attachScrollGeometry(container, { clientHeight: 200, scrollHeight: 1000 })
  act(() => {
    receiveTranscript(transcriptDoc('session-1', ['r1', 'r2']))
  })
  scroll.element.scrollTop = 150
  fireEvent.scroll(scroll.element)

  // Act: narrowing wraps text taller and scroll-anchoring moves scrollTop to the old max (800)
  scroll.setGeometry({ scrollHeight: 1600 })
  scroll.element.scrollTop = 800
  fireEvent(window, new Event('resize'))

  // Assert
  expect(scroll.element.scrollTop).toBe(800)
})

test('re-pins and scrolls to the latest Row after the same Session clears to empty and receives new Rows', () => {
  // Arrange: reader scrolled up in session-1
  const { container } = render(<App />)
  const scroll = attachScrollGeometry(container, { clientHeight: 200, scrollHeight: 1000 })
  act(() => {
    receiveTranscript(transcriptDoc('session-1', ['r1', 'r2']))
  })
  scroll.element.scrollTop = 150
  fireEvent.scroll(scroll.element)

  // Act: /clear empties rows, then new rows arrive in the same Session
  act(() => {
    scroll.setGeometry({ scrollHeight: 0 })
    receiveTranscript(transcriptDoc('session-1', []))
  })
  act(() => {
    scroll.setGeometry({ scrollHeight: 900 })
    receiveTranscript(transcriptDoc('session-1', ['r3', 'r4']))
  })

  // Assert
  expect(scroll.element.scrollTop).toBe(700)
})

test('re-pins and scrolls to the latest Row when dropped decreases in the same Session', () => {
  // Arrange: reader scrolled up in a trimmed Transcript (`dropped: 5`)
  const { container } = render(<App />)
  const scroll = attachScrollGeometry(container, { clientHeight: 200, scrollHeight: 1000 })
  act(() => {
    receiveTranscript(transcriptDoc('session-1', ['r1', 'r2'], 5))
  })
  scroll.element.scrollTop = 150
  fireEvent.scroll(scroll.element)

  // Act: fresh Transcript resets dropped to 0 (even if a Row id matches)
  act(() => {
    scroll.setGeometry({ scrollHeight: 900 })
    receiveTranscript(transcriptDoc('session-1', ['r1', 'r3'], 0))
  })

  // Assert
  expect(scroll.element.scrollTop).toBe(700)
})

test('leaves the reader where they scrolled up when a live update commits before the scroll event fires', () => {
  // Arrange
  const { container } = render(<App />)
  const scroll = attachScrollGeometry(container, { clientHeight: 200, scrollHeight: 1000 })
  act(() => {
    receiveTranscript(transcriptDoc('session-1', ['r1', 'r2']))
  })

  // Act: reader scrolls up and a live update commits with unchanged scroll geometry before scroll fires
  scroll.element.scrollTop = 150
  act(() => {
    receiveLive(liveWhileToolRuns)
  })

  // Assert
  expect(scroll.element.scrollTop).toBe(150)
})

test('window.dwMirror.scrollToBottom still scrolls a mounted Mirror after a second Mirror unmounts', async () => {
  // Arrange: mount two App instances, then unmount the second
  const first = render(<App />)
  const second = render(<App />)
  const scroll = attachScrollGeometry(first.container, { clientHeight: 200, scrollHeight: 1000 })
  const { installHost } = await import('./host')
  installHost()
  act(() => {
    receiveTranscript(transcriptDoc('session-1', ['r1', 'r2']))
  })
  second.unmount()
  scroll.element.scrollTop = 150
  fireEvent.scroll(scroll.element)

  // Act
  act(() => {
    window.dwMirror?.scrollToBottom()
  })

  // Assert
  expect(scroll.element.scrollTop).toBe(800)
})

// Value: protects=a reader who scrolled up can find new Rows without losing their place;
// fails_when=an edit shows the button, a new Row does not, or a fresh Session retains it;
// seam=the clamped scroll container and the real Transcript store; no_claim=the AppKit fallback
test('offers a way to new Rows after scrolling up and clears it on a Session change', () => {
  // Arrange
  const { container } = render(<App />)
  const scroll = attachScrollGeometry(container, { clientHeight: 200, scrollHeight: 1000 })
  act(() => {
    receiveTranscript(transcriptDoc('one', ['a', 'b']))
  })
  scroll.element.scrollTop = 100
  fireEvent.scroll(scroll.element)
  // Act
  act(() => {
    receiveTranscript(transcriptDoc('one', ['a', 'b']))
  })
  expect(screen.queryByRole('button', { name: '新しい行へ移動' })).toBeNull()
  act(() => {
    receiveTranscript(transcriptDoc('one', ['b', 'c'], 1))
  })
  // Assert
  expect(screen.getByRole('button', { name: '新しい行へ移動' }).textContent).toBe('↓ 新しい行')
  expect(scroll.element.scrollTop).toBe(100)
  act(() => {
    receiveTranscript(transcriptDoc('two', ['d']))
  })
  expect(screen.queryByRole('button', { name: '新しい行へ移動' })).toBeNull()
})

for (const input of ['End', 'press']) {
  // Value: protects=the return to new Rows by key and button; fails_when=the reader stays unpinned;
  // seam=the real scroll listener; no_claim=the duration of the motion
  test(`returns to new Rows with ${input} and follows later Rows`, async () => {
    // Arrange
    const { container } = render(<App />)
    const scroll = attachScrollGeometry(container, { clientHeight: 200, scrollHeight: 1000 })
    act(() => {
      receiveTranscript(transcriptDoc('one', ['a', 'b']))
    })
    scroll.element.scrollTop = 100
    fireEvent.scroll(scroll.element)
    act(() => {
      receiveTranscript(transcriptDoc('one', ['a', 'b', 'c']))
    })
    const button = screen.getByRole('button', { name: '新しい行へ移動' })
    // Act
    if (input === 'End') fireEvent.keyDown(window, { key: 'End' })
    else fireEvent.click(button)
    // Assert
    await waitFor(() => expect(scroll.element.scrollTop).toBe(800))
    // Drawn after the last step of the motion, not with it
    await waitFor(() => expect(screen.queryByRole('button', { name: '新しい行へ移動' })).toBeNull())
    scroll.setGeometry({ scrollHeight: 1150 })
    act(() => {
      receiveTranscript(transcriptDoc('one', ['a', 'b', 'c', 'd']))
    })
    expect(scroll.element.scrollTop).toBe(950)
  })
}

// Value: protects=manual scrolling in a fresh Session while a previous return to new Rows was animating;
// fails_when=the stale animation keeps the new button on screen after reaching the end;
// seam=the clamped scroll container and Session replacement; no_claim=frame rate
test('clears the new Rows button at the bottom after a Session interrupts the last return', () => {
  // Arrange
  const { container } = render(<App />)
  const scroll = attachScrollGeometry(container, { clientHeight: 200, scrollHeight: 1000 })
  act(() => {
    receiveTranscript(transcriptDoc('one', ['a']))
  })
  scroll.element.scrollTop = 100
  fireEvent.scroll(scroll.element)
  act(() => {
    receiveTranscript(transcriptDoc('one', ['a', 'b']))
  })
  fireEvent.click(screen.getByRole('button', { name: '新しい行へ移動' }))

  // Act
  act(() => {
    receiveTranscript(transcriptDoc('two', ['c']))
  })
  scroll.element.scrollTop = 100
  fireEvent.scroll(scroll.element)
  act(() => {
    receiveTranscript(transcriptDoc('two', ['c', 'd']))
  })
  expect(screen.getByRole('button', { name: '新しい行へ移動' }).textContent).toBe('↓ 新しい行')
  scroll.element.scrollTop = 800
  fireEvent.scroll(scroll.element)

  // Assert
  expect(screen.queryByRole('button', { name: '新しい行へ移動' })).toBeNull()
})

/** An Answers document with one Prompt sent from the Input box at 5, and one Answer to it that is there. */
function answersWithOnePrompt() {
  return {
    generation: 'g1',
    prompts: [{ id: 1, text: '注文の明細を確認して', at: 5, delivery: '届きました' }],
    answers: [
      {
        id: 1,
        state: 'there' as const,
        label: 'Answer が届きました',
        unread: false,
        shown: [],
        items: [
          { kind: 'prompt' as const, id: 1, text: '注文の明細を確認して', deliveredAt: 6 },
          {
            kind: 'reply' as const,
            text: Array.from({ length: 40 }, (_, line) => `明細 ${line + 1}`).join('\n'),
            at: 7,
          },
        ],
        end: { at: 8, reason: 'turn' as const },
      },
    ],
  }
}

// Value: protects=issue 170: the way to new Rows points at a Row the reader can find below;
//   fails_when=the plugin's echo of a Prompt the Mirror already draws (withPrompts takes it out) shows the button;
//   no_claim=the HUD's Answers document (a fixed one stands in for it) and the Bridge's echo timing
test('shows no way to new Rows when the only new Row is the echo of a Prompt the Mirror already draws', () => {
  // Arrange: a Prompt sent from the Input box is drawn, and the reader scrolled up
  const { container } = render(<App />)
  const scroll = attachScrollGeometry(container, { clientHeight: 200, scrollHeight: 1000 })
  act(() => {
    receiveAnswers(answersWithOnePrompt())
    receiveTranscript(transcriptDoc('one', ['a', 'b']))
  })
  scroll.element.scrollTop = 100
  fireEvent.scroll(scroll.element)

  // Act: the Bridge's echo of that Prompt arrives as a Row of the plugin
  act(() => {
    receiveTranscript({
      ...transcriptDoc('one', ['a', 'b']),
      rows: [
        ...transcriptDoc('one', ['a', 'b']).rows,
        {
          kind: 'prompt',
          id: 'echo',
          text: '注文の明細を確認して',
          origin: 'plugin',
          from: 'desktop-walkthrough',
          firstSeen: 6,
        },
      ],
    })
  })

  // Assert
  expect(container.querySelectorAll('.prompt').length).toBe(1)
  expect(screen.queryByRole('button', { name: '新しい行へ移動' })).toBeNull()
  expect(scroll.element.scrollTop).toBe(100)
})

// Value: protects=issue 170: End in the Answers area scrolls the Answer to its end, and End and Shift+End keep their own
//   meaning while the way to new Rows shows;
//   fails_when=End where the focus sits in the Answers area (its section, after Shift+Tab or a click) leaves the Answer
//   where it was or returns to new Rows, or Shift+End is taken by the page;
//   no_claim=WebKit's layout (a fixed geometry stands in for the Answer's box), the motion of the scroll and the
//   selection Shift+End extends (only that the page leaves the key to WebKit)
test('scrolls the Answer to its end with End in the Answers area and leaves Shift+End to the page while the way to new Rows shows', async () => {
  // Arrange: an Answer that shows 100 of 600 is open, the reader scrolled up and a new Row arrived
  const { container } = render(<App />)
  const scroll = attachScrollGeometry(container, { clientHeight: 200, scrollHeight: 1000 })
  act(() => {
    receiveAnswers(answersWithOnePrompt())
    receiveTranscript(transcriptDoc('one', ['a', 'b']))
  })
  const answerBox = attachScrollGeometry(
    container,
    { clientHeight: 100, scrollHeight: 600 },
    '.answer-content',
  )
  scroll.element.scrollTop = 100
  fireEvent.scroll(scroll.element)
  act(() => {
    scroll.setGeometry({ scrollHeight: 1200 })
    receiveTranscript(transcriptDoc('one', ['a', 'b', 'c']))
  })
  const answer = screen.getByRole('region', { name: 'Answers area' })

  // Act: Shift+End in the Answers area and on the page, then End in the Answers area
  const shiftEndInAnswerKeptItsDefault = fireEvent.keyDown(answer, { key: 'End', shiftKey: true })
  const shiftEndKeptItsDefault = fireEvent.keyDown(document.body, { key: 'End', shiftKey: true })
  // gstack-timing-ok: an order, not a speed: a wrong scroll's first step (a 0 ms timer or a frame) is due first
  await new Promise((done) => setTimeout(done, 300))
  const answerTopAfterShiftEnd = answerBox.element.scrollTop
  fireEvent.keyDown(answer, { key: 'End' })
  // gstack-timing-ok: an order, not a speed: a wrong scroll's first step (a 0 ms timer or a frame) is due first
  await new Promise((done) => setTimeout(done, 300))

  // Assert
  expect(shiftEndInAnswerKeptItsDefault).toBe(true)
  expect(shiftEndKeptItsDefault).toBe(true)
  expect(answerTopAfterShiftEnd).toBe(0)
  expect(answerBox.element.scrollTop).toBe(500)
  expect(scroll.element.scrollTop).toBe(100)
  expect(screen.getByRole('button', { name: '新しい行へ移動' }).textContent).toBe('↓ 新しい行')
})

// Value: protects=issue 170: End in an Answers area folded to its summary (Shift+Tab in a short Mirror) is the area's;
//   the Transcript and the way to new Rows stay;
//   fails_when=End inside .answers returns to new Rows whenever the area scrolls no Answer with it;
//   why_new=the End case above passes with the .answers check taken out (scrollByKey's preventDefault covers it), and
//   no GUI case presses End in the Answers area;
//   seam=none;
//   no_claim=the Mirror height at which WebKit folds the area (offsetHeight stands in) and what WebKit does with End there
test('leaves End to an Answers area folded to its summary while the way to new Rows shows', async () => {
  // Arrange: the reader scrolled up, a new Row arrived, and only the summary of the Answers area fits
  const { container } = render(<App />)
  const scroll = attachScrollGeometry(container, { clientHeight: 200, scrollHeight: 1000 })
  act(() => {
    receiveAnswers(answersWithOnePrompt())
    receiveTranscript(transcriptDoc('one', ['a', 'b']))
  })
  scroll.element.scrollTop = 100
  fireEvent.scroll(scroll.element)
  act(() => {
    scroll.setGeometry({ scrollHeight: 1200 })
    receiveTranscript(transcriptDoc('one', ['a', 'b', 'c']))
  })
  Object.defineProperty(container.querySelector('.answer-summary'), 'offsetHeight', { value: 24 })
  const answers = screen.getByRole('region', { name: 'Answers area' })

  // Act: End where the focus sits in the folded area; a return to new Rows would take 200 ms
  const endKeptItsDefault = fireEvent.keyDown(answers, { key: 'End' })
  // gstack-timing-ok: an order, not a speed: a wrong scroll's first step (a 0 ms timer or a frame) is due first
  await new Promise((done) => setTimeout(done, 300))

  // Assert
  expect(endKeptItsDefault).toBe(true)
  expect(scroll.element.scrollTop).toBe(100)
  expect(screen.getByRole('button', { name: '新しい行へ移動' }).textContent).toBe('↓ 新しい行')
})

// Value: protects=issue 170: the way to new Rows goes once no Row is left below the reader;
//   fails_when=the Mirror grows until every Row shows while the reader is at the top (no scroll event comes) and the
//   button stays with nothing below it; no_claim=WebKit's own resize events (a resize event stands in for the panel's growth)
test('takes the way to new Rows away when the Mirror grows until every Row shows', () => {
  // Arrange: the reader is at the top and a new Row arrived below the fold
  const { container } = render(<App />)
  const scroll = attachScrollGeometry(container, { clientHeight: 200, scrollHeight: 1000 })
  act(() => {
    receiveTranscript(transcriptDoc('one', ['a', 'b']))
  })
  scroll.element.scrollTop = 0
  fireEvent.scroll(scroll.element)
  act(() => {
    scroll.setGeometry({ scrollHeight: 1100 })
    receiveTranscript(transcriptDoc('one', ['a', 'b', 'c']))
  })
  expect(screen.getByRole('button', { name: '新しい行へ移動' }).textContent).toBe('↓ 新しい行')

  // Act: the Mirror grows so that the whole Transcript fits; the scroll position stays 0, so no scroll event comes
  scroll.setGeometry({ clientHeight: 1100 })
  fireEvent(window, new Event('resize'))

  // Assert
  expect(scroll.element.scrollTop).toBe(0)
  expect(screen.queryByRole('button', { name: '新しい行へ移動' })).toBeNull()
})

// Value: protects=issue 170: the way to new Rows stays while the reader scrolls down part of the way, the new Row still
//   below;
//   fails_when=clearAtBottom clears the button on any scroll, not only at the bottom;
//   why_new=no case scrolls short of the bottom with the button shown: pnpm test passes without isAtBottom in
//   clearAtBottom; W229 scrolls up only before the Row;
//   seam=none;
//   no_claim=WebKit's scroll events (a scroll event on a fixed geometry stands in)
test('keeps the way to new Rows while the reader scrolls down short of the new Row', () => {
  // Arrange: the reader scrolled up and a new Row arrived below
  const { container } = render(<App />)
  const scroll = attachScrollGeometry(container, { clientHeight: 200, scrollHeight: 1000 })
  act(() => {
    receiveTranscript(transcriptDoc('one', ['a', 'b']))
  })
  scroll.element.scrollTop = 100
  fireEvent.scroll(scroll.element)
  act(() => {
    scroll.setGeometry({ scrollHeight: 1200 })
    receiveTranscript(transcriptDoc('one', ['a', 'b', 'c']))
  })

  // Act: the reader scrolls down to 600 of the 1000 the Transcript can scroll
  scroll.element.scrollTop = 600
  fireEvent.scroll(scroll.element)

  // Assert
  expect(scroll.element.scrollTop).toBe(600)
  expect(screen.getByRole('button', { name: '新しい行へ移動' }).textContent).toBe('↓ 新しい行')
})

// Value: protects=issue 170: the way to new Rows stays when the Mirror grows by less than what lies below the reader;
//   fails_when=a change of size clears the button though Rows are still below (in WebKit each new Row resizes the
//   Transcript, so the button would go as it shows);
//   why_new=the resize case above ends at the bottom; pnpm test passes with isAtBottom taken out of clearAtBottom, which
//   only W229 of the acting check (VM or CI) would see;
//   seam=none;
//   no_claim=WebKit's ResizeObserver (a window resize event stands in for the change of size)
test('keeps the way to new Rows when the Mirror grows but Rows are still below the reader', () => {
  // Arrange: the reader scrolled up and a new Row arrived below
  const { container } = render(<App />)
  const scroll = attachScrollGeometry(container, { clientHeight: 200, scrollHeight: 1000 })
  act(() => {
    receiveTranscript(transcriptDoc('one', ['a', 'b']))
  })
  scroll.element.scrollTop = 100
  fireEvent.scroll(scroll.element)
  act(() => {
    scroll.setGeometry({ scrollHeight: 1200 })
    receiveTranscript(transcriptDoc('one', ['a', 'b', 'c']))
  })

  // Act: the Mirror grows from 200 to 500 of the 1200 the Transcript needs; the scroll position stays, so no scroll event
  // comes
  scroll.setGeometry({ clientHeight: 500 })
  fireEvent(window, new Event('resize'))

  // Assert
  expect(scroll.element.scrollTop).toBe(100)
  expect(screen.getByRole('button', { name: '新しい行へ移動' }).textContent).toBe('↓ 新しい行')
})

// Value: protects=issue 170: a Row already drawn that grows (streaming) is no new Row;
//   fails_when=Rows are compared by their content rather than their ids, so an edit shows the button or moves the reader;
//   no_claim=how the Bridge streams a Row
test('shows no way to new Rows when a Row already drawn changes its text', () => {
  // Arrange
  const { container } = render(<App />)
  const scroll = attachScrollGeometry(container, { clientHeight: 200, scrollHeight: 1000 })
  act(() => {
    receiveTranscript(transcriptDoc('one', ['a', 'b']))
  })
  scroll.element.scrollTop = 100
  fireEvent.scroll(scroll.element)

  // Act: Row b keeps its id and gets a longer text
  act(() => {
    scroll.setGeometry({ scrollHeight: 1300 })
    receiveTranscript({
      ...transcriptDoc('one', ['a', 'b']),
      rows: [
        { kind: 'reply', id: 'a', text: 'Reply a', isFirstOfReply: true },
        { kind: 'reply', id: 'b', text: 'Reply b, now with the rest of its text', isFirstOfReply: true },
      ],
    })
  })

  // Assert
  expect(screen.getByText('Reply b, now with the rest of its text').isConnected).toBe(true)
  expect(screen.queryByRole('button', { name: '新しい行へ移動' })).toBeNull()
  expect(scroll.element.scrollTop).toBe(100)
})

// Value: protects=issue 170: the way to new Rows answers the Transcript alone, as at main; a Prompt the reader sends from
//   the Input box while scrolled up is theirs and shows no button;
//   fails_when=the drawn Rows of the last Transcript are kept as they were drawn (under the Answers of that moment), so the
//   reader's own Prompt counts as a new Row;
//   no_claim=where the Prompt is drawn
test('shows no way to new Rows when only the reader sends a Prompt while scrolled up', () => {
  // Arrange: the reader scrolled up in a Transcript with no Prompt of the Input box
  const { container } = render(<App />)
  const scroll = attachScrollGeometry(container, { clientHeight: 200, scrollHeight: 1000 })
  act(() => {
    receiveTranscript(transcriptDoc('one', ['a', 'b']))
  })
  scroll.element.scrollTop = 100
  fireEvent.scroll(scroll.element)

  // Act: the Input box sends a Prompt, which the Answers document carries before any Transcript change
  act(() => {
    scroll.setGeometry({ scrollHeight: 1060 })
    receiveAnswers({
      generation: 'g1',
      prompts: [{ id: 1, text: '次の手順は？', at: 5, delivery: '送信中' }],
      answers: [],
    })
  })

  // Assert
  expect(container.querySelectorAll('.prompt').length).toBe(1)
  expect(screen.queryByRole('button', { name: '新しい行へ移動' })).toBeNull()
  expect(scroll.element.scrollTop).toBe(100)
})
