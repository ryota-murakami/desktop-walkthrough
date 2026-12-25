import { execFileSync } from 'node:child_process'
import { existsSync, truncateSync } from 'node:fs'
import path from 'node:path'

import { describe, expect, test } from 'vitest'

import { addToPage, exportRecord, goldenRecord, makeRendererScratch } from './testing.ts'

describe('exports: pictures that cannot be read', () => {
  // Value: protects=an answer of a server that was saved as a picture never goes to a colleague
  //   fails_when=the name alone makes a file a picture
  test('a file named like an image whose bytes are not one stops with HANDOUT_IMAGE (its contents never ship)', async () => {
    // Arrange
    const scratch = makeRendererScratch()
    const record = goldenRecord(scratch, 'fake-image')
    scratch.writeAt(path.join(record, 'pages/shot.png'), '{"error":"the link expired"}')
    addToPage(record, 1, '\n![画面](shot.png)\n')
    // Act
    const { status, stdout } = await exportRecord(scratch, 'fake-image')
    // Assert
    expect(status).toBe(1)
    expect(stdout).toContain('HANDOUT_IMAGE page 1:16: the image shot.png is not an image')
    expect(existsSync(path.join(record, 'handout.html'))).toBe(false)
  })

  // Value: protects=a picture as base64 fills the memory of the renderer and the mail of the colleague
  //   fails_when=the file is read before its size is looked at
  test('an image over 20 MB stops with HANDOUT_IMAGE before it is read', async () => {
    // Arrange
    const scratch = makeRendererScratch()
    const record = goldenRecord(scratch, 'big-image')
    truncateSync(scratch.writeAt(path.join(record, 'pages/big.png'), ''), 21 * 1024 * 1024)
    addToPage(record, 1, '\n![大きい画面](big.png)\n')
    // Act
    const { status, stdout } = await exportRecord(scratch, 'big-image')
    // Assert
    expect(status).toBe(1)
    expect(stdout).toContain(
      'HANDOUT_IMAGE page 1:16: the image big.png could not be read: larger than 20 MB',
    )
  })

  // Value: protects=the renderer's time limits run where it reads: a read that waits would hold them too
  //   fails_when=the renderer opens the pipe and waits for a writer for good
  test('an image path naming a pipe stops with HANDOUT_IMAGE at once, never read', async () => {
    // Arrange
    const scratch = makeRendererScratch()
    const record = goldenRecord(scratch, 'piped-image')
    execFileSync('/usr/bin/mkfifo', [path.join(record, 'pages/piped.png')])
    addToPage(record, 1, '\n![画面](piped.png)\n')
    // Act
    const { status, stdout } = await exportRecord(scratch, 'piped-image')
    // Assert
    expect(status).toBe(1)
    expect(stdout).toContain(
      'HANDOUT_IMAGE page 1:16: the image piped.png could not be read: not a regular file',
    )
  })
})
