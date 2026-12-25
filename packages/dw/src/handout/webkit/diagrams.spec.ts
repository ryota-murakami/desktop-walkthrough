import path from 'node:path'

import { describe, expect, test } from 'vitest'

import {
  addToPage,
  exportRecord,
  goldenRecord,
  htmlOf,
  makeRendererScratch,
  PNG,
  PNG_BASE64,
} from './testing.ts'

describe('exports: diagrams and pictures', () => {
  // Value: protects=no colleague gets the source of a diagram where a diagram should be
  //   fails_when=the export goes on, or the line does not lead to the diagram
  test('a broken diagram stops with HANDOUT_DIAGRAM (page, diagram, line)', async () => {
    // Arrange
    const scratch = makeRendererScratch()
    addToPage(goldenRecord(scratch, 'bad-diagram'), 2, '\n```mermaid\nflowchart LR\n  A --> \n```\n')
    // Act
    const { status, stdout } = await exportRecord(scratch, 'bad-diagram')
    // Assert
    expect(status).toBe(1)
    expect(stdout).toContain('HANDOUT_DIAGRAM page 2:23: diagram 3 did not render')
  })

  // Value: protects=a label that is cut off at its box; and that the window nobody sees lays pages out at all
  //   fails_when=the labels are not measured, or have no size there
  //   seam=an inline style around the diagram, which the sanitizer keeps: Mermaid measures a label outside the page's
  //   diagrams, so a style that widens text inside them alone makes its labels wider than the boxes they were given
  test('a label laid out larger than its node stops with HANDOUT_OVERFLOW (so the concealed window lays out)', async () => {
    // Arrange
    const scratch = makeRendererScratch()
    addToPage(
      goldenRecord(scratch, 'overflow'),
      2,
      '\n<div style="letter-spacing: 0.6em">\n\n```mermaid\nflowchart LR\n  A[書き出しを始める] --> B[権限を確かめる]\n```\n\n</div>\n',
    )
    // Act
    const { status, stdout } = await exportRecord(scratch, 'overflow')
    // Assert
    expect(status).toBe(1)
    expect(stdout).toContain('HANDOUT_OVERFLOW page 2:25: diagram 3: the label')
  })

  // Value: protects=a Handout is one file: its pictures go with it
  //   fails_when=the picture stays a path, which leads nowhere on the colleague's computer
  test('a local image is embedded as a data: URI', async () => {
    // Arrange
    const scratch = makeRendererScratch()
    const record = goldenRecord(scratch, 'images')
    scratch.writeAt(path.join(record, 'pages/shot.png'), PNG)
    addToPage(record, 1, '\n![画面](shot.png)\n')
    // Act
    const { status } = await exportRecord(scratch, 'images')
    // Assert
    expect(status).toBe(0)
    expect(htmlOf(path.join(record, 'handout.html'))).toContain(`src="data:image/png;base64,${PNG_BASE64}"`)
  })
  // Value: protects=a picture that is gone is said, with its place in the page
  //   fails_when=the Handout shows a hole where a picture was
  test('a missing image stops with HANDOUT_IMAGE and its line', async () => {
    // Arrange
    const scratch = makeRendererScratch()
    const missing = '/no-such-folder/missing.png'
    addToPage(goldenRecord(scratch, 'missing-image'), 3, `\n![消えた画面](${missing})\n`)
    // Act
    const { status, stdout } = await exportRecord(scratch, 'missing-image')
    // Assert
    expect(status).toBe(1)
    expect(stdout).toContain(`HANDOUT_IMAGE page 3:28: the image ${missing} could not be read`)
  })

  // Value: protects=a picture that a page names by a file: address
  //   fails_when=the page's sanitizer drops the address, and the picture with it
  test("a file: image keeps its path through the page's sanitizer and is embedded", async () => {
    // Arrange
    const scratch = makeRendererScratch()
    const picture = scratch.writeAt(path.join(scratch.folder, 'file-image.png'), PNG)
    const record = goldenRecord(scratch, 'file-image')
    addToPage(record, 1, `\n![画面](file://${picture})\n`)
    // Act
    const { status } = await exportRecord(scratch, 'file-image')
    // Assert
    expect(status).toBe(0)
    expect(htmlOf(path.join(record, 'handout.html'))).toContain(`src="data:image/png;base64,${PNG_BASE64}"`)
  })
})
