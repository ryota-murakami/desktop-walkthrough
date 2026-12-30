import { spawnSync } from 'node:child_process'
import { chmodSync, existsSync, readFileSync, rmSync } from 'node:fs'
import path from 'node:path'

import { expect, onTestFinished, test } from 'vitest'

import {
  drawPages,
  htmlData,
  listedPages,
  makePageScratch,
  namesIn,
  said,
  twoPageRecord,
} from '../testing/panel.ts'
import type { Outcome, Scratch } from '../testing/scratch.ts'
import { readyToStart, succeeds } from '../testing/walkthrough.ts'

/** A Record of two pages that can be taken up, the text of its second page given. Gives its folder. */
function recordWith(scratch: Scratch, second: string): string {
  readyToStart(scratch)
  const record = twoPageRecord(scratch, 'demo', false)
  scratch.writeAt(path.join(record, 'pages/02-二枚目.md'), second)
  return record
}

/** A page whose marker has no partner. */
const BROKEN = '# 二枚目\n\n<!-- hud-only -->\n閉じていない\n'
const STAND_IN = `# ページ 2

このページは、目印（\`<!-- hud-only -->\` など）の対応が崩れているため表示できません。直したページを \`dw explain <file> --page 2\` で表示し直します。
`
const numbers = (scratch: Scratch): unknown[] => listedPages(scratch).map(({ n }) => n)
const resume = (scratch: Scratch): Promise<Outcome> => succeeds(scratch, 'resume', 'demo')

// Value: protects=a page that cannot be shown is not passed over: it keeps its number, and the panel says what is wrong
//   fails_when=the resume leaves it out, or prints its file's name, which comes from its title
test('on resume a page whose markers broke shows a stand-in under its number, saying what is wrong', async () => {
  // Arrange
  const scratch = makePageScratch()
  recordWith(scratch, BROKEN)
  // Act
  const { stdout, stderr } = await resume(scratch)
  // Assert
  expect(numbers(scratch)).toEqual([1, 2])
  expect(htmlData(scratch, 2)).toMatchObject({ title: '二枚目', markdown: STAND_IN })
  expect(said({ output: stderr })).toBe(
    'dw: page 2:3: <!-- hud-only --> is never closed\ndw: resume: page 2 shows a stand-in until its markers are fixed (dw explain <file> --page 2)\n',
  )
  expect(stdout).toContain(
    'resumed:  1 page(s) back in the explainer (open or closed as the user left it); the next page is 3',
  )
  expect(namesIn(scratch.at('explain/pages')).filter((name) => name.startsWith('.'))).toEqual([])
})

// Value: protects=the Record's text of a broken page: a new page takes no number of the Record's, and the page can be repaired
//   fails_when=the next page becomes 2, and its save replaces the text
test('a resumed page whose markers broke keeps its number: a new page becomes 3, and --page 2 repairs it', async () => {
  // Arrange
  const scratch = makePageScratch()
  const pages = path.join(recordWith(scratch, BROKEN), 'pages')
  await resume(scratch)
  drawPages(scratch)
  const page = (name: string, text: string): string => scratch.writeAt(path.join(scratch.folder, name), text)
  // Act
  await scratch.dw('explain', page('third.md', '# 三枚目\n\n本文\n'))
  const kept = readFileSync(path.join(pages, '02-二枚目.md'), 'utf8')
  await scratch.dw('explain', page('fixed.md', '# 二枚目\n\n直した\n'), '--page', '2')
  // Assert
  expect(kept).toBe(BROKEN)
  expect(numbers(scratch)).toEqual([1, 2, 3])
  expect(namesIn(pages)).toEqual(['01-一枚目.md', '02-二枚目.md', '03-三枚目.md', 'sections.tsv'])
  expect(readFileSync(path.join(pages, '02-二枚目.md'), 'utf8')).toBe('# 二枚目\n\n直した\n')
})

// Value: protects=the stand-in itself cannot be broken by the page's title; fails_when=a given title with a marker goes into
//   its text, and the number is lost
test('a broken page whose given title holds a marker still keeps its number and a stand-in on resume', async () => {
  // Arrange
  const scratch = makePageScratch()
  const record = recordWith(scratch, '<!-- hud-only -->\n閉じていない\n')
  scratch.writeAt(path.join(record, 'pages/sections.tsv'), '1\t\n2\t\t目印 <!-- hud-only --> の話\n')
  // Act
  await resume(scratch)
  // Assert
  expect(listedPages(scratch).map(({ n, title }) => [n, title])).toEqual([
    [1, '一枚目'],
    [2, '目印 <!-- hud-only --> の話'],
  ])
  expect(htmlData(scratch, 2)['markdown']).toBe(STAND_IN)
})

// Value: protects=dw go comes back however the Record's index is; fails_when=dw waits for the other end of the pipe: the test
//   then ends at its time limit
test('on resume a pipe where sections.tsv goes is never read: the pages come back and dw says their sections did not', async () => {
  // Arrange
  const scratch = makePageScratch()
  const file = path.join(recordWith(scratch, '# 二枚目\n'), 'pages/sections.tsv')
  rmSync(file)
  spawnSync('/usr/bin/mkfifo', [file])
  // Act
  const { stderr } = await resume(scratch)
  // Assert
  expect(numbers(scratch)).toEqual([1, 2])
  expect(said({ output: stderr })).toBe(
    `dw: resume: ${file} is not a plain file or cannot be read: the pages come back without their sections and given titles\n`,
  )
})

// Value: protects=what the reader had marked as read comes back with the pages, under the sections and titles of the Record
//   fails_when=a resume starts the progress over, or files each page under no section
//   why_new=the test beside it looks at the numbers alone; no_claim=what the HUD draws of it
test('a resumed panel has the sections, the given titles and the progress of its Record', async () => {
  // Arrange
  const scratch = makePageScratch()
  const record = recordWith(scratch, '# 二枚目\n')
  scratch.writeAt(path.join(record, 'pages/sections.tsv'), '1\t準備\n2\t調べる\t別の題\n')
  scratch.writeAt(path.join(record, 'progress.json'), '{"pages":{"1":[1,2]}}')
  // Act
  await resume(scratch)
  // Assert
  expect(listedPages(scratch)).toEqual([
    { n: 1, title: '一枚目', step: '準備', file: 'pages/001.html' },
    { n: 2, title: '別の題', step: '調べる', file: 'pages/002.html' },
  ])
  expect(scratch.read('explain/progress.json')).toBe('{"pages":{"1":[1,2]}}')
})

// Value: protects=a page of the Record that nobody can read keeps its number too
//   fails_when=the resume ends in the middle, with the walkthrough before it gone, or shows an empty page as if it were whole
//   why_new=the TypeScript dw copies the page itself; no_claim=how a page gets such permissions
test('on resume a page that cannot be read shows a stand-in under its number', async () => {
  // Arrange
  const scratch = makePageScratch()
  const file = path.join(recordWith(scratch, '# 二枚目\n'), 'pages/02-二枚目.md')
  chmodSync(file, 0o000)
  onTestFinished(() => chmodSync(file, 0o644))
  // Act
  const { stderr } = await resume(scratch)
  // Assert
  expect([numbers(scratch), htmlData(scratch, 2)['markdown']]).toEqual([[1, 2], STAND_IN])
  expect(stderr).toContain('dw: resume: page 2 shows a stand-in until its markers are fixed')
  expect(existsSync(scratch.at('bridge/owner'))).toBe(true)
})
