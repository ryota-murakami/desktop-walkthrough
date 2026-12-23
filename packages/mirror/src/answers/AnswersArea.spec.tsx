import type { AnswersDocument } from '@dw/protocol'
import { act, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, expect, test, vi } from 'vitest'

import higRules from '../../../../hud/HIGRules.swift?raw'
import { App } from '../App'
import { receiveAnswers, receiveTranscript, resetStore } from '../store'
import { withPrompts } from './AnswersArea'

afterEach(() => {
  vi.useRealTimers()
  resetStore()
  delete window.dwMirrorPosted
})

// Value: protects=the three local sends staying in order through a redraw (#99);
// fails_when=a tool update erases one, duplicates it or gives a background task the user's prompt;
// no_claim=native latency (measured in the VM)
test('three messages stay visible among tools when a session redraws a task notification', () => {
  // Arrange
  const tool = {
    kind: 'tool',
    id: 'tool',
    firstSeen: 2,
    tool: 'Read',
    input: { file_path: 'a' },
    isRunning: true,
    isErrored: false,
    isInterrupted: false,
  }
  const transcript = { v: 1, sessionId: 's', dropped: 0, rows: [tool] }
  receiveTranscript(transcript)
  const { container } = render(<App />)
  // Act
  const prompts = ['one', 'two', 'three'].map((text, id) => ({
    id,
    text,
    at: id * 2 + 1,
    delivery: '届きました',
  }))
  act(() => {
    receiveAnswers({ generation: 's', prompts, answers: [] })
  })
  const rows = () => [...container.querySelectorAll('.prompt')].map((node) => node.textContent)
  const before = rows()
  act(() => {
    receiveTranscript({
      ...transcript,
      rows: [
        tool,
        { kind: 'prompt', origin: 'task-notification', id: 'nt', text: 'Background command completed' },
      ],
    })
  })
  // Assert
  expect(before.join(' ')).toMatch(/one.*two.*three/)
  expect(rows()).toEqual(before)
  expect(rows()).toHaveLength(3)
  expect(screen.getAllByText('届きました')).toHaveLength(3)
})

const doc: AnswersDocument = {
  generation: 's',
  prompts: [],
  answers: [
    {
      id: 4,
      state: 'there',
      label: '回答が届きました',
      unread: true,
      items: [
        { kind: 'prompt', id: 4, text: 'この画像を Issue に登録して', deliveredAt: 2, context: 'ページ 3' },
        {
          kind: 'reply',
          text: '同じ症状なので新しく作らず、[Issue #127 Status bar](https://example.org/127) に追加しました。',
          at: 4,
        },
      ],
      shown: [],
      end: { at: 5, reason: 'turn' },
    },
  ],
}

// Value: protects=the explanation and working Issue link in the Answers area (#129);
// fails_when=hover clears unread, a link is lost or a close writes the wrong Answer id;
// no_claim=which app opens the link
test('the duplicate Issue explanation and link remain unread until the reader acts', () => {
  // Arrange
  receiveAnswers(doc)
  render(<App />)
  const area = screen.getByRole('region', { name: '回答欄' })
  // Act
  fireEvent.mouseEnter(area)
  // Assert
  expect(within(area).getByText('● 未読 1').hidden).toBe(false)
  expect(area.textContent).toContain('同じ症状なので新しく作らず')
  expect(area.textContent).toContain('（ページ 3）')
  expect(area.querySelector('time')?.dateTime).toBe('1970-01-01T00:00:00.002Z')
  expect(within(area).getByRole('link', { name: 'Issue #127 Status bar' }).getAttribute('href')).toBe(
    'https://example.org/127',
  )
  expect(window.dwMirrorPosted).toBeUndefined()
  fireEvent.click(within(area).getByText('回答が届きました'))
  fireEvent.click(within(area).getByRole('button', { name: 'この回答を閉じる' }))
  fireEvent.click(within(area).getByRole('button', { name: '元に戻す' }))
  expect(window.dwMirrorPosted).toEqual(
    ['read', 'close', 'undo'].map((action) => ({ type: 'answer', generation: 's', id: 4, action })),
  )
})

