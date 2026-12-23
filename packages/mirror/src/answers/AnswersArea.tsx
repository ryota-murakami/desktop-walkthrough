import type { AnswersDocument, PageMessage, Row } from '@dw/protocol'
import { type KeyboardEvent, useEffect, useLayoutEffect, useRef, useState } from 'react'

import { post } from '../host'
import { formatClockTime } from '../rows/duration'
import { ReplyRow } from '../rows/ReplyRow'
import { Columns } from '../terminal'
import './answers.css'

type View = AnswersDocument['answers'][number]
type Action = Extract<PageMessage, { type: 'answer' }>['action']

// A page as WebKit steps one on the Mac: what shows less 40 points, and at least four fifths of it
const PAGE_OVERLAP_PX = 40
const PAGE_FRACTION = 0.8

/** Where one key moves an Answer's box: to its start or end, or a page up or down. */
type KeyMove = 'start' | 'end' | 'pageUp' | 'pageDown'

/** The keys that scroll a box with no modifier held, in one move each. */
const MOVES_WITHOUT_MODIFIER = new Map<string, KeyMove>([
  ['Home', 'start'],
  ['End', 'end'],
  ['PageUp', 'pageUp'],
  ['PageDown', 'pageDown'],
])

/**
 * Merge local sends with each terminal redraw. Keep terminal order stable when
 * two tool rows trade places. A plugin echo from an idle submit is redundant.
 */
export function withPrompts(rows: Row[], document?: AnswersDocument): Row[] {
  if (!document?.prompts.length) return rows
  const merged: Row[] = []
  let i = 0
  const prompts = document.prompts
  // An idle submit can echo once per inbox line, even when several sends use the same words.
  const echoes = new Map<string, number[]>()
  for (const prompt of prompts) {
    // hooks/mirror.ts clips the plugin Row after register.ts prefixes a leading slash.
    // Only the lookup key is clipped. Keep the complete local text and each send's time.
    const limit = 60_000 - (prompt.text.startsWith('/') ? '[HUD] '.length : 0)
    const key = prompt.text.length > limit ? prompt.text.slice(0, limit) + '…' : prompt.text
    const times = echoes.get(key)
    if (times) times.push(prompt.at)
    else echoes.set(key, [prompt.at])
  }
  const insertThrough = (time: number) => {
    while ((prompts[i]?.at ?? Number.NaN) <= time) {
      const prompt = prompts[i++]
      if (prompt)
        merged.push({
          kind: 'prompt',
          id: 'inbox-' + prompt.id,
          origin: 'mirror',
          text: prompt.text,
          delivery: prompt.delivery,
        })
    }
  }
  for (const row of rows) {
    if (
      row.kind === 'prompt' &&
      row.origin === 'plugin' &&
      (!row.from || row.from === 'desktop-walkthrough')
    ) {
      // The Bridge prefixes a leading slash and appends one context line. Older Rows omit sender or time.
      const text = row.text
        .replace(/^\[HUD\] (?=\/)/, '')
        .replace(/\n\[HUD\] On screen when this was written: [^\n]*$/, '')
      // AskNotificationRule.promptCarryingPlayground appends this exact line to the first
      // send after Playground (に行っていました up to 0.22.5). Prefer a literal match if the user typed the line themselves.
      const typed = text.replace(
        /\n↩ (?:[01]\d|2[0-3]):[0-5]\d から Playground (?:を使って|に行って)いました。続ける前に、このウォークスルーが用意した状態（ブランチ、ファイル、起動したサービス、止めたデバッガ、データ、ウィンドウ）を確かめ直してください。$/,
        '',
      )
      const times = [echoes.get(text), echoes.get(typed)].find(
        (sends) => sends?.[0] !== undefined && sends[0] <= (row.firstSeen ?? Infinity),
      )
      if (times) {
        times.shift()
        continue
      }
    }
    insertThrough(row.firstSeen ?? 0)
    merged.push(row)
  }
  insertThrough(Infinity)
  return merged
}

