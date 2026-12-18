/**
 * The page's two doors to the HUD: `window.dwMirror` (the HUD calls in with documents) and
 * {@link post} (the page tells the HUD that it is ready or names an Answer the reader acted on).
 *
 * Why it exists: in the HUD the page talks through WebKit's message handler; in a browser, where
 * the gallery and the tests run, there is no HUD, and what the page would have said is kept in
 * `window.dwMirrorPosted` instead so that it can be read back.
 */
import type { PageMessage } from '@dw/protocol'

import { receiveAnswers, receiveLive, receiveTranscript } from './store'
import { scrollToBottom } from './terminal'

declare global {
  interface Window {
    /** Called by the HUD with what the Bridge wrote. */
    dwMirror?: {
      receiveTranscript: typeof receiveTranscript
      receiveAnswers: typeof receiveAnswers
      receiveLive: typeof receiveLive
      /** Re-pin the transcript scroll container and scroll to the newest Row. */
      scrollToBottom: typeof scrollToBottom
    }
    /** What the page said while no HUD was listening. */
    dwMirrorPosted?: PageMessage[]
    webkit?: { messageHandlers?: { dw?: { postMessage: (message: PageMessage) => void } } }
  }
}

/** Open the door the HUD calls in through. Called once, when the page starts. */
export function installHost() {
  window.dwMirror = { receiveTranscript, receiveLive, receiveAnswers, scrollToBottom }
  post({ type: 'ready' })
}

/**
 * Tell the HUD something about the page.
 *
 * @param message - A ready signal or an action from the Answers area.
 */
export function post(message: PageMessage) {
  const handler = window.webkit?.messageHandlers?.dw
  if (handler) {
    handler.postMessage(message)
    return
  }
  // No HUD (a browser, a test): keep it where it can be read back
  window.dwMirrorPosted = [...(window.dwMirrorPosted ?? []), message]
}
