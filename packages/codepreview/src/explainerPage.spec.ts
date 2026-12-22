// The order in which explainer/page.html starts its scripts: the page's own main script, run in jsdom
// @vitest-environment jsdom
import { afterEach, expect, test } from 'vitest'

import { mountExplainerPage, unmountExplainerPage } from './explainerPage'

afterEach(() => {
  unmountExplainerPage()
})

/** A page with a code link above a diagram. */
const LINK_ABOVE_A_DIAGRAM = `
  <p><a href="https://github.com/acme/shop/blob/main/src/a.ts#L1">a.ts</a></p>
  <pre><code class="language-mermaid">flowchart LR; A --> B</code></pre>`

/** The code link messages among everything the page posted. */
const codeLinksIn = (posted: unknown[]) =>
  posted.filter((message) => JSON.stringify(message).includes('"type":"codeLink"'))

// Value: protects=issue 218: a press on a code link counts as soon as the page's text is on screen, also while
// its diagrams are still being drawn (the click then opens the editor and not GitHub), and the page takes the
// pointer only once they are drawn, because each one that appears moves the links under a pointer at rest;
// fails_when=the page starts its link script after its diagrams, so that a press meanwhile is heard by nobody,
// or takes the pointer before them; why_new=codeLinks.spec.ts starts the link script itself, so no spec saw
// when the page does; no_claim=how long real diagrams take, and what the HUD does with the press (mermaid,
// marked and the HUD's channel are stand-ins)
test('a press on a code link is reported while the diagrams of the page are still being drawn', async () => {
  // Arrange
  const page = mountExplainerPage(LINK_ABOVE_A_DIAGRAM)
  const link = document.querySelector('#content a')
  const takesThePointerBefore = typeof Reflect.get(globalThis, 'dwPointer')

  // Act
  link?.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, clientX: 10, clientY: 10 }))
  const reported = codeLinksIn(page.posted)
  await page.finishDiagrams()

  // Assert
  expect(reported).toEqual([
    {
      type: 'codeLink',
      href: 'https://github.com/acme/shop/blob/main/src/a.ts#L1',
      rect: [0, 0, 0, 0],
      pressed: true,
    },
  ])
  expect([takesThePointerBefore, typeof Reflect.get(globalThis, 'dwPointer')]).toEqual([
    'undefined',
    'function',
  ])
})
