import { execFileSync } from 'node:child_process'
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import path from 'node:path'

import { describe, expect, test } from 'vitest'

import { isAlive } from '../../os/process.ts'
import { eventually } from '../../testing/scratch.ts'
import { foldersBeside, goldenRecord, makeRendererScratch } from './testing.ts'

describe('dw handout ended while its renderer runs', () => {
  // Value: protects=an export that a signal ends publishes nothing and leaves nothing: neither the renderer, nor the scratch
  //   folder with the pages; its log says how far it came
  //   fails_when=dw waits for its renderer, which then finds dw there and publishes, or the renderer goes on for good
  //   why_new=dw does not end its renderer, as it would leave its folder beside the target: the renderer looks whether dw
  //   is there; no_claim=an end in the middle of the write (midWrite.spec.ts has it, on the renderer alone)
  test('an export that is ended while the renderer runs publishes nothing and leaves no renderer and no scratch folder', async () => {
    // Arrange
    const scratch = makeRendererScratch()
    const target = path.join(goldenRecord(scratch, 'ended'), 'handout.html')
    const tmp = path.join(scratch.folder, 'tmp')
    const running = scratch.start(['handout', 'ended'])
    await eventually(() => logIn(tmp).includes('page 1 reported'), 60_000)
    const renderer = rendererOf(scratch.folder)
    // Act
    process.kill(running.pid, 'SIGTERM')
    const { status } = await running.done
    await eventually(() => !isAlive(renderer), 60_000)
    await eventually(() => readdirSync(tmp).length === 0)
    // Assert
    expect(status).toBe(143)
    expect(renderer).toBeGreaterThan(1)
    expect(existsSync(target)).toBe(false)
    expect(foldersBeside(target)).toEqual([])
    expect(scratch.read('handout.log')).toContain('page 1 reported')
  })
})

/** The log of the export that runs, from its scratch folder. */
function logIn(tmp: string): string {
  const logs = readdirSync(tmp).map((name) => path.join(tmp, name, 'handout.log'))
  return logs.map((log) => (existsSync(log) ? readFileSync(log, 'utf8') : '')).join('')
}

/** The process id of the renderer that runs for a scratch folder: its input is in there. 0 for none. */
function rendererOf(folder: string): number {
  const rows = execFileSync('/bin/ps', ['-axo', 'pid=,command='], { encoding: 'utf8' }).split('\n')
  const row = rows.find((one) => one.includes(`${folder}/`) && one.includes('/HandoutRenderer '))
  return Number(row?.trim().split(' ', 1)[0] ?? 0)
}
