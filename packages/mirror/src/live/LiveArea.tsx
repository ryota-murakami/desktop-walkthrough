import type { LiveDocument, SendLine } from '@dw/protocol'
import { useState } from 'react'

import { Columns, Dim } from '../terminal'
import { Footer } from './Footer'
import { InputBox } from './InputBox'
import { SpinnerLine } from './SpinnerLine'
import './live.css'

/**
 * The area under the transcript: the Spinner line while a turn runs, the Input box, the line about the Prompt sent
 * last, and the footer.
 *
 * Why it exists: {@link App} reserves the place under the transcript for what changes while a turn
 * runs and for where the user writes. Rendered by {@link App} on every live document. There is no
 * Spinner line without a spinner in the document: the Mirror never invents a word of its own.
 *
 * @param props.live - The newest live document, undefined until the HUD has handed one over.
 * @param props.placeholder - Dim text for the empty Input box, when there is one to show.
 * @param props.sendLine - The HUD's words about the Prompt sent last (`送信中…`, then that it arrived), drawn dim
 *   under the Input box; null or absent for none.
 */
export function LiveArea({
  live,
  placeholder,
  sendLine = null,
}: {
  live: LiveDocument | undefined
  placeholder?: string
  sendLine?: SendLine
}) {
  // The footer hides hints that are false for a box with text, so it follows the box's draft
  const [hasDraft, setHasDraft] = useState(false)
  // So does a box that waits for the Esc that clears it
  const [awaitsSecondEsc, setAwaitsSecondEsc] = useState(false)
  const isBusy = live?.isBusy === true
  return (
    <Columns className="live-area">
      {isBusy && live?.spinner ? <SpinnerLine live={{ ...live, spinner: live.spinner }} /> : null}
      <InputBox
        isBusy={isBusy}
        {...(placeholder === undefined ? {} : { placeholder })}
        onDraftChange={setHasDraft}
        onAwaitsSecondEscChange={setAwaitsSecondEsc}
      />
      {sendLine === null ? null : (
        <div className="send-line">
          <Dim>{sendLine}</Dim>
        </div>
      )}
      <Footer live={live} hasDraft={hasDraft} awaitsSecondEsc={awaitsSecondEsc} />
    </Columns>
  )
}
