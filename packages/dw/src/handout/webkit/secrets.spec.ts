import { existsSync } from 'node:fs'
import path from 'node:path'

import { describe, expect, test } from 'vitest'

import { addToPage, exportRecord, goldenRecord, htmlOf, makeRendererScratch, SIGNATURE } from './testing.ts'

const signedLink = `[設定](https://docs.test/a?signature=${SIGNATURE})`

describe('exports: secrets', () => {
  // Value: protects=a value that opens something never leaves this Mac in a Handout, nor in what dw says
  //   fails_when=the export goes on, or its line quotes the value; no_claim=which shapes count (hooks/secrets.ts)
  test('a signed link stops with HANDOUT_SECRET (page, line, shape) and the value is never printed', async () => {
    // Arrange
    const scratch = makeRendererScratch()
    const record = goldenRecord(scratch, 'secret')
    addToPage(record, 1, `\n${signedLink}\n`)
    // Act
    const { status, stdout, output } = await exportRecord(scratch, 'secret')
    // Assert
    expect(status).toBe(1)
    expect(stdout).toContain('HANDOUT_SECRET page 1:16: a secret shape (signed-url-parameter)')
    expect(output).not.toContain(SIGNATURE)
    expect(existsSync(path.join(record, 'handout.html'))).toBe(false)
  })

  // Value: protects=issue 113: the scan reads what the Handout carries. A value in a hud-only block, which the user sees at
  //   the HUD, does not stop the export and is not in the file; in text the Handout shows it still does, named by the line
  //   of the Record's file, also below such a block
  //   fails_when=the scan reads both audiences again (a Pause's page would stop every export), the block's text is in the
  //   file, or the lines are counted as the Handout has them (17 for the link below)
  //   why_new=the test above has the value in text that both read, with no block before it
  test("a signed link in a hud-only block is left out of the Handout without stopping it, and one below such a block stops it at the record's line", async () => {
    // Arrange
    const scratch = makeRendererScratch()
    const inBlock = goldenRecord(scratch, 'secret-for-hud')
    addToPage(inBlock, 1, `\n<!-- hud-only -->\n\n${signedLink}\n\n<!-- /hud-only -->\n`)
    const belowBlock = goldenRecord(scratch, 'secret-below-block')
    addToPage(belowBlock, 1, `\n<!-- hud-only -->\n\nHUD だけの行\n\n<!-- /hud-only -->\n\n${signedLink}\n`)
    // Act
    const leftOut = await exportRecord(scratch, 'secret-for-hud')
    const stopped = await exportRecord(scratch, 'secret-below-block')
    // Assert
    expect(leftOut.status).toBe(0)
    expect(htmlOf(path.join(inBlock, 'handout.html'))).not.toContain(SIGNATURE)
    expect(stopped.status).toBe(1)
    expect(stopped.stdout).toContain('HANDOUT_SECRET page 1:22: a secret shape (signed-url-parameter)')
    expect(stopped.output).not.toContain(SIGNATURE)
    expect(existsSync(path.join(belowBlock, 'handout.html'))).toBe(false)
  })
})