// Value: protects=each Prompt in an interrupted Answer (#96)
//   fails_when=the later question can only restore the first one or the page resends it
//   no_claim=the native Input box's Draft and composition checks
test('after Stop the reader can restore either Prompt around a completed reply', () => {
  // Arrange
  receiveAnswers({
    generation: 'walkthrough',
    prompts: [
      { id: 0, text: 'どの Issue ですか', at: 1, delivery: '既読' },
      { id: 68, text: 'リンクはどこですか', at: 4, delivery: '届きました' },
    ],
    answers: [
      {
        id: 0,
        state: 'stopped',
        label: '停止しました（返事は途中までです）',
        unread: false,
        items: [
          { kind: 'prompt', id: 0, text: 'どの Issue ですか', deliveredAt: 2, readAt: 2 },
          { kind: 'reply', text: 'Issue #127 です。', at: 3 },
          { kind: 'prompt', id: 68, text: 'リンクはどこですか', deliveredAt: 5 },
        ],
        shown: [],
        end: { at: 6, reason: 'stop' },
      },
    ],
  })
  render(<App />)
  const area = within(screen.getByRole('region', { name: '回答欄' }))

  // Act
  const restore = area.getAllByRole('button', { name: '入力欄に戻す' })
  expect(restore).toHaveLength(2)
  fireEvent.click(area.getByRole('button', { name: '入力欄に戻す', description: /リンクはどこですか/ }))
  fireEvent.click(area.getByRole('button', { name: '入力欄に戻す', description: /どの Issue ですか/ }))

  // Assert
  expect(area.getByText('停止しました（返事は途中までです）').hidden).toBe(false)
  expect(area.queryByRole('button', { name: 'もう一度送る' })).toBeNull()
  expect(window.dwMirrorPosted).toEqual([
    { type: 'answer', generation: 'walkthrough', action: 'restore', id: 68 },
    { type: 'answer', generation: 'walkthrough', action: 'restore', id: 0 },
  ])
})

// Value: protects=repeated questions keep separate recovery actions after a missing reply (#96)
//   fails_when=the second action restores the first offset or appears while the Bridge is working
//   no_claim=the HUD's disconnection timer
test('two identical Prompts can be restored separately after a lost or empty Answer', () => {
  // Arrange
  const answer = {
    id: 7,
    unread: false,
    shown: [],
    items: [
      { kind: 'prompt', id: 7, text: '次は？', deliveredAt: 1 },
      { kind: 'prompt', id: 41, text: '次は？', deliveredAt: 2 },
    ],
  }
  receiveAnswers({ ...doc, answers: [{ ...answer, state: 'preparing', label: '回答を準備中' }] })
  render(<App />)
  expect(screen.queryByRole('button', { name: '入力欄に戻す' })).toBeNull()

  // Act
  act(() => {
    receiveAnswers({ ...doc, answers: [{ ...answer, state: 'lost', label: '接続が切れました' }] })
  })
  fireEvent.click(screen.getAllByRole('button', { name: '入力欄に戻す' })[1]!)
  act(() => {
    receiveAnswers({
      ...doc,
      answers: [
        { ...answer, state: 'empty', label: '文章での返事はありません', end: { at: 3, reason: 'turn' } },
      ],
    })
  })
  fireEvent.click(screen.getAllByRole('button', { name: '入力欄に戻す' })[0]!)

  // Assert
  expect(screen.getAllByRole('button', { name: '入力欄に戻す' })).toHaveLength(2)
  expect(window.dwMirrorPosted).toEqual([
    { type: 'answer', generation: 's', action: 'restore', id: 41 },
    { type: 'answer', generation: 's', action: 'restore', id: 7 },
  ])
})

// Value: protects=the two distinct recovery actions for a single failed Prompt (#96)
//   fails_when=restoring a failed Prompt also retries it or the status has duplicate actions
//   no_claim=the native retry's effect on a Draft
test('a single failed Prompt still offers separate restore and retry actions in its status', () => {
  // Arrange
  receiveAnswers({
    generation: 'walkthrough',
    prompts: [],
    answers: [
      {
        id: 44,
        state: 'failed',
        label: '⚠ Claude Code に渡せませんでした',
        unread: false,
        items: [{ kind: 'prompt', id: 44, text: 'どの Issue ですか', deliveredAt: 2 }],
        shown: [],
      },
    ],
  })
  render(<App />)

  // Act
  fireEvent.click(screen.getByRole('button', { name: '入力欄に戻す' }))
  fireEvent.click(screen.getByRole('button', { name: 'もう一度送る' }))

  // Assert
  expect(window.dwMirrorPosted).toEqual([
    { type: 'answer', generation: 'walkthrough', action: 'restore', id: 44 },
    { type: 'answer', generation: 'walkthrough', action: 'retry', id: 44 },
  ])
})

