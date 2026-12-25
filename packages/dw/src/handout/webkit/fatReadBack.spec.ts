import path from 'node:path'

import { describe, expect, test } from 'vitest'

import {
  byteAt,
  fatVolume,
  goldenRecord,
  isWritten,
  makeRendererScratch,
  rendererInput,
  savedByAnother,
  standInDw,
  startRenderer,
  whileItRuns,
} from './testing.ts'

describe('a volume without exclusive renames (FAT): the file read back', () => {
  /** The renderer says it on standard error, for these tests: the size of the file tells nothing of that moment. */
  const IS_READ = 'handout-check: in-place read complete\n'

  // Value: protects=a file that is whole and that no dw is there to report
  //   fails_when=it is called published, or others can read it, or nobody hears that it remains
  //   seam=a pause after the renderer read the file back
  test('dw ending while a Handout written in place is read back: no Handout is reported, and the run says the file remains', async () => {
    // Arrange
    const scratch = makeRendererScratch()
    const out = path.join(fatVolume(scratch), 'whole.html')
    const input = await rendererInput(scratch, goldenRecord(scratch, 'direct'), 'fat', out)
    const dw = standInDw()
    const limits = { ...input.limits, parentMs: 200, writePauseMs: 3000 }
    // Act
    const running = startRenderer(scratch, { ...input, parentPid: dw.pid, limits })
    await whileItRuns(running, () => running.stderr().includes(IS_READ))
    await dw.end()
    const { diagnostics } = await running.result
    // Assert
    expect(diagnostics[0]?.code).toBe('HANDOUT_RENDERER')
    expect(diagnostics[0]?.message).toContain(
      `the Handout written at ${out} was not published: it remains, readable by you alone (this volume cannot remove it safely): before removing it, check that the file there is that one, not one another program saved since`,
    )
    expect(isWritten(out)).toBe(true)
  })

  // Value: protects=a save between the read back and the report: the file is read once more at the end
  //   fails_when=the save is called the Handout that was checked
  test('another program saving into a Handout written in place after it was read back keeps that save, and nothing is called published', async () => {
    // Arrange
    const scratch = makeRendererScratch()
    const out = path.join(fatVolume(scratch), 'reread.html')
    const input = await rendererInput(scratch, goldenRecord(scratch, 'direct'), 'fat', out)
    const limits = { ...input.limits, writePauseMs: 3000 }
    // Act
    const running = startRenderer(scratch, { ...input, limits })
    await whileItRuns(running, () => running.stderr().includes(IS_READ))
    savedByAnother(out, 10)
    const { ok, diagnostics } = await running.result
    // Assert
    expect(ok).toBe(false)
    expect(diagnostics[0]?.message).toContain(
      `another program saved into ${out} while the Handout was written there: that save stays, and nothing was published`,
    )
    expect(byteAt(out, 10)).toBe('X')
  })
})
