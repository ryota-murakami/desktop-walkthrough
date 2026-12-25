import { existsSync } from 'node:fs'
import path from 'node:path'

import { describe, expect, test } from 'vitest'

import {
  addToPage,
  exportRecord,
  goldenRecord,
  htmlOf,
  makeRendererScratch,
  PNG_BASE64,
  SIGNATURE,
} from './testing.ts'

/** An export of a golden Record with more Markdown on its first page. */
async function exportWith(markdown: string) {
  const scratch = makeRendererScratch()
  const record = goldenRecord(scratch, 'inline')
  addToPage(record, 1, `\n${markdown}\n`)
  const outcome = await exportRecord(scratch, 'inline')
  const file = path.join(record, 'handout.html')
  return { ...outcome, isWritten: existsSync(file), html: htmlOf(file) }
}

describe('exports: an inline SVG', () => {
  // Value: protects=a drawing never arrives with a part gone: the page's sanitizer removes <use>
  //   fails_when=the export goes on without a word
  test('an inline SVG that draws a part with <use> stops with HANDOUT_IMAGE instead of arriving blank', async () => {
    // Arrange
    const svg =
      '<svg viewBox="0 0 20 20" width="20" height="20"><defs><circle id="dot" cx="10" cy="10" r="5"/></defs><use href="#dot"/></svg>'
    // Act
    const { status, stdout } = await exportWith(svg)
    // Assert
    expect(status).toBe(1)
    expect(stdout).toContain(
      'HANDOUT_IMAGE page 1: an inline SVG draws a part with <use>, which a Handout does not carry',
    )
  })

  // Value: protects=an <feImage> of the drawing's own part stays after the sanitizer: it is carried, not refused
  //   fails_when=every <feImage> stops the export
  test('an inline SVG whose <feImage> draws a part of the same SVG is exported', async () => {
    // Arrange
    const svg =
      '<svg viewBox="0 0 20 20" width="20" height="20"><defs><circle id="dot" cx="10" cy="10" r="5"/><filter id="f"><feImage href="#dot"/></filter></defs><rect width="20" height="20" filter="url(#f)"/></svg>'
    // Act
    const { status, output } = await exportWith(svg)
    // Assert
    expect(status).toBe(0)
    expect(output).not.toContain('HANDOUT_IMAGE')
  })

  // Value: protects=an <feImage> of a data: picture loses its address to the sanitizer: it never arrives blank
  //   fails_when=the export goes on without a word
  test('an inline SVG whose <feImage> draws a data: picture stops with HANDOUT_IMAGE instead of arriving blank', async () => {
    // Arrange
    const svg = `<svg viewBox="0 0 20 20" width="20" height="20"><defs><filter id="f"><feImage href="data:image/png;base64,${PNG_BASE64}"/></filter></defs><rect width="20" height="20" filter="url(#f)"/></svg>`
    // Act
    const { status, stdout } = await exportWith(svg)
    // Assert
    expect(status).toBe(1)
    expect(stdout).toContain(
      'HANDOUT_IMAGE page 1: an inline SVG draws a part with <feImage>, which a Handout does not carry',
    )
  })

  // Value: protects=the words of a drawing: the page's sanitizer keeps an HTML label as the builder's does
  //   fails_when=the label is gone from the Handout
  test("an inline SVG's HTML label (foreignObject) is carried into the Handout", async () => {
    // Arrange
    const svg =
      '<svg viewBox="0 0 120 30" width="120" height="30"><foreignObject width="120" height="30"><div>インライン図のラベル</div></foreignObject></svg>'
    // Act
    const { status, html } = await exportWith(svg)
    // Assert
    expect(status).toBe(0)
    expect(html).toContain('インライン図のラベル')
  })

  // Value: protects=a value is found also where the source spells it another way than the page shows it
  //   fails_when=the source alone is looked at, or the line quotes the value
  test('a signed link the source spells with &amp; stops with HANDOUT_SECRET once rendered, and is never printed', async () => {
    // Arrange
    const link = `<a href="https://docs.test/a?expires=1&amp;signature=${SIGNATURE}">設計メモ</a>`
    // Act
    const { status, stdout, output, isWritten } = await exportWith(link)
    // Assert
    expect(status).toBe(1)
    expect(stdout).toContain(
      'HANDOUT_SECRET page 1: a secret shape (signed-url-parameter) in the page as rendered',
    )
    expect(output).not.toContain(SIGNATURE)
    expect(isWritten).toBe(false)
  })

  // Value: protects=a block for the user at the HUD never reaches a colleague, also where dw cannot see its marker
  //   fails_when=the page meets the marker as HTML and the export goes on
  test("a marker dw's filter cannot see (indented inside a list item) stops with HANDOUT_MARKER instead of showing its block", async () => {
    // Arrange
    const list = '- 手順\n    <!-- hud-only -->\n    HUD だけの手順\n    <!-- /hud-only -->'
    // Act
    const { status, stdout, isWritten } = await exportWith(list)
    // Assert
    expect(status).toBe(1)
    expect(stdout).toContain('HANDOUT_MARKER page 1: an audience marker reached the page as HTML')
    expect(isWritten).toBe(false)
  })
})
