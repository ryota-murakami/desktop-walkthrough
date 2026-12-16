import type { LiveDocument } from '@dw/protocol'

import { Columns } from '../terminal'
import { Footer } from './Footer'
import { SpinnerLine } from './SpinnerLine'
import './live.css'

/**
 * The area under the transcript: the Spinner line while a turn runs, and the footer.
 *
 * Why it exists: {@link App} reserves the place under the transcript for what changes while a turn
 * runs. Rendered by {@link App} on every live document. There is no Spinner line without a spinner in
 * the document: the Mirror never invents a word of its own. The page holds no Input box: the user
 * writes in the HUD's own box under the page (`hud/InputBox.swift`), which also names its keys.
 *
 * @param props.live - The newest live document, undefined until the HUD has handed one over.
 */
export function LiveArea({ live }: { live: LiveDocument | undefined }) {
  const isBusy = live?.isBusy === true
  return (
    <Columns className="live-area">
      {isBusy && live?.spinner ? <SpinnerLine live={{ ...live, spinner: live.spinner }} /> : null}
      <Footer live={live} />
    </Columns>
  )
}
