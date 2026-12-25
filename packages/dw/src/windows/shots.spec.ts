import { spawnSync } from 'node:child_process'
import { mkdirSync, statSync, writeFileSync } from 'node:fs'
import path from 'node:path'

import { expect, test } from 'vitest'

import { makeScratch, type Scratch } from '../testing/scratch.ts'
import { readyToStart, succeeds } from '../testing/walkthrough.ts'
import { list } from './standIns.ts'

/** One gray pixel. */
const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAAAAAA6fptVAAAACklEQVR4nGNoAAAAggCBd81ytgAAAABJRU5ErkJggg==',
  'base64',
)
const WINDOWS = list({
  id: 'w-1928',
  app_name: 'Sheet',
  pid: 71,
  visible: true,
  is_focused: true,
  bounds: { x: 100, y: 60, width: 1600, height: 801 },
})
const CAPTURE = 'cp "$DW_HOME/pixel.png" "$5"'

/** A capture during which another dw runs, and which comes after it. */
const during = (command: string): string =>
  `${CAPTURE}; "$DW_SKILL_DIR/scripts/dw" ${command} > /dev/null 2>&1; mkdir -p "\${5%/*}"; ${CAPTURE}`

/** Everything for a walkthrough whose window can be pictured. */
function readyForShots(capture = CAPTURE): Scratch {
  const scratch = makeScratch()
  readyToStart(scratch, { windows: WINDOWS })
  writeFileSync(scratch.at('pixel.png'), PNG)
  scratch.program('screencapture', capture)
  return scratch
}

const shots = (scratch: Scratch): boolean =>
  statSync(scratch.at('shots'), { throwIfNoEntry: false }) !== undefined
const mode = (file: string): string => (statSync(file).mode & 0o777).toString(8)

// Value: protects=issue 262: the pictures of the user's windows are readable for the user alone, stay while the walkthrough
//   runs, and go with it: with dw end, and with the next start when the walkthrough did not come to its end
//   fails_when=they lie there for days after the walkthrough (11 did on 2026-12-24), or go before dw click-xy --shot
//   no_claim=a disk that keeps what was deleted
test("the pictures of dw shot are the user's alone, stay through the walkthrough and go with its end or with the next start", async () => {
  // Arrange
  const scratch = readyForShots()
  await succeeds(scratch, 'start', '--name', 'first')
  // Act
  const png = (await succeeds(scratch, 'shot', 'w-1928')).stdout.trimEnd()
  const modes = [scratch.at('shots'), path.dirname(png), png, `${png}.json`].map(mode)
  await succeeds(scratch, 'say', '続けます')
  const afterSay = shots(scratch)
  // A Record that has pages and no journal refuses the start
  mkdirSync(path.join(scratch.records, 'pages-only/pages'), { recursive: true })
  writeFileSync(path.join(scratch.records, 'pages-only/pages/01-page.md'), '# A page\n')
  const refused = await scratch.dw('start', '--name', 'pages-only')
  const afterRefusal = shots(scratch)
  await succeeds(scratch, 'start', '--name', 'next')
  const afterStart = shots(scratch)
  await succeeds(scratch, 'shot', 'w-1928')
  await succeeds(scratch, 'end')
  // Assert
  expect(modes).toEqual(['700', '700', '600', '600'])
  expect([afterSay, refused.status, afterRefusal]).toEqual([true, 1, true])
  expect([afterStart, shots(scratch)]).toEqual([false, false])
})

// Value: protects=issue 262: a picture that comes after the walkthrough's end is not kept, and one that cannot be removed is
//   said: dw end names its place and ends with 1, and the next start says so and goes on
//   fails_when=dw shot makes shots/ again after dw end took it away, or dw end reports success with a picture left
//   seam=a capture that ends the walkthrough or starts the next one, and a picture that macOS has locked
test('no picture is kept that comes after dw end or outside a walkthrough, and one that cannot be removed is said, by dw end with 1', async () => {
  // Arrange
  const [ended, restarted, outside, locked] = [
    readyForShots(during('end')),
    readyForShots(during('start --name next')),
    readyForShots(),
    readyForShots(),
  ]
  await Promise.all(
    [ended, restarted, locked].map((scratch) => succeeds(scratch, 'start', '--name', 'first')),
  )
  const png = (await succeeds(locked, 'shot', 'w-1928')).stdout.trimEnd()
  const flag = (flags: string): unknown => spawnSync('/usr/bin/chflags', [flags, png])
  flag('uchg')
  // Act
  const late = await Promise.all([ended, restarted, outside].map((scratch) => scratch.dw('shot', 'w-1928')))
  const end = await locked.dw('end')
  const start = await locked.dw('start', '--name', 'stays')
  const again = await locked.dw('end')
  flag('nouchg')
  const last = await locked.dw('end')
  // Assert
  const tooLate = 'dw: the walkthrough ended meanwhile: no picture is kept\n'
  expect(late.map(({ status, output }) => [status, output])).toEqual([
    [1, tooLate],
    [1, tooLate],
    [1, 'dw: no walkthrough runs: nobody would take the picture of w-1928 away again\n'],
  ])
  expect([ended, restarted, outside].map(shots)).toEqual([false, false, false])
  const stays = `cannot remove ${locked.at('shots')}, which holds pictures`
  expect([end.status, start.status, again.status, last.status]).toEqual([1, 0, 1, 0])
  expect(end.output).toContain(stays)
  expect(start.output).toContain(stays)
  expect(shots(locked)).toBe(false)
})
