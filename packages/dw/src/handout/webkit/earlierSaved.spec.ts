import { execFileSync } from 'node:child_process'
import { statSync, utimesSync } from 'node:fs'

import { describe, expect, test } from 'vitest'

import {
  byteAt,
  filesBeside,
  firstExport,
  foldersBeside,
  goldenRecord,
  inodeOf,
  isWritten,
  makeRendererScratch,
  rendererInput,
  savedByAnother,
  startRenderer,
  whileItRuns,
} from './testing.ts'

describe('the earlier Handout: saved or touched while the new one is written', () => {
  // Value: protects=a change of an attribute alone, as Finder and Spotlight make them, is no save
  //   fails_when=the change time alone counts: every other export would then leave a folder beside the Handout
  //   seam=a pause after the first write (limits.writePauseMs)
  test('an extended attribute set on the earlier Handout meanwhile is no save: it is replaced, nothing left beside', async () => {
    // Arrange
    const scratch = makeRendererScratch()
    const input = await rendererInput(scratch, goldenRecord(scratch, 'direct'), 'meta')
    await firstExport(scratch, input)
    const before = statSync(input.out, { bigint: true })
    // Act
    const running = startRenderer(scratch, { ...input, limits: { ...input.limits, writePauseMs: 2000 } })
    await whileItRuns(running, () => filesBeside(input.out).some(isWritten))
    execFileSync('/usr/bin/xattr', ['-w', 'com.dw.check', '1', input.out])
    const touched = statSync(input.out, { bigint: true })
    const { ok, warnings } = await running.result
    // Assert
    expect(touched.ino).toBe(before.ino)
    expect(touched.ctimeNs).not.toBe(before.ctimeNs)
    expect(ok).toBe(true)
    expect(warnings).toEqual([])
    expect(inodeOf(input.out)).not.toBe(Number(before.ino))
    expect(foldersBeside(input.out)).toEqual([])
  })

  // Value: protects=a save of the same size that puts the time back, as some programs do
  //   fails_when=size and time alone are compared, and the save is gone with the earlier Handout
  test('a same-size save that put the modification time back is told by its content and kept beside', async () => {
    // Arrange: a whole second, which the save can put back exactly
    const scratch = makeRendererScratch()
    const input = await rendererInput(scratch, goldenRecord(scratch, 'direct'), 'resaved')
    await firstExport(scratch, input)
    utimesSync(input.out, 1_767_193_200, 1_767_193_200)
    // Act
    const running = startRenderer(scratch, { ...input, limits: { ...input.limits, writePauseMs: 2000 } })
    await whileItRuns(running, () => filesBeside(input.out).some(isWritten))
    savedByAnother(input.out, 200)
    utimesSync(input.out, 1_767_193_200, 1_767_193_200)
    const { ok, warnings } = await running.result
    // Assert
    const [kept = ''] = filesBeside(input.out)
    expect(ok).toBe(true)
    expect(warnings.map(({ message }) => message)).toContain(
      `the earlier Handout was saved while it was replaced: that save is kept at ${kept}`,
    )
    expect(byteAt(kept, 200)).toBe('X')
  })
})
