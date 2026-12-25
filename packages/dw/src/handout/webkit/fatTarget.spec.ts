import { readFileSync } from 'node:fs'
import path from 'node:path'

import { describe, expect, test } from 'vitest'

import {
  ANOTHER_PROGRAM,
  byteAt,
  fatVolume,
  foldersBeside,
  goldenRecord,
  isWritten,
  makeRendererScratch,
  rendererInput,
  replacedByAnother,
  savedByAnother,
  standInDw,
  startRenderer,
  whileItRuns,
} from './testing.ts'

describe('a volume without exclusive renames (FAT): dw gone, or another program at the target', () => {
  // Value: protects=what is at the path is not removed: another program may have saved its own file there since
  //   fails_when=the run removes the path, or says nothing of what may remain
  test('dw ending while a volume without exclusive renames is written: what was written stays, and the run says to look at it before removing it', async () => {
    // Arrange
    const scratch = makeRendererScratch()
    const out = path.join(fatVolume(scratch), 'handout.html')
    const input = await rendererInput(scratch, goldenRecord(scratch, 'direct'), 'fat', out)
    const dw = standInDw()
    const limits = { ...input.limits, parentMs: 200, writePauseMs: 2000 }
    // Act
    const running = startRenderer(scratch, { ...input, parentPid: dw.pid, limits })
    await whileItRuns(running, () => isWritten(out))
    await dw.end()
    const { diagnostics } = await running.result
    // Assert
    expect(diagnostics[0]?.code).toBe('HANDOUT_RENDERER')
    expect(diagnostics[0]?.message).toContain(
      `a partly written Handout may remain at ${out} (this volume cannot remove it safely): before removing it, check that the file there is that one, not one another program saved since`,
    )
    expect(isWritten(out)).toBe(true)
    expect(foldersBeside(out)).toEqual([])
  })

  // Value: protects=the file that another program puts at the target while the Handout is written there
  //   fails_when=the export is called published, though what it wrote went with the name it no longer has
  test('another program replacing the target while it is written in place keeps its file, and nothing is called published', async () => {
    // Arrange
    const scratch = makeRendererScratch()
    const out = path.join(fatVolume(scratch), 'replaced.html')
    const input = await rendererInput(scratch, goldenRecord(scratch, 'direct'), 'fat', out)
    const limits = { ...input.limits, writePauseMs: 2000 }
    // Act
    const running = startRenderer(scratch, { ...input, limits })
    await whileItRuns(running, () => isWritten(out))
    replacedByAnother(out)
    const { ok, diagnostics } = await running.result
    // Assert
    expect(ok).toBe(false)
    expect(diagnostics[0]?.message).toContain(
      `another program replaced ${out} while the Handout was written there: that file stays`,
    )
    expect(readFileSync(out, 'utf8')).toBe(ANOTHER_PROGRAM)
  })

  // Value: protects=a save into the file while it is written: the same file, other bytes
  //   fails_when=what the path holds is called the Handout that was checked
  test('another program saving into the file while it is written in place keeps that save, and nothing is called published', async () => {
    // Arrange
    const scratch = makeRendererScratch()
    const out = path.join(fatVolume(scratch), 'saved.html')
    const input = await rendererInput(scratch, goldenRecord(scratch, 'direct'), 'fat', out)
    const limits = { ...input.limits, writePauseMs: 2000 }
    // Act
    const running = startRenderer(scratch, { ...input, limits })
    await whileItRuns(running, () => isWritten(out))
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