/** Keep the entire Markdown block intact while folding its display to eight rows. */
function AnswerText({ text }: { text: string }) {
  const block = useRef<HTMLDivElement>(null)
  const [expanded, setExpanded] = useState(false)
  const [extra, setExtra] = useState(0)
  useLayoutEffect(() => {
    const node = block.current
    if (!node) return
    const measure = () => {
      const height = parseFloat(getComputedStyle(node).lineHeight)
      const lines = height ? Math.round(node.scrollHeight / height) : text.split('\n').length
      setExtra(Math.max(0, lines - 8))
    }
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(node)
    return () => observer.disconnect()
  }, [text])
  return (
    <>
      <div ref={block} className="answer-text" data-folded={!expanded && extra > 0}>
        <ReplyRow row={{ kind: 'reply', id: 'answer', text, isFirstOfReply: true }} />
      </div>
      {extra > 0 && !expanded && (
        <button onClick={() => setExpanded(true)}>続きを読む（あと {extra} 行）</button>
      )}
    </>
  )
}

/** A single Answer stays readable while the Transcript above it scrolls through tool calls. */
export function AnswersArea({ document: doc }: { document: AnswersDocument }) {
  const { answers, generation } = doc
  const selection = [doc.show?.request, doc.prompts.at(-1)?.id].join(':')
  const [previousSelection, setPreviousSelection] = useState(selection)
  const [chosen, setChosen] = useState(doc.show?.id)
  const [expanded, setExpanded] = useState(!!doc.show)
  const [undo, setUndo] = useState<number>()
  const [fullPrompt, setFullPrompt] = useState<number>()
  const undoButton = useRef<HTMLButtonElement>(null)
  const summary = useRef<HTMLButtonElement>(null)
  const area = useRef<HTMLElement>(null)
  const content = useRef<HTMLDivElement>(null)
  const newest = answers.at(-1)
  const current = answers.find((x) => x.id === chosen) ?? newest
  const index = current ? answers.indexOf(current) : -1
  const unread = answers.filter((x) => x.unread).length
  // A new Prompt selects the newest Answer. Keep the original undo window until the walkthrough changes.
  if (selection !== previousSelection) {
    setPreviousSelection(selection)
    setChosen(doc.show?.id)
    setExpanded(!!doc.show)
    setFullPrompt(undefined)
  }
  const send = (action: Action, id: number, key?: string) =>
    post({ type: 'answer', generation, action, id, ...(key ? { key } : {}) })
  useEffect(() => {
    if (undo === undefined) return
    undoButton.current?.focus()
    const timer = setTimeout(() => {
      if (undoButton.current?.matches(':focus')) {
        if (area.current?.querySelector('.answer-controls')) area.current.focus()
        else post({ type: 'answer', generation, id: undo, action: 'input' })
      }
      setUndo(undefined)
    }, 6000)
    return () => clearTimeout(timer)
  }, [undo, generation])
  if (!current && undo === undefined) return null
  const show = (answer?: View) => {
    if (!answer) return
    setChosen(answer.id)
    if (answer.unread) send('read', answer.id)
  }
  const read = () => {
    if (current?.unread) send('read', current.id)
  }
  const close = () => {
    if (current) {
      send('close', current.id)
      setUndo(current.id)
    }
  }
  const failure = current && ['failed', 'lost', 'empty', 'stopped'].includes(current.state)
  // The Answer id identifies only the first Prompt. Let the reader choose which question to restore.
  const restoreEach = failure && current.items.filter((item) => item.kind === 'prompt').length > 1
  return (
    <section
      ref={area}
      className="answers"
      aria-label="回答欄"
      tabIndex={-1}
      data-unread={!!unread}
      data-open={expanded || undo !== undefined}
      onKeyDown={(event) => {
        if (event.key === 'Escape') {
          event.preventDefault()
          send('input', current?.id ?? 0)
        } else if (summary.current?.offsetHeight) {
          // Shift+Tab from the native Input box focuses this section even when only its summary fits.
          if (event.key === 'Enter' || event.key === ' ') {
            event.preventDefault()
            summary.current.click()
          }
        } else if (event.key === 'ArrowLeft') show(answers[index - 1])
        else if (event.key === 'ArrowRight') show(answers[index + 1])
        else if (!['Tab', 'Shift', 'Control', 'Alt', 'Meta'].includes(event.key)) {
          if (content.current) scrollByKey(event, content.current)
          read()
        }
      }}
    >
      <button
        ref={summary}
        className="answer-summary"
        onKeyDown={(event) => {
          // Only activating the summary reveals an Answer. Escape still goes to the Input box.
          if (event.key !== 'Escape') event.stopPropagation()
        }}
        onClick={() => {
          setExpanded(true)
          read()
        }}
      >
        回答 {answers.length} 件（未読 {unread}）▲
      </button>
      {undo !== undefined && (
        <div>
          回答を閉じました{' '}
          <button
            ref={undoButton}
            onClick={() => {
              send('undo', undo)
              setChosen(undo)
              setUndo(undefined)
            }}
          >
            元に戻す
          </button>
        </div>
      )}
      {current && (
        <>
          <div className="answer-controls">
            <span>回答{answers.length > 1 ? ' ' + (index + 1) + '/' + answers.length : ''}</span>
            {!!unread && <span className="answer-unread">● 未読 {unread}</span>}
            {newest?.unread && newest !== current && <button onClick={() => show(newest)}>新しい回答</button>}
            <button aria-label="前の回答" disabled={!index} onClick={() => show(answers[index - 1])}>
              ‹
            </button>
            <button
              aria-label="次の回答"
              disabled={index === answers.length - 1}
              onClick={() => show(answers[index + 1])}
            >
              ›
            </button>
            <button
              aria-label={expanded ? '回答欄を戻す' : '回答欄を広げる'}
              onClick={() => {
                read()
                setExpanded(!expanded)
              }}
            >
              ⤢
            </button>
            {(current.end || failure) && (
              <button aria-label="この回答を閉じる" onClick={close}>
                ×
              </button>
            )}
          </div>
          <div key={current.id} ref={content} className="answer-content" onClick={read} onWheel={read}>
            <Columns className="transcript">
              {current.items.map((item, i) =>
                item.kind === 'prompt' ? (
                  <div key={item.id} className={restoreEach ? 'answer-prompt-row' : undefined}>
                    <button
                      id={'answer-prompt-' + item.id}
                      className="answer-prompt"
                      data-full={item.id === fullPrompt}
                      onClick={() => setFullPrompt(item.id === fullPrompt ? undefined : item.id)}
                    >
                      <span>❯ {item.text}</span>
                      {item.context && <span>（{item.context}）</span>}
                      <time dateTime={new Date(item.sentAt ?? item.deliveredAt).toISOString()}>
                        {formatClockTime(item.sentAt ?? item.deliveredAt)}
                      </time>
                    </button>
                    {restoreEach && (
                      <button
                        aria-describedby={'answer-prompt-' + item.id}
                        onClick={() => send('restore', item.id)}
                      >
                        入力欄に戻す
                      </button>
                    )}
                  </div>
                ) : (
                  <AnswerText text={item.text} key={'reply-' + i} />
                ),
              )}
              {current.isCut && <div>…（続きはこの上の会話にあります）</div>}
              {current.shown.map((surface) => (
                <button key={surface.key} onClick={() => send('surface', current.id, surface.key)}>
                  {surface.title}
                </button>
              ))}
            </Columns>
          </div>
          <div className="answer-status" onClick={read} data-state={current.state}>
            {current.label}
            {current.state === 'failed' && (
              <button onClick={() => send('retry', current.id)}>もう一度送る</button>
            )}
            {failure && !restoreEach && (
              <button onClick={() => send('restore', current.id)}>入力欄に戻す</button>
            )}
          </div>
        </>
      )}
    </section>
  )
}

