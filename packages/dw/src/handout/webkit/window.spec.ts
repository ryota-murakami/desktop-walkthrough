import { readdirSync, statSync } from 'node:fs'
import path from 'node:path'

import { describe, expect, test } from 'vitest'

import {
  goldenRecord,
  htmlOf,
  makeRendererScratch,
  render,
  rendererInput,
  startRenderer,
  type RendererInput,
} from './testing.ts'

describe('the renderer: its window covered, and its storage', () => {
  // Value: protects=issue 240: an export ends while another app's window covers the renderer's, as happens when the user
  //   brings one to the front: the page with diagrams is measured and the Handout published
  //   fails_when=WebKit takes the covered page for hidden: it draws no frame, and the measurement waits for one until the
  //   page's time limit (four of eleven runs of scripts/check --strict waited 90 s so)
  //   why_new=no other test has the renderer's window out of sight
  //   seam=the renderer's window where no display is, which macOS reports as not visible like a covered one
  //   no_claim=a locked screen
  test("an export ends while another window covers the renderer's: its diagrams are measured and the Handout is published", async () => {
    // Arrange
    const scratch = makeRendererScratch()
    const input = await rendererInput(scratch, goldenRecord(scratch, 'direct'), 'unseen')
    const limits = { ...input.limits, pageMs: 20_000, windowOffScreen: true }
    // Act: once, as a page that waits is what this test is about
    const { ok, pages, diagrams } = await startRenderer(scratch, { ...input, limits }).result
    // Assert
    expect({ ok, pages, diagrams }).toEqual({ ok: true, pages: 3, diagrams: 2 })
    expect(htmlOf(input.out)).toContain('<meta name="dw-handout" content="1">')
  })

  // Value: protects=issue 240: an export keeps nothing of the web on this Mac's disk, neither from its pages nor from the
  //   finished Handout it opens
  //   fails_when=a web view of the renderer uses WebKit's store on disk: renderers at the same time then share it, and where
  //   macOS refuses WebKit an assertion for its Networking process (one of 64 exports, four at the same time) that store is
  //   stopped and the finished Handout's first look at localStorage waits until the page's time limit
  //   seam=a home folder of the test's own (CFFIXED_USER_HOME), and an export with that store (limits.storeOnDisk), which
  //   shows that this macOS writes the store into it: macOS 26 writes nothing there without one, macOS 27 a list of rules
  //   (issue 315); no_claim=the refused assertion, which only macOS makes
  test("an export leaves no website data on disk: the finished Handout is checked with an empty storage of the run's own", async () => {
    // Arrange
    const kept = await websiteDataAfterExport({ storeOnDisk: true })
    // Act
    const { ok, files } = await websiteDataAfterExport({})
    // Assert
    expect(kept.ok).toBe(true)
    expect(kept.files).not.toEqual([])
    expect(ok).toBe(true)
    expect(files).toEqual([])
  })
})

/** Exports the golden Record in a home folder of its own, and gives the files of website data that WebKit left there. */
async function websiteDataAfterExport(
  limits: Pick<RendererInput['limits'], 'storeOnDisk'>,
): Promise<{ ok: boolean; files: string[] }> {
  const scratch = makeRendererScratch()
  const input = await rendererInput(scratch, goldenRecord(scratch, 'direct'), 'stored')
  const { home } = scratch
  const { ok } = await render(
    scratch,
    { ...input, limits: { ...input.limits, ...limits } },
    { env: { CFFIXED_USER_HOME: home } },
  )
  const files = readdirSync(home, { recursive: true, encoding: 'utf8' }).filter(
    (file) => file.includes('/WebsiteData/') && statSync(path.join(home, file)).isFile(),
  )
  return { ok, files }
}
