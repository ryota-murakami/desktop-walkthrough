import { utimesSync } from 'node:fs'

import { expect, test } from 'vitest'

import { makeScratch, SESSION } from '../testing/scratch.ts'
import { demonstrationShown } from './demonstration.ts'

// Value: protects=a demonstration that the HUD acknowledged this very moment counts as shown
//   fails_when=the age of the file is compared with a clock of whole ms, so that dw say --near or a key ends with 75, "the
//   demonstration ended", now and then; why_new=seen as a test that failed once in ten runs under load (issue 302)
test('a demonstration counts as shown in the same millisecond in which the HUD acknowledged it, and not when the file is dated ahead', () => {
  // Arrange: the acknowledgment lies 0.7 ms after the clock's whole ms
  const now = 1_797_340_000_000
  const scratch = makeScratch()
  scratch.own()
  const request = scratch.hud().demonstrate()
  const { dw } = scratch.call({ now: () => now })
  dw.call.demonstration = request
  const shownAt = (ms: number): boolean => {
    for (const name of ['bridge/demonstration', 'bridge/demonstration-shown']) {
      utimesSync(scratch.at(name), ms / 1000, ms / 1000)
    }
    return demonstrationShown(dw)
  }
  // Act
  const [sameMs, old, ahead] = [shownAt(now + 0.7), shownAt(now - 2500), shownAt(now + 5000)]
  // Assert
  expect(dw.session).toBe(SESSION)
  expect([sameMs, old, ahead]).toEqual([true, false, false])
})
