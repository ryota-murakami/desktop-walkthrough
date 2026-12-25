import { utimesSync } from 'node:fs'
import { setTimeout as sleep } from 'node:timers/promises'

import { describe, expect, test } from 'vitest'

import {
  byteAt,
  filesBeside,
  firstExport,
  goldenRecord,
  inodeOf,
  makeRendererScratch,
  rendererInput,
  savedByAnother,
  startRenderer,
  whileItRuns,
} from './testing.ts'

/** After the swap the renderer waits 3 s, and 3 s more right before the earlier Handout goes: this is in that second wait. */
const PAUSE_MS = 3000
const INTO_THE_SECOND_PAUSE_MS = 4500

describe('the earlier Handout: the target saved or touched just before it goes', () => {
  // Value: protects=a save into the new Handout at the last moment, and the earlier one with it
  //   fails_when=the export is called published with bytes that nobody checked
  test('another program saving into the new Handout just before the earlier one would go keeps that save and the earlier Handout', async () => {
    // Arrange
    const scratch = makeRendererScratch()
    const input = await rendererInput(scratch, goldenRecord(scratch, 'direct'), 'resave')
    await firstExport(scratch, input)
    const earlier = inodeOf(input.out)
    // Act
    const limits = { ...input.limits, writePauseMs: PAUSE_MS }
    const running = startRenderer(scratch, { ...input, limits })
    await whileItRuns(running, () => inodeOf(input.out) !== earlier)
    await sleep(INTO_THE_SECOND_PAUSE_MS)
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

  // Value: protects=a new time on the same bytes: the Handout is the one that was checked, so the export has succeeded
  //   fails_when=it fails for a time, or the earlier Handout goes without a word though somebody was there
  test('another program touching the new Handout just before the earlier one would go keeps the earlier Handout and says so', async () => {
    // Arrange
    const scratch = makeRendererScratch()
    const input = await rendererInput(scratch, goldenRecord(scratch, 'direct'), 'retouch')
    await firstExport(scratch, input)
    const earlier = inodeOf(input.out)
    // Act
    const limits = { ...input.limits, writePauseMs: PAUSE_MS }
    const running = startRenderer(scratch, { ...input, limits })
    await whileItRuns(running, () => inodeOf(input.out) !== earlier)
    await sleep(INTO_THE_SECOND_PAUSE_MS)
    utimesSync(input.out, 1_893_423_600, 1_893_423_600)
    const { ok, warnings } = await running.result
    // Assert
    const [kept = ''] = filesBeside(input.out)
    expect(ok).toBe(true)
    expect(warnings.map(({ message }) => message)).toContain(
      `another program touched ${input.out} while the earlier Handout was replaced (it still holds the Handout that was checked): the earlier Handout is kept at ${kept}`,
    )
    expect(inodeOf(kept)).toBe(earlier)
  })
})
