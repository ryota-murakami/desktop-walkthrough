import { existsSync } from 'node:fs'
import path from 'node:path'
import { crc32 } from 'node:zlib'

import { describe, expect, test } from 'vitest'

import {
  addToPage,
  CLOUD_KEY,
  exportRecord,
  goldenRecord,
  htmlOf,
  makeRendererScratch,
  PNG,
} from './testing.ts'

/** A PNG with a text beside its picture: a tEXt chunk, before the last one. */
function pngWithText(text: string): Buffer {
  const data = Buffer.from(`Comment\0${text}`, 'latin1')
  const [length, sum] = [Buffer.alloc(4), Buffer.alloc(4)]
  length.writeUInt32BE(data.length)
  sum.writeUInt32BE(crc32(Buffer.concat([Buffer.from('tEXt'), data])))
  return Buffer.concat([PNG.subarray(0, -12), length, Buffer.from('tEXt'), data, sum, PNG.subarray(-12)])
}

describe('exports: drawings that share an id, a view, metadata, a video and links to this Mac', () => {
  // Value: protects=a Handout is one document, and an id names a part of all of it: two pages whose drawings call their
  //   gradient paint0 each keep their own, and a second drawing of a page still finds the first one's
  //   fails_when=page 2 is painted with the gradient of page 1, or the circle with none
  test('drawings on two pages that share an id each keep their own gradient in the Handout, and a drawing that borrows one still finds it', async () => {
    // Arrange
    const scratch = makeRendererScratch()
    const record = goldenRecord(scratch, 'same-ids')
    const painted =
      '\n<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 20 10" width="200"><defs><linearGradient id="paint0"><stop offset="0" stop-color="#5ccc9e"/><stop offset="1" stop-color="#2f6f57"/></linearGradient></defs><rect width="20" height="10" fill="url(#paint0)"/></svg>\n'
    addToPage(record, 1, painted)
    addToPage(record, 2, painted)
    addToPage(
      record,
      1,
      '\n<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 20 10" width="200"><circle cx="10" cy="5" r="4" fill="url(#paint0)"/></svg>\n',
    )
    // Act
    const { status } = await exportRecord(scratch, 'same-ids')
    // Assert
    const html = htmlOf(path.join(record, 'handout.html'))
    const count = (text: string): number => html.split(text).length - 1
    expect(status).toBe(0)
    expect(count('<linearGradient id="p1-s1-paint0">')).toBe(1)
    expect(count('fill="url(#p1-s1-paint0)"')).toBe(2)
    expect(count('<linearGradient id="p2-s1-paint0">')).toBe(1)
    expect(count('fill="url(#p2-s1-paint0)"')).toBe(1)
    expect(count('id="paint0"')).toBe(0)
  })

  // Value: protects=a drawing shown through one of its views (figure.svg#detail) shows that view in the Handout too
  //   fails_when=the name of the view is lost, or stands where the browser reads it as data
  test('a drawing shown through one of its views is embedded with that view', async () => {
    // Arrange
    const scratch = makeRendererScratch()
    const record = goldenRecord(scratch, 'svg-view')
    scratch.writeAt(
      path.join(record, 'pages/figure.svg'),
      '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 20 10"><view id="detail" viewBox="10 0 10 10"/><rect width="10" height="10" fill="#c0392b"/><rect x="10" width="10" height="10" fill="#2f6f57"/></svg>\n',
    )
    addToPage(record, 1, '\n![図の右半分](figure.svg#detail)\n')
    // Act
    const { status } = await exportRecord(scratch, 'svg-view')
    // Assert
    expect(status).toBe(0)
    expect(htmlOf(path.join(record, 'handout.html'))).toMatch(
      /src="data:image\/svg\+xml;base64,[A-Za-z0-9+/=]*#detail"/,
    )
  })

  // Value: protects=what a camera or an editor wrote into a picture goes with the picture
  //   fails_when=the bytes behind the picture are not looked at, or the line quotes the key
  test("a key in a picture's metadata stops with HANDOUT_SECRET, never printed", async () => {
    // Arrange
    const scratch = makeRendererScratch()
    const record = goldenRecord(scratch, 'metadata-key')
    scratch.writeAt(path.join(record, 'pages/shot.png'), pngWithText(CLOUD_KEY))
    addToPage(record, 1, '\n![画面](shot.png)\n')
    // Act
    const { status, stdout, output } = await exportRecord(scratch, 'metadata-key')
    // Assert
    expect(status).toBe(1)
    expect(stdout).toContain(
      'HANDOUT_SECRET page 1:16: the image shot.png carries a secret shape (aws-access-key-id) in its metadata',
    )
    expect(output).not.toContain('IOSFODNN7EXAMPLE')
    expect(existsSync(path.join(record, 'handout.html'))).toBe(false)
  })

  // Value: protects=a video stays on this Mac
  //   fails_when=the colleague gets a player that plays nothing
  test("a video stops with HANDOUT_IMAGE: the colleague's copy would hold a dead player", async () => {
    // Arrange
    const scratch = makeRendererScratch()
    const record = goldenRecord(scratch, 'video')
    addToPage(record, 1, '\n<video src="demo.mov" controls></video>\n')
    // Act
    const { status, stdout } = await exportRecord(scratch, 'video')
    // Assert
    expect(status).toBe(1)
    expect(stdout).toContain('HANDOUT_IMAGE page 1: a video cannot go into a Handout')
    expect(existsSync(path.join(record, 'handout.html'))).toBe(false)
  })

  // Value: protects=the agent hears of a link that the colleague cannot open, and decides
  //   fails_when=nothing is said, or the export stops for it
  test('a link to a file on this Mac is a warning: the Handout is still written', async () => {
    // Arrange
    const scratch = makeRendererScratch()
    const record = goldenRecord(scratch, 'local-link')
    addToPage(record, 1, '\n[手元のメモ](/Users/dw-check/notes.md)\n')
    // Act
    const { status, stdout } = await exportRecord(scratch, 'local-link')
    // Assert
    expect(status).toBe(0)
    expect(stdout).toContain('warning: page 1: links to /Users/dw-check/notes.md, a file on this Mac')
    expect(existsSync(path.join(record, 'handout.html'))).toBe(true)
  })

  // Value: protects=the same for a file: address
  //   fails_when=the sanitizer drops the address before anybody looks at it
  test('a file: link, whose address the sanitizer drops, still reaches the agent as a warning', async () => {
    // Arrange
    const scratch = makeRendererScratch()
    const record = goldenRecord(scratch, 'file-link')
    addToPage(record, 1, '\n[手元のメモ](file:///Users/dw-check/notes.md)\n')
    // Act
    const { status, stdout } = await exportRecord(scratch, 'file-link')
    // Assert
    expect(status).toBe(0)
    expect(stdout).toContain('warning: page 1: links to file:///Users/dw-check/notes.md, a file on this Mac')
    expect(existsSync(path.join(record, 'handout.html'))).toBe(true)
  })
})
