import { spawn } from 'node:child_process'
import { readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'

import { expect, onTestFinished, test } from 'vitest'

import { isAlive, signalAll } from '../os/process.ts'
import { eventually, makeScratch, standWhile } from './scratch.ts'

// Value: protects=issue 350: a run of the tests that is killed leaves no stand-in that goes on for good and loads the Mac
//   fails_when=a stand-in goes by its folder and its files alone, which only the end of a test takes away or writes
//   seam=another process in the place of the one that runs the tests, which no test can end
//   no_claim=the folder of a killed test, which stays
test('a stand-in for the HUD and a program that waits for a file end by themselves once the process of the tests is gone, though their folder is still there and nothing told them to', async () => {
  // Arrange
  const scratch = makeScratch()
  const tests = spawn('/bin/sleep', ['60'], { stdio: 'ignore' })
  const hud = scratch.placeHud()
  const waits = scratch.writeAt(
    path.join(scratch.folder, 'waits'),
    `#!/bin/bash\n: > "$1/waiting"\n${standWhile('[ ! -e "$1/never-comes" ]')}\n`,
  )
  const pids = [hud, waits].map((program) => {
    const text = readFileSync(program, 'utf8')
    writeFileSync(program, text.replaceAll(`kill -0 ${process.pid} `, `kill -0 ${tests.pid} `))
    return spawn('/bin/bash', [program, scratch.state], { stdio: 'ignore' }).pid!
  })
  onTestFinished(() => signalAll([tests.pid!, ...pids], 'SIGKILL'))
  await eventually(() => scratch.read('hud.alive') !== undefined && scratch.read('waiting') !== undefined)
  const whileTheTestsRan = pids.map(isAlive)
  // Act
  tests.kill('SIGKILL')
  // Assert
  await eventually(() => !pids.some(isAlive))
  expect(whileTheTestsRan).toEqual([true, true])
  expect(scratch.read('hud.alive')).toBeDefined()
})

// Value: protects=issue 395: a test that waits for the end of a process looks at that process
//   fails_when=the empty file before the pid counts as the pid, which no process has: the process is gone at once
//   seam=the file is made empty, and gets its pid later; no_claim=how long a real program leaves it empty
test('the pid of a program is read once it is in its file, not from the empty file before it', async () => {
  // Arrange
  const scratch = makeScratch()
  scratch.write('backend', '')
  setTimeout(() => writeFileSync(scratch.at('backend'), `${process.pid}\n`), 100)
  // Act
  const pid = await scratch.pidIn('backend')
  // Assert
  expect([pid, isAlive(pid)]).toEqual([process.pid, true])
})
