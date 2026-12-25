import { existsSync, readFileSync } from 'node:fs'

import { describe, expect, test } from 'vitest'

import {
  ANOTHER_PROGRAM,
  byteAt,
  filesBeside,
  firstExport,
  foldersBeside,
  goldenRecord,
  inodeOf,
  makeRendererScratch,
  rendererInput,
  replacedByAnother,
  savedByAnother,
  startRenderer,
  whileItRuns,
} from './testing.ts'

describe('another program at the target right after the Handout is put there', () => {
  // Value: protects=another program's file at the target, and the earlier Handout with it
  //   fails_when=the run looks at the Handout it replaced and calls the new one published, though it is no longer there
  //   seam=a pause after the rename too (limits.writePauseMs)
  test('another program replacing the target right after the swap keeps its file and the earlier Handout, and nothing is called published', async () => {
    // Arrange
    const scratch = makeRendererScratch()
    const input = await rendererInput(scratch, goldenRecord(scratch, 'direct'), 'displaced')
    await firstExport(scratch, input)
    const earlier = inodeOf(input.out)
    // Act: the swap has happened once the target is another file than the earlier Handout
    const running = startRenderer(scratch, { ...input, limits: { ...input.limits, writePauseMs: 2000 } })
    await whileItRuns(running, () => inodeOf(input.out) !== earlier)
    replacedByAnother(input.out)
    const { ok, diagnostics } = await running.result
    // Assert
    const [kept = ''] = filesBeside(input.out)
    expect(ok).toBe(false)
    expect(diagnostics[0]?.message).toContain(
      `another program replaced or removed ${input.out} right after the Handout was put there: what is there now stays (it is not the Handout of this export), and the Handout that was there before is kept at ${kept};`,
    )
    expect(readFileSync(input.out, 'utf8')).toBe(ANOTHER_PROGRAM)
    expect(inodeOf(kept)).toBe(earlier)
  })

  // Value: protects=the same right after a first Handout was made there
  //   fails_when=the export is called published, or leaves something beside the other program's file
  test('another program replacing a new Handout right after it is created keeps its file, and nothing is called published', async () => {
    // Arrange
    const scratch = makeRendererScratch()
    const input = await rendererInput(scratch, goldenRecord(scratch, 'direct'), 'taken')
    // Act
    const running = startRenderer(scratch, { ...input, limits: { ...input.limits, writePauseMs: 2000 } })
    await whileItRuns(running, () => existsSync(input.out))
    replacedByAnother(input.out)
    const { ok, diagnostics } = await running.result
    // Assert
    expect(ok).toBe(false)
    expect(diagnostics[0]?.message).toContain(
      `another program replaced or removed ${input.out} right after the Handout was put there: what is there now stays (it is not the Handout of this export);`,
    )
    expect(readFileSync(input.out, 'utf8')).toBe(ANOTHER_PROGRAM)
    expect(foldersBeside(input.out)).toEqual([])
  })

  // Value: protects=a save into the new Handout right after the swap: the same file, other bytes
  //   fails_when=what the target holds is called the Handout that was checked, or the earlier one goes
  test('another program saving into the new Handout right after the swap keeps that save and the earlier Handout, and nothing is called published', async () => {
    // Arrange
    const scratch = makeRendererScratch()
    const input = await rendererInput(scratch, goldenRecord(scratch, 'direct'), 'edited')
    await firstExport(scratch, input)
    const earlier = inodeOf(input.out)
    // Act
    const running = startRenderer(scratch, { ...input, limits: { ...input.limits, writePauseMs: 2000 } })
    await whileItRuns(running, () => inodeOf(input.out) !== earlier)
    savedByAnother(input.out, 10)
    const { ok, diagnostics } = await running.result
    // Assert
    const [kept = ''] = filesBeside(input.out)
    expect(ok).toBe(false)
    expect(diagnostics[0]?.message).toContain(
      `another program saved into ${input.out} right after the Handout was put there: that save stays (it is not the Handout that was checked), and the Handout that was there before is kept at ${kept};`,
    )
    expect(byteAt(input.out, 10)).toBe('X')
    expect(inodeOf(kept)).toBe(earlier)
  })
})
