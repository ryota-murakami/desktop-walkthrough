import { createHash } from 'node:crypto'
import { existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import path from 'node:path'

import { describe, expect, test } from 'vitest'

import type { Scratch } from '../../testing/scratch.ts'
import {
  BUILDER,
  builderCopy,
  copyLibraries,
  goldenRecord,
  makeRendererScratch,
  render,
  type RendererInput,
  rendererInput,
  startRenderer,
} from './testing.ts'

const LOAD_AVERAGE = /load average (?:\d+\.\d{2} \d+\.\d{2} \d+\.\d{2}|unavailable)/

/**
 * An input of pages that draw nothing and report after DELAYS milliseconds each; undefined never reports.
 */
function pagesThatReport(
  scratch: Scratch,
  delays: readonly (number | undefined)[],
  limits: { pageMs: number; runMs: number },
): RendererInput {
  const explain = path.join(scratch.folder, 'limits')
  delays.forEach((delay, at) => {
    const libs = JSON.stringify(['marked', 'highlight', 'highlight-http', 'mermaid', 'purify'])
    const report = `<script>setTimeout(() => window.webkit.messageHandlers.dw.postMessage({type: "rendered", page: ${at + 1}, diagrams: 0, errors: [], libs: ${libs}}), ${delay})</script>\n`
    scratch.writeAt(
      path.join(explain, `pages/00${at + 1}.html`),
      `<!doctype html><meta charset="utf-8"><body><main id="content"><p>${at + 1}</p></main>\n${delay === undefined ? '' : report}`,
    )
  })
  copyLibraries(scratch, explain)
  return {
    v: 1,
    record: { name: 'limits', dir: explain },
    explainDir: explain,
    template: path.join(scratch.plugin, 'explainer/page.html'),
    out: path.join(scratch.folder, 'limits.html'),
    log: path.join(explain, 'host.log'),
    limits,
    pages: delays.map((_delay, at) => ({
      n: at + 1,
      title: 'p',
      section: '',
      markdown: 'p',
      built: `pages/00${at + 1}.html`,
    })),
  }
}

/** A builder whose policy names another digest for the controller of the Handout: the browser then does not run it. */
function builderThatBlocksTheController(scratch: Scratch): string {
  const folder = builderCopy(scratch)
  const digest = createHash('sha256')
    .update(readFileSync(path.join(BUILDER, 'controller.js')))
    .digest('base64')
  const html = readFileSync(path.join(folder, 'builder.html'), 'utf8')
  if (!html.includes(digest)) throw new Error('the builder does not name the digest of its controller')
  writeFileSync(path.join(folder, 'builder.html'), html.replaceAll(digest, `AAAA${digest}`))
  return folder
}

describe('the renderer: its limits and broken builds of the builder', () => {
  // Value: protects=an export ends when a page never comes to its end, and says how busy the Mac was
  //   fails_when=the page's timer does not run while the page loads, or the message does not lead to the page
  test('a page that never reports stops with HANDOUT_RENDERER, its number, the limit hit, the load average and the log', async () => {
    // Arrange
    const scratch = makeRendererScratch()
    const input = pagesThatReport(scratch, [undefined], { pageMs: 1500, runMs: 60_000 })
    // Act
    const { diagnostics, log } = await startRenderer(scratch, input, { deadlineMs: 60_000 }).result
    // Assert
    const [stopped] = diagnostics
    expect(stopped).toMatchObject({ code: 'HANDOUT_RENDERER', page: 1 })
    expect(stopped?.message).toContain('within 1 s')
    expect(stopped?.message).toContain('page render limit hit')
    expect(stopped?.message).toMatch(LOAD_AVERAGE)
    expect(log).toBe(input.log)
  })

  // Value: protects=an export of many slow pages ends too
  //   fails_when=each page keeps to its limit and nobody counts them together
  test('a whole export past its limit stops with HANDOUT_RENDERER, the limit hit and the load average', async () => {
    // Arrange
    const scratch = makeRendererScratch()
    const input = pagesThatReport(scratch, [900, 900], { pageMs: 5000, runMs: 1500 })
    // Act
    const { diagnostics } = await startRenderer(scratch, input, { deadlineMs: 60_000 }).result
    // Assert
    const [stopped] = diagnostics
    expect(stopped?.code).toBe('HANDOUT_RENDERER')
    expect(stopped?.message).toContain('took longer than 1 s')
    expect(stopped?.message).toContain('run limit hit')
    expect(stopped?.message).toMatch(LOAD_AVERAGE)
  })

  // Value: protects=eng D10: the finished file is opened as the colleague opens it, under its own policy
  //   fails_when=a build whose policy blocks the controller is published
  test('a CSP that blocks the controller fails HANDOUT_VERIFY and nothing is published', async () => {
    // Arrange
    const scratch = makeRendererScratch()
    const input = await rendererInput(scratch, goldenRecord(scratch, 'direct'), 'broken')
    const builder = builderThatBlocksTheController(scratch)
    // Act
    const { diagnostics } = await render(scratch, input, { builder })
    // Assert
    expect(diagnostics[0]?.code).toBe('HANDOUT_VERIFY')
    expect(diagnostics[0]?.message).toContain('controller did not run')
    expect(existsSync(input.out)).toBe(false)
  })

  // Value: protects=the check of the finished file has a limit too
  //   fails_when=the export waits for a file that answers nothing; seam=a page limit shorter than the wait for the controller
  test('a finished file that does not answer within the per-page limit stops with HANDOUT_RENDERER, the limit hit and the load average, nothing published', async () => {
    // Arrange
    const scratch = makeRendererScratch()
    const input = pagesThatReport(scratch, [0], { pageMs: 1500, runMs: 60_000 })
    const builder = builderThatBlocksTheController(scratch)
    // Act
    const { diagnostics } = await startRenderer(scratch, input, { builder, deadlineMs: 60_000 }).result
    // Assert
    const [stopped] = diagnostics
    expect(stopped?.code).toBe('HANDOUT_RENDERER')
    expect(stopped?.message).toContain('did not open within 1 s')
    expect(stopped?.message).toContain('page render limit hit')
    expect(stopped?.message).toMatch(LOAD_AVERAGE)
    expect(existsSync(input.out)).toBe(false)
  })

  // Value: protects=eng D10: the words in the boxes of a diagram
  //   fails_when=a setting of the sanitizer drops them, and the Handout is published with empty boxes
  test('a sanitizer setting that drops diagram labels fails HANDOUT_VERIFY', async () => {
    // Arrange
    const scratch = makeRendererScratch()
    const input = await rendererInput(scratch, goldenRecord(scratch, 'direct'), 'broken')
    const builder = builderCopy(scratch)
    const html = readFileSync(path.join(builder, 'builder.html'), 'utf8')
    const setting = 'HTML_INTEGRATION_POINTS:{foreignobject:!0}'
    writeFileSync(path.join(builder, 'builder.html'), html.replaceAll(setting, 'HTML_INTEGRATION_POINTS:{}'))
    // Act
    const { diagnostics } = await render(scratch, input, { builder })
    // Assert
    expect(html).toContain(setting)
    expect(diagnostics[0]?.code).toBe('HANDOUT_VERIFY')
    expect(diagnostics[0]?.message).toContain('lost labels')
  })

  // Value: protects=eng C9: no page is rendered without the sanitizer
  //   fails_when=a build without its file publishes what the page's own HTML says
  test('pages rendered without DOMPurify stop with HANDOUT_VENDOR', async () => {
    // Arrange
    const scratch = makeRendererScratch()
    const input = await rendererInput(scratch, goldenRecord(scratch, 'direct'), 'broken')
    const builder = builderCopy(scratch)
    rmSync(path.join(builder, 'purify.js'))
    // Act
    const { diagnostics } = await render(scratch, input, { builder })
    // Assert
    expect(diagnostics[0]?.code).toBe('HANDOUT_VENDOR')
    expect(diagnostics[0]?.message).toContain('purify')
  })
})