// Value: protects=the first local send before the Bridge publishes a Transcript (#99);
// fails_when=the prompt only appears on a late redraw; no_claim=actual Bridge scheduling
test('a send appears in the Transcript before the first Bridge redraw and stays there once', () => {
  // Arrange
  const { container } = render(<App />)
  const prompts = [{ id: 0, at: 1, text: '/tmp/example.png', delivery: '送信中…' }]
  // Act
  act(() => {
    receiveAnswers({ generation: 'new', prompts, answers: [] })
  })
  const local = container.querySelector('.prompt')?.textContent
  act(() => {
    receiveTranscript({
      v: 1,
      sessionId: 's',
      dropped: 0,
      rows: [{ kind: 'prompt', origin: 'plugin', id: 'echo', text: '[HUD] /tmp/example.png' }],
    })
  })
  // Assert
  expect(local).toContain('/tmp/example.png')
  expect(container.querySelectorAll('.prompt')).toHaveLength(1)
  expect(container.querySelector('.prompt')?.textContent).toEqual(local)
})

// Value: protects=one complete local Prompt per send when the Transcript clips two identical prefixes
// fails_when=the truncated plugin echo also appears or hides a later send; no_claim=Bridge polling
test('a clipped Transcript echo replaces only one local send, including a path with the HUD prefix', () => {
  // Arrange
  const prefix = 'a'.repeat(60_000)
  const echo = { kind: 'prompt', origin: 'plugin', text: prefix + '…' } as const
  const document = {
    generation: 's',
    prompts: [
      { id: 0, text: prefix + 'x', at: 10, delivery: '既読' },
      { id: 1, text: prefix + 'y', at: 20, delivery: '既読' },
      { id: 2, text: '/' + prefix, at: 30, delivery: '既読' },
    ],
    answers: [],
  }
  // Act
  const rows = withPrompts(
    [
      { ...echo, id: 'first', firstSeen: 11 },
      { ...echo, id: 'extra', firstSeen: 12 },
      { ...echo, id: 'second', firstSeen: 21 },
      { ...echo, id: 'path', firstSeen: 31, text: '[HUD] /' + 'a'.repeat(59_993) + '…' },
    ],
    document,
  )
  // Assert
  expect(rows.map((row) => row.id)).toEqual(['inbox-0', 'extra', 'inbox-1', 'inbox-2'])
  expect(rows[0]).toMatchObject({ text: prefix + 'x' })
})

// Value: protects=the previous turn and other plugins when a local send repeats their words (#99);
// fails_when=the redraw drops all matching Rows or duplicates an idle submission;
// no_claim=the terminal's timing
test('each local send replaces just its own plugin echo, even when the words repeat', () => {
  // Arrange
  const row = { kind: 'prompt', origin: 'plugin', from: 'desktop-walkthrough', text: '続けて' }
  receiveTranscript({
    v: 1,
    sessionId: 's',
    dropped: 0,
    rows: [
      { ...row, id: 'previous', firstSeen: 10 },
      { ...row, id: 'other', from: 'another-plugin', firstSeen: 21 },
      { ...row, id: 'echo', firstSeen: 22, text: '続けて\n[HUD] On screen when this was written: Grid' },
      { ...row, id: 'card', firstSeen: 23, text: '[HUD] 続けて' },
      { ...row, id: 'separate', firstSeen: 24 },
      { ...row, id: 'second-echo', firstSeen: 32 },
    ],
  })
  const { container } = render(<App />)

  // Act
  act(() => {
    receiveAnswers({
      generation: 's',
      prompts: [
        { id: 0, text: '続けて', at: 20, delivery: '既読' },
        { id: 40, text: '続けて', at: 30, delivery: '届きました' },
      ],
      answers: [],
    })
  })

  // Assert
  expect(container.querySelectorAll('.prompt')).toHaveLength(6)
  expect(container.textContent).toContain('From the desktop-walkthrough plugin❯続けて')
  expect(container.textContent).toContain('From the another-plugin plugin❯続けて')
  expect(container.textContent).toContain('[HUD] 続けて')
  expect(container.textContent).not.toContain('On screen')
  expect(container.textContent).toMatch(/既読.*届きました/)
})

