import type { TranscriptDocument } from '@dw/protocol'
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'

import { AnswersArea, withPrompts } from './answers/AnswersArea'
import { SideAnswers } from './answers/SideAnswers'
import { LiveArea } from './live/LiveArea'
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
  // What is drawn: the Transcript's Rows with the Input box's Prompts, less the plugin's echo of each
  const rows = useMemo(() => withPrompts(transcript?.rows ?? [], answers), [transcript, answers])
  const element = useRef<HTMLDivElement | null>(null)
  const [newRows, setNewRows] = useState(false)
  const animation = useRef<number | null>(null)
  // The way to new Rows goes once the reader is at the bottom, by a scroll or a change of size; a return that runs
  // takes it away itself at its end
  const clearAtBottom = useCallback(() => {
    if (animation.current === null && element.current && isAtBottom(element.current)) setNewRows(false)
  }, [])
  const { ref: scrollRef, follow, pin } = useStickToBottom(clearAtBottom)
  const attach = useCallback(
    (node: HTMLDivElement | null) => {
      element.current = node
      scrollRef(node)
    },
    [scrollRef],
  )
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
    // Streaming edits can grow a Row without adding one, and withPrompts() takes out the plugin's echo of a Prompt
    // that is drawn already: compare the ids of the Rows drawn before and now, under the same Answers, even when
    // old Rows dropped
    if (
      previous &&
      transcript &&
      previous !== transcript &&
      element.current &&
      !isAtBottom(element.current)
    ) {
      const drawn = new Set(withPrompts(previous.rows, answers).map((row) => row.id))
      if (rows.some((row) => !drawn.has(row.id))) setNewRows(true)
    }
  }, [transcript, answers, rows, pin, cancelReturn])

  // Rejoin the Transcript after the reader requests it, in 200 ms
  const reveal = useCallback(() => {
    const target = element.current
    if (!target) return
    const start = performance.now()
    const from = target.scrollTop
    const move = () => {
      const fraction = (performance.now() - start) / 200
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
  }, [cancelReturn, pin])

  useEffect(() => {
    const end = (event: KeyboardEvent) => {
      if (!newRows || event.key !== 'End' || event.defaultPrevented) return
      // With a modifier End is the page's (Shift+End extends a selection), and in the Answers area it scrolls the Answer
      if (event.shiftKey || event.altKey || event.ctrlKey || event.metaKey) return
      if (event.target instanceof Element && event.target.closest('.answers')) return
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
      <div className="mirror-transcript" data-ui-term="Transcript">
        <div ref={attach} className="mirror-scroll" onScroll={clearAtBottom}>
          {/* The first child is what grows; the scroll hook watches it */}
          {transcript || answers?.prompts.length ? (
            <Transcript key={transcript?.sessionId} rows={rows} />
          ) : (
            <p className="mirror-empty dim dim-inactive">Waiting for the session…</p>
          )}
        </div>
        {newRows && (
          <button
            type="button"
            className="new-rows"
            data-ui-term="New rows button"
            aria-label="新しい行へ移動"
            onClick={reveal}
          >
            ↓ 新しい行
          </button>
        )}
      </div>
      {answers && <AnswersArea key={answers.generation} document={answers} />}
      <SideAnswers answers={live?.sideAnswers ?? []} />
      <LiveArea live={live} />
    </div>
  )
}
