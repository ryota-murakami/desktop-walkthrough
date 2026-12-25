import { closeSync, openSync, readFileSync, writeSync } from 'node:fs'
import { setTimeout as sleep } from 'node:timers/promises'

import { describe, expect, onTestFinished, test } from 'vitest'

import {
  ANOTHER_PROGRAM,
  byteAt,
  filesBeside,
  firstExport,
  goldenRecord,
  inodeOf,
  makeRendererScratch,
  rendererInput,
  replacedByAnother,
  startRenderer,
  whileItRuns,
} from './testing.ts'

/** After the swap the renderer waits 3 s, and 3 s more right before the earlier Handout goes: this is in that second wait. */
const PAUSE_MS = 3000
const INTO_THE_SECOND_PAUSE_MS = 4500

describe('the earlier Handout: saved, or the target replaced, just before it goes', () => {
  // Value: protects=a program that had the earlier Handout open before the export saves into that file, wherever it is now
  //   fails_when=the run compares it once, reads the new one a last time, and then removes the save
  test('a save made into the earlier Handout just before it would go is kept beside, with its warning', async () => {
    // Arrange
    const scratch = makeRendererScratch()
    const input = await rendererInput(scratch, goldenRecord(scratch, 'direct'), 'late')
    await firstExport(scratch, input)
    const earlier = inodeOf(input.out)
    const opened = openSync(input.out, 'r+')
    onTestFinished(() => closeSync(opened))
    // Act
    const limits = { ...input.limits, writePauseMs: PAUSE_MS }
    const running = startRenderer(scratch, { ...input, limits })
    await whileItRuns(running, () => inodeOf(input.out) !== earlier)
    await sleep(INTO_THE_SECOND_PAUSE_MS)
    writeSync(opened, 'X', 0)
    const { ok, warnings } = await running.result
    // Assert
    const [kept = ''] = filesBeside(input.out)
    expect(ok).toBe(true)
    expect(warnings.map(({ message }) => message)).toContain(
      `the earlier Handout was saved while it was replaced: that save is kept at ${kept}`,
    )
    expect(inodeOf(kept)).toBe(earlier)
    expect(byteAt(kept, 0)).toBe('X')
  })

  // Value: protects=another program's file at the target, and the earlier Handout, at the last moment
  //   fails_when=the earlier Handout goes though the new one is no longer there
  test('another program replacing the target just before the earlier Handout would go keeps both its file and the earlier Handout', async () => {
    // Arrange
    const scratch = makeRendererScratch()
    const input = await rendererInput(scratch, goldenRecord(scratch, 'direct'), 'outrun')
    await firstExport(scratch, input)
    const earlier = inodeOf(input.out)
    // Act
    const limits = { ...input.limits, writePauseMs: PAUSE_MS }
    const running = startRenderer(scratch, { ...input, limits })
    await whileItRuns(running, () => inodeOf(input.out) !== earlier)
    await sleep(INTO_THE_SECOND_PAUSE_MS)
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
})