// Value: protects=one Prompt in the Mirror after the first idle send following Playground (#99);
// fails_when=the reminder or its screen context creates a second Prompt, or hides another sender's row;
// no_claim=the native Playground button
test('a Playground reminder on an idle submit replaces one matching plugin echo per send', () => {
  // Arrange
  const row = { kind: 'prompt', origin: 'plugin', from: 'desktop-walkthrough' }
  // The sentence as the HUD writes it: one that changes there and not here would show every such Prompt twice
  const reminder = /"↩ \\\(since\) (から Playground [^"]+)"/.exec(higRules)?.[1]
  expect(reminder).toContain('確かめ直してください。')
  const sent = `[HUD] /tmp/example.png\n↩ 14:05 ${reminder}`
  receiveTranscript({
    v: 1,
    sessionId: 's',
    dropped: 0,
    rows: [
      { ...row, id: 'before', text: sent.replace('14:05', '14:03'), firstSeen: 9 },
      { ...row, id: 'other', text: sent.replace('14:05', '14:04'), from: 'another-plugin', firstSeen: 11 },
      { ...row, id: 'first', text: sent + '\n[HUD] On screen when this was written: Grid', firstSeen: 12 },
      { ...row, id: 'extra', text: sent.replace('14:05', '14:06'), firstSeen: 13 },
      {
        ...row,
        id: 'ordinary',
        text: '[HUD] /tmp/example.png\n↩ 14:05 から Playground を使っていました。',
        firstSeen: 20,
      },
      // As a HUD of 0.22.5 or before wrote it, in a conversation that is read again after an update
      {
        ...row,
        id: 'second',
        text: sent.replace('14:05', '14:07').replace('を使って', 'に行って'),
        firstSeen: 21,
      },
    ],
  })
  const { container } = render(<App />)

  // Act
  act(() => {
    receiveAnswers({
      generation: 's',
      prompts: [
        { id: 0, text: '/tmp/example.png', at: 10, delivery: '既読' },
        { id: 620, text: '/tmp/example.png', at: 20, delivery: '届きました' },
      ],
      answers: [],
    })
  })

  // Assert
  expect(container.querySelectorAll('.prompt')).toHaveLength(6)
  expect(container.textContent).toContain('From the another-plugin plugin')
  expect(container.textContent).not.toContain('On screen')
  expect(container.textContent?.match(/確かめ直してください/g)).toHaveLength(3)
  expect(container.textContent).toMatch(/14:03.*既読.*14:04.*14:06.*届きました.*14:05/s)
})

// Value: protects=unread Answers while moving the keyboard past the collapsed summary (#96);
// fails_when=Tab, Shift+Tab or a modifier alone posts a read before the Answer opens;
// no_claim=the viewport height at which WebKit shows the summary
test('tabbing past the summary leaves the Answer unread until the reader opens it', () => {
  // Arrange
  receiveAnswers(doc)
  const { container } = render(<App />)
  const summary = container.querySelector('.answer-summary')!

  // Act
  fireEvent.keyDown(summary, { key: 'Tab' })
  fireEvent.keyDown(summary, { key: 'Shift' })
  fireEvent.keyDown(summary, { key: 'Tab', shiftKey: true })

  // Assert
  expect(window.dwMirrorPosted).toBeUndefined()
  fireEvent.click(summary)
  expect(window.dwMirrorPosted).toEqual([{ type: 'answer', generation: 's', id: 4, action: 'read' }])
  expect(screen.getByRole('region', { name: '回答欄' }).dataset.open).toBe('true')
})

