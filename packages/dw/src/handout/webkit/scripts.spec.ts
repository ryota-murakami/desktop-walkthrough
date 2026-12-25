import path from 'node:path'

import { describe, expect, test } from 'vitest'

import { addToPage, exportRecord, goldenRecord, htmlOf, makeRendererScratch, PNG } from './testing.ts'

describe('exports: srcset and scripts', () => {
  // Value: protects=a picture for sharp screens
  //   fails_when=the export looks for the first candidate, which is not there; seam=only the 2x picture exists
  test('an image written with srcset alone exports its largest candidate, embedded and checked', async () => {
    // Arrange
    const scratch = makeRendererScratch()
    const record = goldenRecord(scratch, 'srcset')
    scratch.writeAt(path.join(record, 'pages/shot@2x.png'), PNG)
    addToPage(record, 1, '\n<img srcset="shot.png 1x, shot@2x.png 2x" alt="画面">\n')
    // Act
    const { status, stdout } = await exportRecord(scratch, 'srcset')
    // Assert
    expect(status).toBe(0)
    expect(stdout).toContain('1 picture(s) embedded')
    expect(htmlOf(path.join(record, 'handout.html'))).not.toContain('srcset')
  })

  // Value: protects=a page's own script changes neither the export nor what the colleague opens
  //   fails_when=the page is rendered without DOMPurify: its picture is not beside it there, and onerror runs
  test('a page script runs neither during the export nor in the Handout (eng D6, DX D14)', async () => {
    // Arrange
    const scratch = makeRendererScratch()
    const record = goldenRecord(scratch, 'script')
    scratch.writeAt(path.join(record, 'pages/shot.png'), PNG)
    addToPage(
      record,
      1,
      `\n<img src="shot.png" onerror="this.insertAdjacentHTML('afterend', '<b>forged</b>')">\n<a href="javascript:alert(1)">押す</a>\n`,
    )
    // Act
    const { status } = await exportRecord(scratch, 'script')
    // Assert
    const html = htmlOf(path.join(record, 'handout.html'))
    expect(status).toBe(0)
    expect(html).toContain('押す')
    expect(html).not.toMatch(/forged|onerror|javascript:/)
  })
})
