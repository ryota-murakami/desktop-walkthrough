import { existsSync, readdirSync, statSync } from 'node:fs'
import path from 'node:path'

import { describe, expect, test } from 'vitest'

import {
  filesBeside,
  foldersBeside,
  goldenRecord,
  makeRendererScratch,
  rendererInput,
  standInDw,
  startRenderer,
  whileItRuns,
} from './testing.ts'

describe('the renderer: dw gone, or the volume stalled, while the Handout is written', () => {
  // Value: protects=the Handout is written in a folder of the run's own, its owner's alone, never beside the target itself;
  //   once dw is gone the worker takes away what it wrote
  //   fails_when=a part of a Handout stays beside the target, or others could read it
  //   seam=a pause after each write (limits.writePauseMs), as a slow volume makes
  test("dw ending while the Handout is written in a folder of the run's own: the worker removes it, says dw ended, publishes nothing", async () => {
    // Arrange
    const scratch = makeRendererScratch()
    const input = await rendererInput(scratch, goldenRecord(scratch, 'direct'), 'mid-write')
    const dw = standInDw()
    const limits = { ...input.limits, parentMs: 200, writePauseMs: 2000 }
    // Act
    const running = startRenderer(scratch, { ...input, parentPid: dw.pid, limits })
    const written = await whileItRuns(running, () =>
      filesBeside(input.out).find((file) => statSync(file).size > 0),
    )
    const bits = (statSync(path.dirname(written)).mode & 0o777).toString(8)
    const looseFiles = readdirSync(scratch.folder, { withFileTypes: true }).filter(
      (entry) => entry.isFile() && entry.name.startsWith('.mid-write.html'),
    )
    await dw.end()
    const { diagnostics } = await running.result
    // Assert
    expect(bits).toBe('700')
    expect(looseFiles).toEqual([])
    expect(diagnostics[0]?.code).toBe('HANDOUT_RENDERER')
    expect(diagnostics[0]?.message).toMatch(/ended before the export finished: nothing was published$/)
    expect(existsSync(input.out)).toBe(false)
    expect(foldersBeside(input.out)).toEqual([])
  })

  // Value: protects=a volume that answers no more: the worker cannot notice that dw is gone, so the renderer ends the run
  //   itself 5 s later and names the folder that is left
  //   fails_when=the renderer waits for the volume, or nobody hears of the folder
  //   seam=the worker held for 30 s after its first write; no_claim=a stall before the first write or after the last one,
  //   which is said in other words
  test('a volume that stops answering mid-write: the run ends within 20 s after dw, naming the folder that may remain', async () => {
    // Arrange
    const scratch = makeRendererScratch()
    const input = await rendererInput(scratch, goldenRecord(scratch, 'direct'), 'stalled')
    const dw = standInDw()
    const limits = { ...input.limits, parentMs: 200, writePauseMs: 30_000 }
    // Act
    const running = startRenderer(scratch, { ...input, parentPid: dw.pid, limits })
    const written = await whileItRuns(running, () =>
      filesBeside(input.out).find((file) => statSync(file).size > 0),
    )
    const began = Date.now()
    await dw.end()
    const { diagnostics } = await running.result
    // Assert
    expect(Date.now() - began).toBeLessThan(20_000)
    expect(diagnostics[0]?.code).toBe('HANDOUT_RENDERER')
    expect(diagnostics[0]?.message).toContain(
      `the volume did not answer, so a partly written Handout may remain in ${path.dirname(written)}: remove that folder`,
    )
    expect(existsSync(written)).toBe(true)
    expect(existsSync(input.out)).toBe(false)
  })
})