/**
 * Scroll an Answer by a key the way WebKit scrolls a box that has the focus on the Mac.
 *
 * Why it exists: the focus in the Answers area sits on its section, put there by Shift+Tab from the Input box or a
 * click in an Answer. The section does not scroll, and WebKit's scroll by a key walks up from the focus, so it never
 * reaches the Answer's box inside (issue 170). Called by the section's key handler in {@link AnswersArea}.
 *
 * @param event - The key pressed in the Answers area. {@link moveForKey} says which keys scroll; any other stays the
 *   page's, as does Space on a control inside the area, which presses the control.
 * @param box - The box of the Answer shown (`.answer-content`), the one that scrolls.
 *
 * @example
 * ```ts
 * scrollByKey(event, box) // Page Down in a box that shows 300 of 1300 at 0: scrolls smoothly to 260
 * ```
 */
function scrollByKey(event: KeyboardEvent, box: HTMLElement) {
  const move = moveForKey(event)
  // Space on a control inside the area presses the control
  if (!move || (event.key === ' ' && event.target !== event.currentTarget)) return
  const page = Math.max(box.clientHeight * PAGE_FRACTION, box.clientHeight - PAGE_OVERLAP_PX)
  const tops: Record<KeyMove, number> = {
    start: 0,
    end: box.scrollHeight,
    pageUp: box.scrollTop - page,
    pageDown: box.scrollTop + page,
  }
  // From a button inside the box WebKit would scroll it as well, a second page
  event.preventDefault()
  box.scrollTo({ top: tops[move], behavior: 'smooth' })
}