// Value: protects=Shift+Tab from the native Input box when only the summary fits (#96);
//   fails_when=arrow keys mark a hidden Answer read or Enter leaves it hidden; no_claim=WebKit layout
test('the collapsed Answers area opens on Enter and leaves hidden replies unread on arrow keys', () => {
  // Arrange
  receiveAnswers(doc)
  const { container } = render(<App />)
  const area = screen.getByRole('region', { name: '回答欄' })
  Object.defineProperty(container.querySelector('.answer-summary'), 'offsetHeight', { value: 24 })
  area.focus()

  // Act
  fireEvent.keyDown(area, { key: 'ArrowLeft' })
  fireEvent.keyDown(area, { key: 'ArrowRight' })
  fireEvent.keyDown(area, { key: 'x' })

  // Assert
  expect(window.dwMirrorPosted).toBeUndefined()
  fireEvent.keyDown(area, { key: 'Enter' })
  expect(area.dataset.open).toBe('true')
  expect(window.dwMirrorPosted).toEqual([{ type: 'answer', generation: 's', id: 4, action: 'read' }])
})

// Value: protects=issue 170: the keys that page through text scroll the Answer the reader is in, by the page WebKit
//   steps on the Mac (what shows less 40 points, and at least four fifths of it), and mark it read;
//   fails_when=Page Down, Page Up, End or Home where the focus sits in the Answers area (its section) leaves the Answer
//   where it was, or pages by another amount;
//   no_claim=WebKit's layout (a fixed geometry stands in for the Answer's box) and the motion of the scroll
test('Page Down, Page Up, End and Home in the Answers area scroll the Answer by a page and to its ends', async () => {
  // Arrange: an Answer whose box shows 300 of 1300
  receiveAnswers(doc)
  const { container } = render(<App />)
  const area = screen.getByRole('region', { name: '回答欄' })
  const answerBox = container.querySelector<HTMLElement>('.answer-content')!
  let shownHeight = 300
  let answerTop = 0
  Object.defineProperties(answerBox, {
    clientHeight: { configurable: true, get: () => shownHeight },
    scrollHeight: { configurable: true, get: () => 1300 },
    scrollTop: {
      configurable: true,
      get: () => answerTop,
      set: (value: number) => {
        answerTop = Math.max(0, Math.min(value, 1300 - shownHeight))
      },
    },
  })
  const pressInAnswersArea = async (key: string) => {
    fireEvent.keyDown(area, { key })
    // gstack-timing-ok: an order, not a speed: happy-dom runs a smooth scrollTo in a 0 ms timer, due before this one
    await new Promise((done) => setTimeout(done, 50))
    return answerBox.scrollTop
  }

  // Act
  const tops = [
    await pressInAnswersArea('PageDown'),
    await pressInAnswersArea('PageDown'),
    await pressInAnswersArea('PageUp'),
    await pressInAnswersArea('End'),
    await pressInAnswersArea('Home'),
  ]
  shownHeight = 150
  const topAfterPageDownInSmallBox = await pressInAnswersArea('PageDown')

  // Assert: a page of a 300 box is 260 (300 less 40); of a 150 box, 120 (four fifths of it)
  expect(tops).toEqual([260, 520, 260, 1000, 0])
  expect(topAfterPageDownInSmallBox).toBe(120)
  expect(window.dwMirrorPosted).toContainEqual({ type: 'answer', generation: 's', id: 4, action: 'read' })
})

// Value: protects=issue 170: Space and the arrows with Option or Command scroll the Answer the reader is in as WebKit
//   scrolls a box on the Mac (Space and Option+Down a page down, Shift+Space and Option+Up a page up, Command+Down to
//   the end, Command+Up to the start);
//   fails_when=one of these keys where the focus sits in the Answers area (its section) leaves the Answer where it was,
//   or scrolls it by another amount or the other way;
//   no_claim=WebKit's layout (a fixed geometry stands in for the Answer's box) and the motion of the scroll
test('Space, Shift+Space and the arrows with Option or Command in the Answers area scroll the Answer by a page and to its ends', async () => {
  // Arrange: an Answer whose box shows 300 of 1300
  receiveAnswers(doc)
  const { container } = render(<App />)
  const area = screen.getByRole('region', { name: '回答欄' })
  const answerBox = container.querySelector<HTMLElement>('.answer-content')!
  let answerTop = 0
  Object.defineProperties(answerBox, {
    clientHeight: { configurable: true, get: () => 300 },
    scrollHeight: { configurable: true, get: () => 1300 },
    scrollTop: {
      configurable: true,
      get: () => answerTop,
      set: (value: number) => {
        answerTop = Math.max(0, Math.min(value, 1000))
      },
    },
  })
  const pressInAnswersArea = async (key: string, modifiers: Partial<KeyboardEventInit> = {}) => {
    fireEvent.keyDown(area, { key, ...modifiers })
    // gstack-timing-ok: an order, not a speed: happy-dom runs a smooth scrollTo in a 0 ms timer, due before this one
    await new Promise((done) => setTimeout(done, 50))
    return answerBox.scrollTop
  }

  // Act
  const tops = [
    await pressInAnswersArea(' '),
    await pressInAnswersArea(' '),
    await pressInAnswersArea(' ', { shiftKey: true }),
    await pressInAnswersArea('ArrowDown', { altKey: true }),
    await pressInAnswersArea('ArrowUp', { altKey: true }),
    await pressInAnswersArea('ArrowDown', { metaKey: true }),
    await pressInAnswersArea('ArrowUp', { metaKey: true }),
  ]

  // Assert: a page of a 300 box is 260 (300 less 40)
  expect(tops).toEqual([260, 520, 260, 520, 260, 1000, 0])
})

