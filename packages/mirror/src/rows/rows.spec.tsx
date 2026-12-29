import type { Row } from '@dw/protocol'
import { render, screen } from '@testing-library/react'
import { expect, test, vi } from 'vitest'

import { formatClockTime, formatDuration } from './duration'
import { RowView } from './RowView'

/** Draw one Row and return its container. */
function draw(row: Row) {
  return render(<RowView row={row} />).container
}

test('shows a prompt from the HUD under a dim line naming the plugin', () => {
  // Arrange
  const row: Row = {
    kind: 'prompt',
    id: 'p',
    text: 'Open page two',
    origin: 'plugin',
    from: 'desktop-walkthrough',
  }

  // Act
  const container = draw(row)

  // Assert
  expect(container.textContent).toBe('›From the desktop-walkthrough plugin❯Open page two')
})

test('shows a peer message as one collapsed line that names the sender', () => {
  // Arrange
  const row: Row = { kind: 'prompt', id: 'p', text: 'secret body', origin: 'peer', from: 'reviewer' }

  // Act
  const container = draw(row)

  // Assert
  expect(container.textContent).toBe('›Message from @reviewer (ctrl+o to expand)')
})

test('colours the bullet of a failed task notification with the error colour', () => {
  // Arrange
  const row: Row = {
    kind: 'prompt',
    id: 'p',
    text: 'Task failed',
    origin: 'task-notification',
    status: 'failed',
  }

  // Act
  const marker = draw(row).querySelector<HTMLElement>('.marker')

  // Assert
  expect(marker?.style.color).toBe('var(--error)')
})

test('draws the bullet on every reply block and ends a summary with a dim tag', () => {
  // Arrange
  const row: Row = { kind: 'reply', id: 'r', text: 'Checking.', isFirstOfReply: false, isSummary: true }

  // Act
  const container = draw(row)

  // Assert
  expect(container.querySelector('.marker')?.textContent).toBe('⏺')
  expect(container.textContent).toBe('⏺Checking. · summary')
})

test('draws nothing for a command that printed nothing', () => {
  // Arrange
  const row: Row = {
    kind: 'command-output',
    id: 'c',
    command: 'clear',
    args: '',
    text: '(no content)',
    isErrored: false,
  }

  // Act
  const container = draw(row)

  // Assert
  expect(container.innerHTML).toBe('')
})

test('hangs the output of a slash command in the gutter, in the error colour when it failed', () => {
  // Arrange
  const row: Row = {
    kind: 'command-output',
    id: 'c',
    command: 'compact',
    args: '',
    text: 'Not enough messages',
    isErrored: true,
  }

  // Act
  draw(row)

  // Assert
  expect(screen.getByText('Not enough messages').className).toBe('reply-error')
  expect(document.querySelector('.gutter')?.textContent).toBe('  ⎿  ')
})

test('words the duration of a finished turn as the terminal does', () => {
  // Arrange
  const durations = [0, 7_400, 66_000, 3_723_000, 93_780_000]

  // Act
  const words = durations.map(formatDuration)

  // Assert
  expect(words).toEqual(['0s', '7s', '1m 6s', '1h 2m 3s', '1d 2h 3m'])
})

// Value: protects=the Mirror writes the time a turn ended as the terminal does, whatever language the HUD's app declares
//   fails_when=the time follows the page's language, which is Japanese in StatusHUD.app: 15:04
//   seam=a default language that is Japanese, as in the app, and a time zone of the test's own
//   no_claim=a terminal whose LANG is not English
test('a turn that ended in the afternoon shows its time as the terminal writes it, with PM', () => {
  // Arrange
  const finishedAt = Date.UTC(2026, 11, 27, 15, 4)
  const write = Date.prototype.toLocaleTimeString
  const inJapanese = vi.spyOn(Date.prototype, 'toLocaleTimeString').mockImplementation(function (
    this: Date,
    language,
    options,
  ) {
    return write.call(this, language ?? 'ja-JP', options)
  })

  // Act
  const words = formatClockTime(finishedAt, 'UTC')
  inJapanese.mockRestore()

  // Assert
  expect(words.replace(/\s/u, ' ')).toBe('3:04 PM')
})

test('closes a turn with the dim marker, the verb and the time it took', () => {
  // Arrange
  const row: Row = { kind: 'turn-duration', id: 't', word: 'Baked', durationMs: 3_000 }

  // Act
  const container = draw(row)

  // Assert
  expect(container.textContent).toBe('✻Baked for 3s')
})

test('adds the slash command after a notice that has one', () => {
  // Arrange
  const row: Row = { kind: 'notice', id: 'n', text: 'Using Opus', command: '/model' }

  // Act
  const container = draw(row)

  // Assert
  expect(container.textContent).toBe('Using Opus · /model')
})

test("shows a line a plugin logged under the plugin's name", () => {
  // Arrange
  const row: Row = { kind: 'log', id: 'log-1', plugin: 'thinking-log', text: '✻ Comparing the two screens.' }

  // Act
  const container = draw(row)

  // Assert
  expect(container.textContent).toBe('⏺thinking-log: ✻ Comparing the two screens.')
})

// Value: protects=issue 356: the HUD's UI term label reads each kind of Row by its name in GLOSSARY.md;
//   fails_when=a kind has no name, or the name of another; seam=none; no_claim=what the HUD asks the page (W503)
test('each kind of Row carries its name for the UI term label', () => {
  // Arrange
  const rows: Row[] = [
    { kind: 'prompt', id: '1', text: 'Open page two', origin: 'human' },
    { kind: 'reply', id: '2', text: 'Checking.', isFirstOfReply: true, isSummary: false },
    { kind: 'command-output', id: '3', text: 'done', isErrored: false },
    { kind: 'turn-duration', id: '4', word: 'Worked', durationMs: 3000 },
    { kind: 'notice', id: '5', text: 'Compacted', command: null },
    { kind: 'log', id: '6', plugin: 'notes', text: 'saved' },
    {
      kind: 'tool',
      id: '7',
      tool: 'Bash',
      input: { command: 'pwd' },
      isRunning: true,
      isErrored: false,
      isInterrupted: false,
    },
    {
      kind: 'tool-group',
      id: '8',
      isActive: false,
      calls: ['src', 'docs'].map((folder) => ({
        tool: 'Bash',
        input: { command: `ls ${folder}` },
        output: { stdout: 'a.ts', stderr: '', interrupted: false },
        isRunning: false,
        isErrored: false,
        isInterrupted: false,
      })),
    },
    {
      kind: 'tool-group',
      id: '9',
      isActive: true,
      calls: ['Read the cart', 'Read the order'].map((description) => ({
        tool: 'Agent',
        input: { description, prompt: description },
        isRunning: true,
        isErrored: false,
        isInterrupted: false,
      })),
    },
  ] as Row[]

  // Act
  const names = rows.map((row) => draw(row).querySelector('[data-ui-term]')?.getAttribute('data-ui-term'))

  // Assert
  expect(names).toEqual([
    'Prompt row',
    'Reply row',
    'Command output row',
    'Turn duration row',
    'Notice row',
    'Log row',
    'Tool row',
    'Tool group row',
    // Agents that ran side by side have a layout of their own
    'Tool group row',
  ])
})
