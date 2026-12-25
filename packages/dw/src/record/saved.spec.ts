import { readFileSync } from 'node:fs'
import path from 'node:path'

import { expect, test, vi } from 'vitest'

import { makePageScratch, namesIn, twoPageRecord } from '../testing/panel.ts'

/** What an editor does right after the clear has taken page 1 out of pages/. */
const editor = vi.hoisted(() => ({ save: undefined as ((file: string) => void) | undefined }))

vi.mock('node:fs', async (original) => {
  const fs = await original<typeof import('node:fs')>()
  return {
    ...fs,
    renameSync: (from: string, to: string): void => {
      fs.renameSync(from, to)
      if (path.basename(to).startsWith('.1.clearing.')) editor.save?.(from)
    },
  }
})

const { clearRecord } = await import('./clear.ts')
const { appendFileSync, writeFileSync } = await import('node:fs')

// Why: the newest save stays in pages/, and the one before it goes into the archive beside the copy
//   seam=the first save comes as page 2 is copied, the second right after the rename that takes page 1 out
test('a page saved twice while the clear archives it keeps every save: the newest in pages/, the one before it in the archive', async () => {
  // Arrange
  const scratch = makePageScratch()
  const pages = path.join(twoPageRecord(scratch), 'pages')
  const { dw } = scratch.call()
  const run: typeof dw.run = (program, args, options) => {
    if (args.some((arg) => arg.includes('02-二枚目.md')))
      appendFileSync(path.join(pages, '01-一枚目.md'), '後から保存した行\n')
    return dw.run(program, args, options)
  }
  editor.save = (file) => writeFileSync(file, '# さらに新しい保存\n')
  // Act
  const cleared = await clearRecord({ ...dw, run })
  // Assert
  const [archive = ''] = namesIn(pages).filter((name) => name.startsWith('cleared-'))
  const text = (...names: string[]): string => readFileSync(path.join(pages, ...names), 'utf8')
  expect(cleared).toBe('part')
  expect(text('01-一枚目.md')).toBe('# さらに新しい保存\n')
  expect(text(archive, '01-一枚目.md')).toBe('# 一枚目\n\n本文 1\n')
  expect(text(archive, '01-一枚目.saved-later.md')).toBe('# 一枚目\n\n本文 1\n後から保存した行\n')
  expect(namesIn(pages)).toEqual(['01-一枚目.md', archive, 'sections.tsv'])
})
