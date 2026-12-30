import { act, render, screen } from '@testing-library/react'
import { afterEach, expect, test } from 'vitest'

import { App } from '../App'
import { receiveLive, resetStore } from '../store'

afterEach(resetStore)

const live = (sideAnswers?: object[]) => ({ v: 1, isBusy: false, ...(sideAnswers ? { sideAnswers } : {}) })

// Value: protects=issue 320: an answer that went with a click can be read again; fails_when=the newest one stands last, a
//   failed one looks like an empty answer, or the group takes room before anything was asked
//   seam=the document the Bridge writes; no_claim=how it looks in the Mirror
test('the last answers beside the work stand folded in the Mirror, the newest first', () => {
  // Arrange
  const { container } = render(<App />)
  act(() => void receiveLive(live()))
  const before = container.querySelector('.side-answers')
  // Act
  act(
    () =>
      void receiveLive(
        live([
          { id: 'a', question: 'なぜ400？', text: '形の間違いです', at: 1, state: 'done' },
          { id: 'b', question: 'この印は？', text: '', at: 2, state: 'failed' },
        ]),
      ),
  )
  const group = container.querySelector('details')!
  group.open = true
  // Assert
  expect(before).toBeNull()
  expect(screen.queryByText('Side answer 2 件')).not.toBeNull()
  const rows = [...group.querySelectorAll('.side-answer')].map((row) => row.textContent)
  expect(rows[0]).toMatch(/^❔ この印は？.*答えを取れませんでした$/)
  expect(rows[1]).toMatch(/^❔ なぜ400？.*形の間違いです$/)
})

// Value: protects=it never counts as something to answer or to read; fails_when=the Answers area opens for it
test('an answer beside the work opens no Answers area', () => {
  const { container } = render(<App />)
  act(() => void receiveLive(live([{ id: 'a', question: 'なぜ？', text: 'こうです', at: 1, state: 'done' }])))
  expect(container.querySelector('section.answers')).toBeNull()
  expect(container.querySelector('details')!.open).toBe(false)
})
