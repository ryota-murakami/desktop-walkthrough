import { execFileSync } from 'node:child_process'
import { existsSync, readdirSync } from 'node:fs'
import path from 'node:path'

import { describe, expect, test } from 'vitest'

import { isAlive } from '../../os/process.ts'
import { eventually } from '../../testing/scratch.ts'
import { foldersBeside, goldenRecord, makeRendererScratch } from './testing.ts'

describe('dw handout ended while its renderer runs', () => {
  // Value: protects=an export that is ended by a signal publishes nothing and leaves nothing: neither the renderer, nor the
  //   scratch folder with the pages
  //   fails_when=dw ends its renderer in the middle of a write, which leaves its folder beside the target, or the renderer
  //   goes on for good; why_new=the renderer is a program that dw does not end: it looks whether dw is there
  test('an export that is ended while the renderer runs publishes nothing and leaves no renderer and no scratch folder', async () => {
    // Arrange
    const scratch = makeRendererScratch()
    const record = goldenRecord(scratch, 'ended')
    const running = scratch.start(['handout', 'ended'])
    const renderer = await eventually(() => rendererOf(scratch.folder), 60_000)
    // Act
    process.kill(running.pid, 'SIGTERM')
    const { status } = await running.done
    await eventually(() => !isAlive(renderer), 60_000)
    // Assert
    expect(status).toBe(143)
    expect(existsSync(path.join(record, 'handout.html'))).toBe(false)
    expect(foldersBeside(path.join(record, 'handout.html'))).toEqual([])
    expect(readdirSync(path.join(scratch.folder, 'tmp'))).toEqual([])
  })
})

/** The process id of the renderer that runs for a scratch folder: its input is in there. */
function rendererOf(folder: string): number | undefined {
  const rows = execFileSync('/bin/ps', ['-axo', 'pid=,command='], { encoding: 'utf8' }).split('\n')
  const row = rows.find((one) => one.includes(`${folder}/`) && one.includes('/HandoutRenderer '))
  return row === undefined ? undefined : Number(row.trim().split(' ', 1)[0])
}
