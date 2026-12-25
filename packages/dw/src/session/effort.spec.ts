import { readdirSync } from 'node:fs'

import { expect, test } from 'vitest'

import { makeScratch } from '../testing/scratch.ts'

// Value: protects=issue 80: dw effort prints the setting in force, medium when none was chosen; each level is written to the
//   file the Bridge reads at every model step
//   fails_when=an unknown word is written (the Bridge would take it as medium unasked) or ends with 0, or a part is left
//   no_claim=the Bridge's reading of the file (hooks/mirror.test.ts, hooks/register.test.ts)
test('dw effort prints medium by default, writes low, medium, high and session, and refuses any other word with exit 2, leaving the setting', async () => {
  // Arrange
  const scratch = makeScratch()
  const usage = 'usage: dw effort [low|medium|high|session]\n'
  // Act
  const byDefault = await scratch.dw('effort')
  const written: (string | undefined)[][] = []
  for (const level of ['low', 'medium', 'high', 'session']) {
    const { output } = await scratch.dw('effort', level)
    written.push([output, scratch.read('agent-effort')])
  }
  const unknown = await scratch.dw('effort', 'fast')
  const twoWords = await scratch.dw('effort', 'low', 'high')
  const afterRefusals = await scratch.dw('effort')
  // Assert
  expect(byDefault.output).toBe('effort: medium\n')
  expect(written).toEqual([
    ['effort: low\n', 'low\n'],
    ['effort: medium\n', 'medium\n'],
    ['effort: high\n', 'high\n'],
    ['effort: session\n', 'session\n'],
  ])
  expect([unknown.status, unknown.stdout, unknown.stderr]).toEqual([2, '', usage])
  expect([twoWords.status, twoWords.stdout, twoWords.stderr]).toEqual([2, '', usage])
  expect(afterRefusals.output).toBe('effort: session\n')
  expect(readdirSync(scratch.state).filter((name) => name.includes('agent-effort'))).toEqual(['agent-effort'])
})
