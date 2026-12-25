import { existsSync } from 'node:fs'
import path from 'node:path'

import { describe, expect, test } from 'vitest'

import {
  addToPage,
  CLOUD_KEY,
  exportRecord,
  goldenRecord,
  htmlOf,
  makeRendererScratch,
  PNG,
  PNG_BASE64,
} from './testing.ts'

/** An export of a golden Record whose first page shows a picture beside it. */
async function exportWithPicture(name: string, picture: string | Uint8Array) {
  const scratch = makeRendererScratch()
  const record = goldenRecord(scratch, 'pictures')
  scratch.writeAt(path.join(record, 'pages', name), picture)
  addToPage(record, 1, `\n![図](${name})\n`)
  const outcome = await exportRecord(scratch, 'pictures')
  const file = path.join(record, 'handout.html')
  return { ...outcome, isWritten: existsSync(file), html: htmlOf(file) }
}

/** A drawing that shows a picture of PNG bytes. */
const drawingOf = (png: Uint8Array): string =>
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 20 10"><image href="data:image/png;base64,${Buffer.from(png).toString('base64')}" width="20" height="10"/></svg>\n`

/**
 * A WOFF2 font with TEXT in its one table. The tables of such a font are one Brotli stream; this one holds its bytes as they
 * are, in a Brotli block of that kind.
 */
function fontWith(text: string): Buffer {
  const block = ((text.length - 1) << 4) | (1 << 20)
  const stream = Buffer.concat([
    Buffer.from([block & 255, (block >> 8) & 255, (block >> 16) & 255]),
    Buffer.from(`${text}\u0003`, 'latin1'),
  ])
  const directory = Buffer.from([5, 0x20])
  const head = Buffer.alloc(48)
  head.write('wOF2', 0, 'latin1')
  head.writeUInt32BE(0x00010000, 4)
  head.writeUInt32BE(48 + directory.length + stream.length, 8)
  head.writeUInt16BE(1, 12)
  head.writeUInt32BE(stream.length, 20)
  head.writeUInt16BE(1, 24)
  return Buffer.concat([head, directory, stream])
}

describe('exports: an SVG picture and what it carries', () => {
  // Value: protects=a drawing in a file of its own
  //   fails_when=the finished file has it in a form that the browser cannot decode
  test('an SVG picture is embedded and decodes in the finished file', async () => {
    // Arrange
    const figure =
      '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 20 10"><rect width="20" height="10" fill="#5ccc9e"/><text x="2" y="8">図</text></svg>\n'
    // Act
    const { status, html } = await exportWithPicture('figure.svg', figure)
    // Assert
    expect(status).toBe(0)
    expect(html).toContain('src="data:image/svg+xml;base64,')
  })

  // Value: protects=a picture that was cut off while it was saved is said
  //   fails_when=the first bytes alone are looked at
  test('a cut-off picture whose first bytes look right stops with HANDOUT_IMAGE: the finished file is decoded', async () => {
    // Arrange
    const cut = PNG.subarray(0, 40)
    // Act
    const { status, stdout, isWritten } = await exportWithPicture('shot.png', cut)
    // Assert
    expect(status).toBe(1)
    expect(stdout).toContain('HANDOUT_IMAGE page 1: picture 1 does not show in the finished Handout')
    expect(isWritten).toBe(false)
  })

  // Value: protects=a drawing that shows a picture
  //   fails_when=the picture inside it stops the export though it is whole
  test('an SVG that carries a whole picture is embedded: the picture inside it decodes', async () => {
    // Arrange
    const wrapped = drawingOf(PNG)
    // Act
    const { status, html } = await exportWithPicture('wrapped.svg', wrapped)
    // Assert
    expect(wrapped).toContain(PNG_BASE64)
    expect(status).toBe(0)
    expect(html).toContain('src="data:image/svg+xml;base64,')
  })

  // Value: protects=a drawing decodes whether or not the picture inside it does: that one is decoded on its own
  //   fails_when=the Handout shows a hole in the drawing
  test('a cut-off picture inside an SVG stops with HANDOUT_IMAGE: the drawing would have shown with a hole', async () => {
    // Arrange
    const wrapped = drawingOf(PNG.subarray(0, 40))
    // Act
    const { status, stdout, isWritten } = await exportWithPicture('wrapped.svg', wrapped)
    // Assert
    expect(status).toBe(1)
    expect(stdout).toContain(
      'HANDOUT_IMAGE page 1:16: the image wrapped.svg carries a picture that the browser cannot decode',
    )
    expect(isWritten).toBe(false)
  })

  // Value: protects=a font that a drawing carries keeps names, and those can be compressed
  //   fails_when=the tables are looked at as they are stored, or the line quotes the key
  test('a key in the tables a WOFF2 font compresses stops with HANDOUT_SECRET, never printed: the stream is inflated and read', async () => {
    // Arrange
    const font = fontWith(`Copyright ${CLOUD_KEY} font`).toString('base64')
    const lettered = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 20 10"><style>@font-face { font-family: Hand; src: url(data:font/woff2;base64,${font}) }</style><text x="2" y="8" font-family="Hand">図</text></svg>\n`
    // Act
    const { status, stdout, output, isWritten } = await exportWithPicture('lettered.svg', lettered)
    // Assert
    expect(status).toBe(1)
    expect(stdout).toContain(
      'HANDOUT_SECRET page 1:16: the image lettered.svg carries a secret shape (aws-access-key-id) in a font it carries',
    )
    expect(output).not.toContain(CLOUD_KEY)
    expect(isWritten).toBe(false)
  })
})
