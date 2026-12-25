import { readFileSync } from 'node:fs'
import path from 'node:path'

import { describe, expect, test } from 'vitest'

import {
  ANOTHER_PROGRAM,
  fatVolume,
  goldenRecord,
  isWritten,
  makeRendererScratch,
  rendererInput,
  replacedByAnother,
  standInDw,
  startRenderer,
  whileItRuns,
} from './testing.ts'

describe('a volume without exclusive renames (FAT): another program there and dw gone, or the volume stalled', () => {
  // Value: protects=a file of another program is never named as one to remove
  //   fails_when=the run that dw left says that its own part may remain there
  test('dw ending after another program took the target written in place names no file for removal: that file stays', async () => {
    // Arrange
    const scratch = makeRendererScratch()
    const out = path.join(fatVolume(scratch), 'stopped.html')
    const input = await rendererInput(scratch, goldenRecord(scratch, 'direct'), 'fat', out)
    const dw = standInDw()
    const limits = { ...input.limits, parentMs: 200, writePauseMs: 2000 }
    // Act
    const running = startRenderer(scratch, { ...input, parentPid: dw.pid, limits })
    await whileItRuns(running, () => isWritten(out))
    replacedByAnother(out)
    await dw.end()
    const { diagnostics } = await running.result
    // Assert
    expect(diagnostics[0]?.code).toBe('HANDOUT_RENDERER')
    expect(diagnostics[0]?.message).toContain(
      `another program replaced or removed ${out} meanwhile: what is there now stays`,
    )
    expect(diagnostics[0]?.message).not.toContain('removing it')
    expect(readFileSync(out, 'utf8')).toBe(ANOTHER_PROGRAM)
  })

  // Value: protects=a volume that answers no more in the middle of that write: the renderer ends the run itself
  //   fails_when=it waits for the volume, or nobody hears of what may remain; seam=the worker held for 30 s
  test('a volume that stops answering while it is written in place: the run says what may remain, to be looked at before it is removed', async () => {
    // Arrange
    const scratch = makeRendererScratch()
    const out = path.join(fatVolume(scratch), 'stalled.html')
    const input = await rendererInput(scratch, goldenRecord(scratch, 'direct'), 'fat', out)
    const dw = standInDw()
    const limits = { ...input.limits, parentMs: 200, writePauseMs: 30_000 }
    // Act
    const running = startRenderer(scratch, { ...input, parentPid: dw.pid, limits })
    await whileItRuns(running, () => isWritten(out))
    const began = Date.now()
    await dw.end()
    const { diagnostics } = await running.result
    // Assert
    expect(Date.now() - began).toBeLessThan(30_000)
    expect(diagnostics[0]?.code).toBe('HANDOUT_RENDERER')
    expect(diagnostics[0]?.message).toContain(
      `the volume did not answer, so a partly written Handout may remain at ${out}: before removing it, check that the file there is that one, not one another program saved since`,
    )
    expect(isWritten(out)).toBe(true)
  })
})
