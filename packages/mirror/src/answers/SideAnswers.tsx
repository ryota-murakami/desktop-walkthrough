import type { SideAnswers as SideAnswersList } from '@dw/protocol'

import { formatClockTime } from '../rows/duration'
import { Columns } from '../terminal'
import './answers.css'

/**
 * What the user asked beside the work and a copy of the conversation answered (issue 320), folded, the newest first.
 *
 * Why it exists: an answer beside the screen goes with the next click, and the user may want to read it again. It is no
 * Answer of the Answers area: it has no receipt and is never unread. Drawn by {@link App} between that area and the Input
 * box.
 */
export function SideAnswers({ answers }: { answers: SideAnswersList }) {
  if (answers.length === 0) return null
  return (
    <details className="answers side-answers" data-ui-term="Side answer" aria-label="Side answer">
      <summary>Side answer {answers.length} 件</summary>
      <Columns className="transcript">
        {answers.toReversed().map(({ id, question, text, at, state }) => (
          <div key={id} className="side-answer">
            <div>
              ❔ {question} <time dateTime={new Date(at).toISOString()}>{formatClockTime(at)}</time>
            </div>
            <div className="answer-text">{state === 'failed' ? '答えを取れませんでした' : text}</div>
          </div>
        ))}
      </Columns>
    </details>
  )
}
