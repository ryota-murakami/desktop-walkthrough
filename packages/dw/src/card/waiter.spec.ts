import { expect, test } from 'vitest'

import { eventually, makeScratch } from '../testing/scratch.ts'

// Value: protects=issue 71: a dw on its way out looks at ask-waiter and removes its own line under the lock that another dw
//   publishes its Dialog and its line under
//   fails_when=the look and the removal go without the lock: another dw's line would be the one removed, and its Dialog's answer
//   would find nobody waiting; no_claim=the HUD's reading of ask-waiter (W94)
test('a dw removes its own line from ask-waiter under the lock: no other dw publishes between its look and the removal', async () => {
  // Arrange: a Dialog is open, and another dw holds the lock when the answer comes
  const scratch = makeScratch()
  scratch.own()
  scratch.hud()
  const asking = scratch.start(['ask', '続けますか'])
  const line = await eventually(() => scratch.read('ask-waiter'))
  const { id } = JSON.parse(await eventually(() => scratch.read('ask.json'))) as { id: string }
  const release = await eventually(() =>
    scratch.isHeld('.ask-lock') ? undefined : scratch.hold('.ask-lock'),
  )
  // Act
  scratch.write(`ask-answer.${id}`, `${id} ok\n`)
  await eventually(() => asking.output().includes('✅'))
  await new Promise((resolve) => setTimeout(resolve, 300))
  const whileHeld = scratch.read('ask-waiter')
  release()
  const { status } = await asking.done
  // Assert
  expect(whileHeld).toBe(line)
  expect(status).toBe(0)
  expect(scratch.read('ask-waiter')).toBeUndefined()
})
