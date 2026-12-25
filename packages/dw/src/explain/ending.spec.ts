import { readFileSync } from 'node:fs'
import path from 'node:path'

import { expect, test, vi } from 'vitest'

import { listedPages, makePageScratch, namesIn, showThreePages, twoPageRecord } from '../testing/panel.ts'

/** What happens right after the file at `after` has been read: the disk of another process, which goes on between two looks. */
const meanwhile = vi.hoisted(() => ({
  after: [] as string[],
  opened: undefined as number | undefined,
  act: () => {},
}))

vi.mock('node:fs', async (original) => {
  const fs = await original<typeof import('node:fs')>()
  return {
    ...fs,
    openSync: (...args: Parameters<typeof fs.openSync>): number => {
      const file = fs.openSync(...args)
      if (meanwhile.after.includes(String(args[0]))) meanwhile.opened = file
      return file
    },
    closeSync: (file: number): void => {
      fs.closeSync(file)
      if (file !== meanwhile.opened) return
      meanwhile.opened = undefined
      meanwhile.after = []
      meanwhile.act()
    },
  }
})

const { showPage } = await import('./show.ts')
const { contained } = await import('../exit.ts')
const { rmSync } = await import('node:fs')

// Value: protects=issue 214: a page whose walkthrough ends while dw explain holds the explainer's lock is refused, or saved,
//   never shown and left out of the Record
//   fails_when=dw explain looks at the panel's mark, dw end then removes the mark and record_dir, and dw explain reads no
//   Record: the page is in the panel alone, and the next dw go drops it
//   seam=dw end's two removals, right after the first of the two files is read; no_claim=how often an end meets a page
test('a page whose walkthrough ends while dw explain looks at it is refused, not shown and left out of the Record', async () => {
  // Arrange
  const scratch = makePageScratch()
  const record = twoPageRecord(scratch)
  showThreePages(scratch)
  scratch.write('explain/.walkthrough', 'gen-old\n')
  scratch.write('bridge/watch.gen', 'gen-old\n')
  const source = scratch.writeAt(path.join(scratch.folder, 'last.md'), '# 終わりのページ\n')
  const { dw, printed } = scratch.call()
  dw.call.panelAtBegin = 'gen-old|gen-old|'
  const run: typeof dw.run = async (program, args, options) => {
    // Its last fetch of a library: the looks come next, with the explainer's lock held
    if (args.includes('-o')) meanwhile.after = [scratch.at('record_dir'), scratch.at('explain/.walkthrough')]
    return dw.run(program, args, options)
  }
  meanwhile.act = () => {
    rmSync(scratch.at('explain/.walkthrough'))
    rmSync(scratch.at('record_dir'))
  }
  // Act
  const status = await contained(async () => (await showPage({ ...dw, run }, { source })).status, dw.err)
  // Assert
  expect(status).toBe(1)
  expect(printed()).toContain(
    "dw: the panel's walkthrough ended, or another one started, while this command waited: nothing changed\n",
  )
  expect(listedPages(scratch)).toHaveLength(3)
  expect(namesIn(path.join(record, 'pages'))).toEqual(['01-一枚目.md', '02-二枚目.md', 'sections.tsv'])
  expect(readFileSync(path.join(record, 'journal.md'), 'utf8')).toBe('# 記録：demo\n')
})
