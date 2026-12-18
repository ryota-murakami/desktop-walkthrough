import type { TranscriptDocument } from '@dw/protocol'
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'

import { AnswersArea, withPrompts } from './answers/AnswersArea'
import { LiveArea } from './live/LiveArea'
import { useReducedMotion } from './live/useReducedMotion'
import { Transcript } from './rows/Transcript'
import { useAnswers, useLive, useTranscript } from './store'
import { isAtBottom, useStickToBottom } from './terminal'

/**
 * Whether an incoming Transcript starts a fresh conversation rather than extending the current one.
 *
 * Why it exists: loading the first Transcript, switching Sessions (`sessionId` change), or replacing
 * all Rows with an unrelated set (e.g. `/clear`) should re-pin the Mirror to the newest Row even if
 * the reader had scrolled up earlier. Called by {@link App}.
 *
 * @param previous - The Transcript shown on the prior commit, if any.
 * @param next - The Transcript being committed now, if any.
 * @returns True when the Mirror should re-pin and scroll to the bottom.
 */
function isFreshTranscript(
  previous: TranscriptDocument | undefined,
  next: TranscriptDocument | undefined,
): boolean {
  if (!next) return false
  if (!previous || previous.sessionId !== next.sessionId) return true
  // Clearing rows (/clear), repopulating an empty Transcript, or resetting `dropped` starts a fresh Transcript
  if (
    (previous.rows.length > 0 && next.rows.length === 0) ||
    (previous.rows.length === 0 && next.rows.length > 0) ||
    next.dropped < previous.dropped
  ) {
    return true
  }
  // Same Session without ring-buffer trimming: completely disjoint non-empty Rows signal a fresh Transcript
  if (next.dropped === 0 && previous.rows.length > 0 && next.rows.length > 0) {
    const previousIds = new Set(previous.rows.map((row) => row.id))
    return !next.rows.some((row) => previousIds.has(row.id))
  }
  return false
}

/**
 * The Mirror: the Session's Transcript, drawn row by row, scrolling to follow new Rows, with the live
 * area under it.
 *
 * Why it exists: it is the page's root; `main.tsx` renders it and the HUD's documents reach it through
 * the store.
 */
export function App() {
  const transcript = useTranscript()
  const live = useLive()
  const answers = useAnswers()
  // Reset the Answers area for a new walkthrough, a request to show it or a new Prompt.
  const answersKey =
    answers && [answers.generation, answers.show?.request, answers.prompts.at(-1)?.id].join(':')
  const { ref: scrollRef, follow, pin } = useStickToBottom()
  const element = useRef<HTMLDivElement | null>(null)
  const attach = useCallback(
    (node: HTMLDivElement | null) => {
      element.current = node
      scrollRef(node)
    },
    [scrollRef],
  )
  const [newRows, setNewRows] = useState(false)
  const reducedMotion = useReducedMotion()
  const animation = useRef<number | null>(null)
  const cancelReturn = useCallback(() => {
    if (animation.current !== null) cancelAnimationFrame(animation.current)
    // A Session change can interrupt the return. The next manual scroll must still clear the button.
    animation.current = null
  }, [])
  const previousTranscriptRef = useRef<TranscriptDocument | undefined>(undefined)

  // Sync scroll before paint on every Transcript or live-area commit so layout changes never race scroll events
  useLayoutEffect(follow)

  useLayoutEffect(() => {
    const previous = previousTranscriptRef.current
    previousTranscriptRef.current = transcript
    if (isFreshTranscript(previous, transcript)) {
      cancelReturn()
      setNewRows(false)
      pin()
      return
    }
    // Streaming edits can grow a Row without adding one. Compare IDs even when old Rows dropped.
    if (
      previous &&
      transcript &&
      previous !== transcript &&
      element.current &&
      !isAtBottom(element.current)
    ) {
      const ids = new Set(previous.rows.map((row) => row.id))
      if (transcript.rows.some((row) => !ids.has(row.id))) setNewRows(true)
    }
  }, [transcript, pin, cancelReturn])

  // Rejoin the Transcript after the reader requests it. Honor Reduce motion.
  const reveal = useCallback(() => {
    const target = element.current
    if (!target) return
    const start = performance.now()
    const from = target.scrollTop
    const duration = reducedMotion ? 0 : 200
    const move = () => {
      const fraction = duration ? (performance.now() - start) / duration : 1
      if (fraction >= 1) {
        pin()
        setNewRows(false)
        animation.current = null
        return
      }
      target.scrollTop = from + (target.scrollHeight - target.clientHeight - from) * (1 - (1 - fraction) ** 3)
      animation.current = requestAnimationFrame(move)
    }
    cancelReturn()
    move()
  }, [cancelReturn, pin, reducedMotion])

  useEffect(() => {
    const end = (event: KeyboardEvent) => {
      if (!newRows || event.key !== 'End' || event.defaultPrevented) return
      event.preventDefault()
      reveal()
    }
    window.addEventListener('keydown', end)
    return () => {
      window.removeEventListener('keydown', end)
      cancelReturn()
    }
  }, [cancelReturn, newRows, reveal])

  return (
    <div className="mirror">
      <div className="mirror-transcript">
        <div
          ref={attach}
          className="mirror-scroll"
          onScroll={(event) => {
            if (newRows && animation.current === null && isAtBottom(event.currentTarget)) setNewRows(false)
          }}
        >
          {/* The first child is what grows; the scroll hook watches it */}
          {transcript || answers?.prompts.length ? (
            <Transcript key={transcript?.sessionId} rows={withPrompts(transcript?.rows ?? [], answers)} />
          ) : (
            <p className="mirror-empty dim dim-inactive">Waiting for the session…</p>
          )}
        </div>
        {newRows && (
          <button type="button" className="new-rows" aria-label="新しい行へ移動" onClick={reveal}>
            ↓ 新しい行
          </button>
        )}
      </div>
      {answers && <AnswersArea key={answersKey} document={answers} />}
      <LiveArea live={live} />
      {answers?.question && <div className="question">{answers.question}</div>}
    </div>
  )
}
