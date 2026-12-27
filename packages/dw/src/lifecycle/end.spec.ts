import { spawn } from 'node:child_process'
import { existsSync } from 'node:fs'

import { expect, onTestFinished, test } from 'vitest'

import { isAlive, signalAll } from '../os/process.ts'
import { eventually, makeScratch, type Scratch, standWhile } from '../testing/scratch.ts'
import { hudBeside, readyToStart } from '../testing/walkthrough.ts'

/**
 * A walkthrough whose HUD is a process that does DOING once it is asked to quit. Gives its pid.
 *
 * It notes in `asked` that it saw the quit file, and in `ended` that it came to its end by itself.
 */
async function hudThat(scratch: Scratch, doing: string): Promise<number> {
  readyToStart(scratch)
  scratch.own()
  const program = `cd "$0"; ${standWhile('[ ! -e quit ]')}; : > asked; ${doing}; : > ended`
  const { pid } = spawn('/bin/bash', ['-c', program, scratch.state], { stdio: 'ignore' })
  onTestFinished(() => signalAll([pid!], 'SIGKILL'))
  scratch.write('hud.pid', String(pid))
  return pid!
}

const isThere = (scratch: Scratch, ...names: string[]): string[] =>
  names.filter((name) => existsSync(scratch.at(name)))

// Value: protects=nobody owns a walkthrough that has ended; fails_when=a file that names it stays
test('dw end removes bridge/owner and bridge/watch.gen', async () => {
  // Arrange
  const scratch = makeScratch()
  await hudBeside(scratch)
  // Act
  const { status, output } = await scratch.dw('end')
  // Assert
  expect([status, output]).toEqual([
    0,
    "ended: HUD closed, agent-desktop session ended. Windows from 'dw term open' stay open. You can close them in Terminal.\n",
  ])
  expect(isThere(scratch, 'bridge/owner', 'bridge/watch.gen', 'owner.pid', 'hud.pid')).toEqual([])
})

// Value: protects=no HUD stays on the screen after the work: it is asked, and ended when it does not go
//   fails_when=dw end no longer writes the quit file, or leaves a HUD that does not hear it; no_claim=what the real HUD does
//   with the file (hud/HUD.swift)
test('dw end asks the HUD to quit, kills it only when it stays, and leaves no HUD running', async () => {
  // Arrange
  const [quits, stays] = [makeScratch(), makeScratch()]
  const quitting = await hudThat(quits, ':')
  const staying = await hudThat(stays, 'sleep 60')
  // Act
  const outcomes = await Promise.all([quits.dw('end'), stays.dw('end')])
  await eventually(() => !isAlive(staying))
  // Assert
  expect(outcomes.map(({ status }) => status)).toEqual([0, 0])
  expect([isAlive(quitting), isThere(quits, 'asked', 'ended')]).toEqual([false, ['asked', 'ended']])
  expect(isThere(stays, 'asked', 'ended')).toEqual(['asked'])
  for (const scratch of [quits, stays]) expect(isThere(scratch, 'hud.pid', 'quit')).toEqual([])
})

// Value: protects=issue 80: the next start finds no HUD that is still on its way out, and a HUD that ends by itself is let end
//   fails_when=dw end goes by hud.pid, which a HUD takes away first; no_claim=how long the real HUD needs
test("dw end returns once the HUD's process has ended, not when its hud.pid goes, and does not kill a HUD that is ending", async () => {
  // Arrange
  const scratch = makeScratch()
  const hud = await hudThat(scratch, 'rm hud.pid; sleep 0.4')
  // Act
  const { status } = await scratch.dw('end')
  const wasAlive = isAlive(hud)
  // Assert
  expect([status, wasAlive, isThere(scratch, 'ended')]).toEqual([0, false, ['ended']])
})

// Value: protects=issue 80: a HUD that hangs while it quits is ended too, though hud.pid no longer names it
//   fails_when=dw end looks for the pid after the wait; no_claim=why a real HUD would hang
test('dw end ends a HUD that removed its hud.pid and stays, by the pid it read before it asked the HUD to quit', async () => {
  // Arrange
  const scratch = makeScratch()
  const hud = await hudThat(scratch, 'rm hud.pid; exec sleep 60')
  // Act
  const { status } = await scratch.dw('end')
  await eventually(() => !isAlive(hud))
  // Assert
  expect([status, isThere(scratch, 'asked', 'ended')]).toEqual([0, ['asked']])
})
