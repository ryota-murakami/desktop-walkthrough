import { chmodSync, existsSync, lstatSync, readdirSync, readFileSync, rmSync, symlinkSync } from 'node:fs'
import path from 'node:path'

import { expect, test } from 'vitest'

import { namesIn, twoPageRecord } from '../testing/panel.ts'
import { makeHandoutScratch, seenInput } from './testing.ts'

/*
 * dw explain --clear and the Handout (eng D8): the cleared pages stay in the Record, and out of the next Handout.
 */

// Value: protects=eng D8: a Handout holds the pages since the last clear, and the ones before stay in the Record
//   fails_when=the pages in the archive are exported too, or their sections stay for the new ones
test("the record's pages move to pages/cleared-<time>/: the Handout holds only the page shown since", async () => {
  // Arrange
  const scratch = makeHandoutScratch()
  const record = twoPageRecord(scratch, 'cleared')
  // Act
  const { status } = await scratch.dw('explain', '--clear')
  const sections = readFileSync(path.join(record, 'pages/sections.tsv'), 'utf8')
  scratch.writeAt(path.join(record, 'pages/01-新しい.md'), '# 新しい 1 ページ目\n')
  await scratch.dw('handout', 'cleared')
  // Assert
  const [archive = ''] = namesIn(path.join(record, 'pages')).filter((name) => name.startsWith('cleared-'))
  expect(status).toBe(0)
  expect(sections).toBe('')
  expect(readdirSync(path.join(record, 'pages', archive)).filter((name) => name.endsWith('.md'))).toEqual([
    '01-一枚目.md',
    '02-二枚目.md',
  ])
  expect(seenInput(scratch)?.pages.map(({ markdown }) => markdown)).toEqual(['# 新しい 1 ページ目\n'])
})

// Value: protects=files that links in a Record lead to, and a page that is in the panel alone
//   fails_when=the clear empties the target of a link, stops for a line of the journal, or drops the panel's own page
test("a clear never writes through a linked sections.tsv or handbook.md, stands when the journal is read-only, and keeps the panel's sources", async () => {
  // Arrange
  const scratch = makeHandoutScratch()
  const record = twoPageRecord(scratch, 'cleared-linked')
  const [index, handbook] = [path.join(record, 'pages/sections.tsv'), path.join(record, 'handbook.md')]
  const indexTarget = scratch.writeAt(path.join(scratch.folder, 'linked-target.tsv'), 'kept\n')
  const handbookTarget = scratch.writeAt(path.join(scratch.folder, 'linked-handbook.md'), 'kept\n')
  rmSync(index)
  symlinkSync(indexTarget, index)
  symlinkSync(handbookTarget, handbook)
  chmodSync(path.join(record, 'journal.md'), 0o444)
  scratch.write('explain/pages/007.md', '# 記録できなかった 1 枚\n')
  // Act
  const { status, output } = await scratch.dw('explain', '--clear')
  // Assert
  expect(status).toBe(0)
  expect(output).toContain('the journal could not be written')
  expect([readFileSync(indexTarget, 'utf8'), readFileSync(handbookTarget, 'utf8')]).toEqual([
    'kept\n',
    'kept\n',
  ])
  expect([index, handbook].map((file) => lstatSync(file).isSymbolicLink())).toEqual([false, false])
  const kept = readdirSync(scratch.at('explain/cleared'), { recursive: true, encoding: 'utf8' })
  expect(kept.map((file) => path.basename(file))).toContain('007.md')
})

// Value: protects=a page that the Record never got is not deleted
//   fails_when=the clear goes on though it could keep the panel's pages nowhere; seam=a file where the folder should be
test('a panel folder that cannot be kept aside stays where it is, and the clear says so', async () => {
  // Arrange
  const scratch = makeHandoutScratch()
  twoPageRecord(scratch, 'cleared-blocked')
  scratch.write('explain/pages/008.md', '# 記録できなかった 1 枚\n')
  scratch.write('explain/cleared', 'not a folder\n')
  // Act
  const { status, output } = await scratch.dw('explain', '--clear')
  // Assert
  expect(status).not.toBe(0)
  expect(output).toContain("the panel's pages could not be kept aside")
  expect(existsSync(scratch.at('explain/pages/008.md'))).toBe(true)
})