/**
 * The move a key makes in a box with the focus on the Mac, for each key WebKit scrolls by in one move.
 *
 * Why it exists: {@link scrollByKey} copies WebKit's own table (`scrollGranularityForKeyboardEvent`) into the Answers
 * area, where WebKit cannot scroll from the focus (issue 170).
 *
 * @param event - A key pressed in the Answers area.
 * @returns
 * - `pageDown` or `pageUp` for Page Down or Page Up, Space or Shift+Space, and Option+Down or Option+Up
 * - `end` or `start` for End or Home, and Command+Down or Command+Up
 * - undefined for any other key. Shift+End and Shift with an arrow extend a selection; Control belongs to the system
 *   (Mission Control, VoiceOver); Up or Down alone WebKit scrolls by on and on from its key down to its key up, which
 *   one move per key down cannot copy
 *
 * @example
 * ```ts
 * moveForKey(event) // Shift+Space => 'pageUp'; Command+Down => 'end'; Down alone => undefined
 * ```
 */
function moveForKey(event: KeyboardEvent): KeyMove | undefined {
  const { key, shiftKey, altKey, ctrlKey, metaKey } = event
  if (ctrlKey) return undefined
  // Option+Space types a no-break space, and Command+Space is Spotlight's
  if (key === ' ') {
    if (altKey || metaKey) return undefined
    return shiftKey ? 'pageUp' : 'pageDown'
  }
  if (key === 'ArrowDown' || key === 'ArrowUp') {
    const isDown = key === 'ArrowDown'
    // WebKit takes no arrow with Shift, nor with Option and Command together
    if (shiftKey || (altKey && metaKey)) return undefined
    if (metaKey) return isDown ? 'end' : 'start'
    if (altKey) return isDown ? 'pageDown' : 'pageUp'
    // Up or Down alone: WebKit scrolls by it on and on until the key comes up
    return undefined
  }
  // Shift+End extends a selection
  if (shiftKey || altKey || metaKey) return undefined
  return MOVES_WITHOUT_MODIFIER.get(key)
}
