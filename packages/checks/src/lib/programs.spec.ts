import { readFileSync } from 'node:fs'
import path from 'node:path'

import { expect, test } from 'vitest'

import { tree } from '../testing/tree.ts'
import { programs } from './programs.ts'

const shell = (name: string, script: string, cwd = '/') => ({
  name,
  command: '/bin/bash',
  args: ['-c', script],
  cwd,
})

// Value: protects=issue 234: a program that hangs is found by its name: its own lines come when it ends
//   fails_when=a run that waits says nothing, or a program that ended is still named
test('a line names what still runs whenever some time passed and nothing ended', async () => {
  // Arrange
  const said: string[] = []
  const beside = programs({ say: (line) => said.push(line), quietMs: 300 })
  // Act
  const slow = beside.run(shell('a slow step', 'sleep 0.5'))
  const slower = beside.run(shell('a slower step', 'sleep 1.1'))
  await Promise.all([slow, slower])
  await beside.close()
  // Assert
  expect(said[0]).toBe('(still running: a slow step; a slower step)')
  expect(said.at(-1)).toBe('(still running: a slower step)')
})

// Value: protects=what a program left: its status as a shell gives it, and both streams in the order they were written; and
//   what it left running in its process group ends with it, whatever it does with TERM
//   fails_when=a program that is not there passes, two streams mix, or a program that was killed leaves its child running
test('a program gives its status and both of its streams in order, and leaves nothing of its group running', async () => {
  // Arrange
  const root = tree()
  const beside = programs()
  // Act
  const printed = await beside.run(shell('prints', 'echo one; echo two >&2; echo three; exit 3'))
  const gone = await beside.run({ name: 'gone', command: path.join(root, 'no-such-program') })
  const killed = await beside.run(
    shell('killed', 'trap "" TERM; sleep 60 & echo $! > child; kill -KILL $$', root),
  )
  await beside.close()
  // Assert
  expect(printed).toEqual({ status: 3, output: 'one\ntwo\nthree\n' })
  expect(gone.status).toBe(127)
  expect(killed.status).toBe(137)
  const child = Number(readFileSync(path.join(root, 'child'), 'utf8'))
  await expect.poll(() => isRunning(child)).toBe(false)
})

function isRunning(pid: number): boolean {
  try {
    process.kill(pid, 0)
    return true
  } catch {
    return false
  }
}
