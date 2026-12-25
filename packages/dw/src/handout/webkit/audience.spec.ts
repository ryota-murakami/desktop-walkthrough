import { mkdirSync, writeFileSync } from 'node:fs'
import path from 'node:path'

import { describe, expect, test } from 'vitest'

import { buildPage } from '../../explain/page.ts'
import { EMPTY_INDEX } from '../../explain/panel.ts'
import {
  addToPage,
  copyLibraries,
  exportRecord,
  GOLDEN_PAGES,
  goldenRecord,
  htmlOf,
  makeRendererScratch,
  renderForHud,
} from './testing.ts'

describe('audience markers', () => {
  // Value: protects=one source for two readers: the user at the HUD and a colleague with the file
  //   fails_when=a block reaches the other reader, or its own reader misses it
  test('the HUD shows hud-only and leaves out handout-only; the Handout does the opposite', async () => {
    // Arrange
    const scratch = makeRendererScratch()
    const record = goldenRecord(scratch, 'markers')
    addToPage(
      record,
      1,
      '\n<!-- hud-only -->\nHUD だけの段落\n<!-- /hud-only -->\n<!-- handout-only -->\n配布物だけの段落\n<!-- /handout-only -->\n',
    )
    const explain = path.join(scratch.folder, 'markers-hud')
    mkdirSync(explain)
    writeFileSync(path.join(explain, 'index.json'), EMPTY_INDEX)
    copyLibraries(scratch, explain)
    const { dw } = scratch.call()
    const source = path.join(record, GOLDEN_PAGES[1])
    buildPage(
      { ...dw, paths: { ...dw.paths, explain } },
      { number: 1, title: '書き出しの流れ', section: '準備', source, current: 1 },
    )
    // Act
    const [inHud] = await renderForHud(scratch, explain, ['pages/001.html'])
    const { status } = await exportRecord(scratch, 'markers')
    const inHandout = htmlOf(path.join(record, 'handout.html'))
    // Assert
    expect(status).toBe(0)
    expect(inHud!.content).toContain('HUD だけの段落')
    expect(inHud!.content).not.toContain('配布物だけの段落')
    expect(inHandout).toContain('配布物だけの段落')
    expect(inHandout).not.toContain('HUD だけの段落')
  })
})
