import { vi } from 'vitest'

import { EXPLAINER_PAGE, bodyWithoutScripts, inlineScripts, readText } from './pages'

/** The Explainer's page, loaded into the specs' DOM with one diagram that is still being drawn. */
export type MountedExplainerPage = {
  /** Every message the page posted on the `dw` channel, in order. */
  posted: unknown[]
  /** Let the diagram finish, and wait until the page has gone on after it. */
  finishDiagrams(): Promise<void>
}

/**
 * Load explainer/page.html into the DOM of the spec and run its scripts, as the HUD's web view does.
 *
 * Why it exists: what the page starts before its diagrams are drawn, and what after, is the order of
 * its own main script. The HUD's side and the libraries are stood in for: the `dw` message channel,
 * `ResizeObserver`, marked (it gives `html` whatever the Markdown is) and mermaid, whose `render`
 * answers only when the spec calls {@link MountedExplainerPage.finishDiagrams}. highlight.js is left out.
 *
 * @param html - What marked makes of the page's Markdown. It needs a `pre > code.language-mermaid`.
 * @param data - More of the page's data, as `dw` writes it: `asked` for a stacked page.
 * @returns What the page posted, and the end of its diagrams.
 */
export function mountExplainerPage(
  html: string,
  data: { over?: number; asked?: string } = {},
): MountedExplainerPage {
  unmountExplainerPage()
  const page = readText(EXPLAINER_PAGE)
  document.body.innerHTML = bodyWithoutScripts(page)
  // The data element, as dw writes it: JSON with "<" escaped so no text can end the element
  const holder = document.createElement('script')
  holder.id = 'dw-data'
  holder.type = 'application/json'
  holder.textContent = JSON.stringify({ n: 1, title: 'x', step: '', markdown: 'x', buildId: 'b', ...data })
  document.body.append(holder)

  const posted: unknown[] = []
  vi.stubGlobal('webkit', {
    messageHandlers: { dw: { postMessage: (message: unknown) => posted.push(message) } },
  })
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe(): void {}
      disconnect(): void {}
    },
  )
  vi.stubGlobal('marked', { parse: () => html })
  let draw: ((result: { svg: string }) => void) | undefined
  const drawn = new Promise<{ svg: string }>((resolve) => {
    draw = resolve
  })
  vi.stubGlobal('mermaid', { initialize: () => {}, render: () => drawn })
  // One function for all of them: the page's scripts call each other's functions by name
  new Function(inlineScripts(page).join('\n'))()
  return {
    posted,
    async finishDiagrams() {
      draw?.({ svg: '<svg></svg>' })
      await vi.waitFor(() => {
        if (typeof Reflect.get(globalThis, 'dwPointer') !== 'function')
          throw new Error('the page takes no pointer yet')
      })
    },
  }
}

/** Take the page, its globals and the stand-ins away again. */
export function unmountExplainerPage(): void {
  vi.unstubAllGlobals()
  for (const name of ['dwPointer', 'dwRecheckCodeLink', 'dwReading']) Reflect.deleteProperty(globalThis, name)
  document.body.innerHTML = ''
}
