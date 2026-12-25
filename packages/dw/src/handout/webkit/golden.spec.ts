import { cpSync, mkdirSync, readdirSync, writeFileSync } from 'node:fs'
import path from 'node:path'

import { describe, expect, test } from 'vitest'

import { buildPage } from '../../explain/page.ts'
import { EMPTY_INDEX } from '../../explain/panel.ts'
import { readSections, recordedTitle } from '../../record/sections.ts'
import { recordPages } from '../../record/store.ts'
import { readText } from '../../os/files.ts'
import { copyLibraries, makeRendererScratch, renderForHud } from './testing.ts'

const GOLDEN = path.resolve(import.meta.dirname, '../../../../../fixtures/hud-golden')

describe('HUD golden: marker-free pages render as they did before the Handout work (eng D5)', () => {
  // Value: protects=the HUD shows a page as before when explainer/page.html or buildPage changes for a Handout
  //   fails_when=the content, the blocks of the reading marks or the page's own report differ from the committed baseline
  //   no_claim=how the panel around the page looks
  test('3 pages: the same #content, reading blocks and render report', async () => {
    // Arrange: the committed pages, and the same Record built now
    const scratch = makeRendererScratch()
    const [baseline, fresh] = [path.join(scratch.folder, 'baseline'), path.join(scratch.folder, 'fresh')]
    cpSync(path.join(GOLDEN, 'baseline'), baseline, { recursive: true })
    mkdirSync(fresh)
    writeFileSync(path.join(fresh, 'index.json'), EMPTY_INDEX)
    for (const folder of [baseline, fresh]) copyLibraries(scratch, folder)
    const { dw } = scratch.call()
    const record = path.join(GOLDEN, 'record')
    const sections = readSections(record)
    for (const { number, file } of recordPages(dw, record)) {
      const title = recordedTitle({ number, file, text: readText(file) ?? '' }, sections, 'hud')
      const section = sections.get(number)?.section ?? ''
      buildPage(
        { ...dw, paths: { ...dw.paths, explain: fresh } },
        { number, title, section, source: file, current: number },
      )
    }
    const pages = readdirSync(path.join(baseline, 'pages'))
      .toSorted()
      .map((name) => `pages/${name}`)
    // Act
    const before = await renderForHud(scratch, baseline, pages)
    const now = await renderForHud(scratch, fresh, pages)
    // Assert: and none fell back to plain Markdown for a library that did not load
    expect(pages).toEqual(['pages/001.html', 'pages/002.html', 'pages/003.html'])
    expect(now).toEqual(before)
    expect(now.flatMap(({ report }) => report.errors)).toEqual([])
    expect(now.map(({ report }) => report.diagrams)).toEqual([0, 2, 0])
  })
})