// Value: protects=issue 170: the keys WebKit leaves to a selection, to the system or to a control keep that meaning in
//   the Answers area;
//   fails_when=Shift+Down, Command+Option+Down or Control+Option+Down (VoiceOver's move) where the focus sits in the
//   Answers area, or Space on a control inside an Answer, scrolls the Answer or loses its default (Space would no
//   longer press the control);
//   no_claim=WebKit's layout and what WebKit itself does with each key
test('Shift or two modifiers with an arrow, and Space on a control, scroll no Answer in the Answers area', async () => {
  // Arrange: an Answer whose box shows 300 of 1300
  receiveAnswers(doc)
  const { container } = render(<App />)
  const area = screen.getByRole('region', { name: '回答欄' })
  const answerBox = container.querySelector<HTMLElement>('.answer-content')!
  const promptButton = within(answerBox).getByRole('button', { name: /この画像を Issue に登録して/ })
  let answerTop = 0
  Object.defineProperties(answerBox, {
    clientHeight: { configurable: true, get: () => 300 },
    scrollHeight: { configurable: true, get: () => 1300 },
    scrollTop: {
      configurable: true,
      get: () => answerTop,
      set: (value: number) => {
        answerTop = Math.max(0, Math.min(value, 1000))
      },
    },
  })

  // Act
  const keptDefaults = [
    fireEvent.keyDown(area, { key: 'ArrowDown', shiftKey: true }),
    fireEvent.keyDown(area, { key: 'ArrowDown', metaKey: true, altKey: true }),
    fireEvent.keyDown(area, { key: 'ArrowDown', ctrlKey: true, altKey: true }),
    fireEvent.keyDown(promptButton, { key: ' ' }),
  ]
  // gstack-timing-ok: an order, not a speed: happy-dom runs a smooth scrollTo in a 0 ms timer, due before this one
  await new Promise((done) => setTimeout(done, 50))

  // Assert
  expect(keptDefaults).toEqual([true, true, true, true])
  expect(answerBox.scrollTop).toBe(0)
})

// Value: protects=the six seconds to undo closing an Answer across a new Prompt (#96);
//   fails_when=another send cancels undo or resets its timer; no_claim=HUD receipt writes
test('a new Prompt and an Answer selection keep the original six seconds to undo a close', () => {
  // Arrange
  vi.useFakeTimers()
  receiveAnswers(doc)
  render(<App />)
  fireEvent.click(screen.getByRole('button', { name: 'この回答を閉じる' }))
  const prompts = [{ id: 12, text: '次の質問', at: 22, delivery: '送信中…' }]

  // Act
  act(() => {
    vi.advanceTimersByTime(1000)
    receiveAnswers({ generation: 's', prompts, answers: [] })
  })
  act(() => {
    vi.advanceTimersByTime(2000)
    receiveAnswers({
      ...doc,
      prompts,
      answers: [{ ...doc.answers[0]!, id: 12 }],
      show: { id: 12, request: 1 },
    })
  })

  // Assert
  act(() => {
    vi.advanceTimersByTime(2999)
  })
  expect(screen.getByText('元に戻す').hidden).toBe(false)
  act(() => {
    vi.advanceTimersByTime(1)
  })
  expect(screen.queryByText('元に戻す')).toBeNull()
})
