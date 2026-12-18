import type { LiveDocument } from '@dw/protocol'
import { act, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'

import { LiveArea } from './LiveArea'

const TURN_STARTED_AT = Date.UTC(2026, 10, 22, 12, 0, 0)

/** A busy live document of a turn that began at {@link TURN_STARTED_AT}. */
function busy(fields: Partial<LiveDocument>): LiveDocument {
  return {
    v: 1,
    isBusy: true,
    startedAt: TURN_STARTED_AT,
    spinner: { word: 'Puzzling', suffix: '…', mode: 'responding' },
    hint: 'esc to interrupt',
    ...fields,
  }
}

beforeEach(() => {
  vi.useFakeTimers()
  vi.setSystemTime(TURN_STARTED_AT)
  window.dwMirrorPosted = []
})

afterEach(() => {
  vi.useRealTimers()
})

test('shows no spinner line when the HUD names no spinner, even while a turn runs', () => {
  // Arrange
  const live = busy({})
  const { spinner: _spinner, ...withoutSpinner } = live

  // Act
  const { container } = render(<LiveArea live={withoutSpinner} />)

  // Assert
  expect(container.querySelector('.spinner-line')).toBeNull()
})

test('shows the word the terminal shows with its ellipsis', () => {
  // Arrange
  const live = busy({ spinner: { word: 'Wrangling', suffix: '…', mode: 'responding' } })

  // Act
  const { container } = render(<LiveArea live={live} />)

  // Assert
  expect(container.querySelector('.spinner-text')?.textContent).toBe('Wrangling… ')
})

test('shows the elapsed time and a quarter of the response length as tokens', () => {
  // Arrange
  const live = busy({ responseLength: 20_800 })
  const { container } = render(<LiveArea live={live} />)

  // Act
  act(() => {
    vi.advanceTimersByTime(40_000)
  })

  // Assert
  expect(container.querySelector('.spinner-text')?.textContent).toBe('Puzzling… (40s · ↓ 5.2k tokens)')
})

test('counts the token figure up when the response grows instead of jumping', () => {
  // Arrange
  const { container, rerender } = render(<LiveArea live={busy({ responseLength: 400 })} />)

  // Act
  rerender(<LiveArea live={busy({ responseLength: 600 })} />)
  act(() => {
    vi.advanceTimersByTime(100)
  })
  const midway = container.querySelector('.spinner-text')?.textContent
  act(() => {
    vi.advanceTimersByTime(3000)
  })
  const settled = container.querySelector('.spinner-text')?.textContent

  // Assert
  expect(midway).toBe('Puzzling… (0s · ↓ 118 tokens)')
  expect(settled).toBe('Puzzling… (3s · ↓ 150 tokens)')
})

test('shows an up arrow while the request is being sent', () => {
  // Arrange
  const live = busy({ spinner: { word: 'Puzzling', suffix: '…', mode: 'requesting' }, responseLength: 400 })

  // Act
  const { container } = render(<LiveArea live={live} />)

  // Assert
  expect(container.querySelector('.spinner-text')?.textContent).toBe('Puzzling… (0s · ↑ 100 tokens)')
})

test('shows the time alone once a silent turn has lasted sixteen seconds', () => {
  // Arrange
  const { container } = render(
    <LiveArea live={busy({ spinner: { word: 'Puzzling', suffix: '…', mode: 'requesting' } })} />,
  )

  // Act
  act(() => {
    vi.advanceTimersByTime(15_000)
  })
  const before = container.querySelector('.spinner-text')?.textContent
  act(() => {
    vi.advanceTimersByTime(2_000)
  })
  const after = container.querySelector('.spinner-text')?.textContent

  // Assert
  expect(before).toBe('Puzzling… ')
  expect(after).toBe('Puzzling… (17s)')
})

test('names the thinking by how long it has lasted and the effort of the turn', () => {
  // Arrange
  const thinking = busy({ spinner: { word: 'Puzzling', suffix: '…', mode: 'thinking' }, effort: 'max' })
  const { container } = render(<LiveArea live={thinking} />)

  // Act
  const atStart = container.querySelector('.spinner-text')?.textContent
  act(() => {
    vi.advanceTimersByTime(12_000)
  })
  const after12 = container.querySelector('.spinner-text')?.textContent

  // Assert
  expect(atStart).toBe('Puzzling… (0s · thinking with max effort)')
  expect(after12).toBe('Puzzling… (12s · still thinking with max effort)')
})

test('says how long the thinking took for two seconds after it ends and then stops saying it', () => {
  // Arrange
  const thinking = busy({ spinner: { word: 'Puzzling', suffix: '…', mode: 'thinking' } })
  const { container, rerender } = render(<LiveArea live={thinking} />)
  act(() => {
    vi.advanceTimersByTime(8_000)
  })

  // Act
  rerender(<LiveArea live={busy({ spinner: { word: 'Puzzling', suffix: '…', mode: 'responding' } })} />)
  const justAfter = container.querySelector('.spinner-text')?.textContent
  act(() => {
    vi.advanceTimersByTime(2_500)
  })
  const later = container.querySelector('.spinner-text')?.textContent

  // Assert
  expect(justAfter).toBe('Puzzling… (8s · thought for 8s)')
  expect(later).toBe('Puzzling… ')
})

test('turns the spinner red after twenty seconds without new text and back when text arrives', () => {
  // Arrange
  const { container, rerender } = render(<LiveArea live={busy({ responseLength: 400 })} />)

  // Act
  act(() => {
    vi.advanceTimersByTime(30_000)
  })
  const stalled = container.querySelector('.spinner-line')?.getAttribute('data-stall')
  rerender(<LiveArea live={busy({ responseLength: 800 })} />)
  const recovered = container.querySelector('.spinner-line')?.getAttribute('data-stall')

  // Assert
  expect(stalled).toBe('1')
  expect(recovered).toBe('0')
})

test('does not turn red while a tool runs, however quiet it is', () => {
  // Arrange
  const live = busy({ spinner: { word: 'Puzzling', suffix: '…', mode: 'tool-use' }, responseLength: 400 })
  const { container } = render(<LiveArea live={live} />)

  // Act
  act(() => {
    vi.advanceTimersByTime(60_000)
  })

  // Assert
  expect(container.querySelector('.spinner-line')?.getAttribute('data-stall')).toBe('0')
})

// Value: protects=the footer shows the Session's state from the terminal's hint (the mode, the background tasks) and the mode
//   labels; fails_when=the state is dropped with the keys, or a key of the terminal's own input is drawn;
//   no_claim=how the HUD lays the page out above its Input box (W157)
test('shows what the terminal hint says about the Session and the mode labels', () => {
  // Arrange
  const live = busy({
    hint: '⏵⏵ bypass permissions on · 2 background tasks · esc to interrupt',
    modes: ['focus', 'memory paused'],
  })

  // Act
  const { container } = render(<LiveArea live={live} />)

  // Assert
  expect(container.querySelector('.footer-hint')?.textContent).toBe(
    '⏵⏵ bypass permissions on · 2 background tasks',
  )
  expect(container.querySelector('.footer-modes')?.textContent).toBe('focus & memory paused')
})

// Value: protects=issue 98: the page names no key of the terminal's own input, since the Mirror's Input box is the HUD's;
//   fails_when=`esc to interrupt` or `? for shortcuts` shows above a box where those keys do something else;
//   no_claim=the HUD's own hint row (U361)
test("never draws the terminal's hints about its own input", () => {
  // Arrange
  const live = busy({ hint: '⏵⏵ accept edits on · esc to interrupt · ? for shortcuts' })

  // Act
  const { container } = render(<LiveArea live={live} />)

  // Assert
  expect(container.querySelector('.footer-hint')?.textContent).toBe('⏵⏵ accept edits on')
})

// Value: protects=no empty row stands between the conversation and the HUD's Input box; fails_when=a footer is drawn that
//   holds nothing; no_claim=the height the HUD gives the page
test('draws no footer when the terminal hint is about its own input alone', () => {
  // Arrange
  const live = busy({ hint: 'esc to interrupt' })

  // Act
  const { container } = render(<LiveArea live={live} />)

  // Assert
  expect(container.querySelector('.footer')).toBeNull()
})

// Value: protects=issue 98: the page has no box of its own, so no key crosses into the page's process and no second box
//   takes text nobody reads; fails_when=a textarea, an input or an editable element comes back into the page;
//   no_claim=the native box itself (W150 to W170, P5 to P17)
test("holds no text box: the HUD's Input box is the one place to type", () => {
  // Arrange
  const live = busy({ hint: '⏵⏵ accept edits on · esc to interrupt' })

  // Act
  const { container } = render(<LiveArea live={live} />)

  // Assert
  expect(container.querySelector('textarea, input, [contenteditable]')).toBeNull()
  expect(screen.queryByLabelText('Prompt')).toBeNull()
})

// Value: protects=the four HUD calls, including receiveAnswers, and one ready message on host installation
//   fails_when=focusInput or a message about a box comes back; no_claim=HUD handling of ready (hud/MirrorPage.swift)
test('offers the HUD the transcript, answers, the live state and the scroll, and no way to focus a box', async () => {
  // Arrange
  const { installHost } = await import('../host')

  // Act
  installHost()

  // Assert
  expect(Object.keys(window.dwMirror ?? {}).toSorted()).toEqual([
    'receiveAnswers',
    'receiveLive',
    'receiveTranscript',
    'scrollToBottom',
  ])
  expect(window.dwMirrorPosted).toEqual([{ type: 'ready' }])
})

test('opens the hint line with the pill of the permission mode', () => {
  // Arrange
  const live = busy({ permissionMode: 'bypassPermissions', hint: '2 shells · esc to interrupt' })

  // Act
  const { container } = render(<LiveArea live={live} />)

  // Assert
  expect(container.querySelector('.footer-hint')?.textContent).toBe('⏵⏵ bypass permissions on · 2 shells')
})

test('shows no pill in the default permission mode', () => {
  // Arrange
  const live = busy({ permissionMode: 'default', hint: '2 shells · esc to interrupt' })

  // Act
  const { container } = render(<LiveArea live={live} />)

  // Assert
  expect(container.querySelector('.footer-hint')?.textContent).toBe('2 shells')
})

// Value: protects=the permission mode's pill stands alone: Shift+Tab cycles nothing in the Mirror;
//   fails_when=`(shift+tab to cycle)` is drawn after the pill again; no_claim=the pill's colour (the tests of the pills above)
test('leaves out the chord that cycles the permission mode in the terminal', () => {
  // Arrange
  const live = busy({ permissionMode: 'bypassPermissions', hint: '(shift+tab to cycle) · esc to interrupt' })

  // Act
  const { container } = render(<LiveArea live={live} />)

  // Assert
  expect(container.querySelector('.footer-hint')?.textContent).toBe('⏵⏵ bypass permissions on')
})

// Value: protects=a full working row keeps its state (mode, background tasks, agents) and loses every key hint, also one bound
//   to another chord; fails_when=a key hint the list does not know by its words slips through, or state goes with it;
//   no_claim=hints of terminal states the Bridge never reports (the exit prompt, a paste)
test("keeps the Session's state and leaves out every key of the terminal's own input", () => {
  // Arrange
  const live = busy({
    hint: '⏵⏵ accept edits on (shift+tab to cycle) · 6 background tasks · ctrl+c to interrupt · ← 2 agents · ↓ to manage · ctrl+t to hide tasks',
  })

  // Act
  const { container } = render(<LiveArea live={live} />)

  // Assert
  expect(container.querySelector('.footer-hint')?.textContent).toBe(
    '⏵⏵ accept edits on · 6 background tasks · ← 2 agents',
  )
})
