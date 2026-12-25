import { execFileSync } from 'node:child_process'
import {
  appendFileSync,
  chmodSync,
  existsSync,
  mkdirSync,
  readFileSync,
  renameSync,
  rmSync,
  symlinkSync,
} from 'node:fs'
import path from 'node:path'

import { expect, onTestFinished, test } from 'vitest'

import {
  listedPages,
  makePageScratch,
  namesIn,
  said,
  savePageAgain,
  twoPageRecord,
} from '../testing/panel.ts'
import { eventually, type Scratch } from '../testing/scratch.ts'
import { clearRecord } from './clear.ts'

const archives = (pages: string): string[] => namesIn(pages).filter((name) => name.startsWith('cleared-'))

const textOf = (...parts: string[]): string => readFileSync(path.join(...parts), 'utf8')

const lockFile = (file: string): void => void execFileSync('/usr/bin/chflags', ['uchg', file])

// Value: protects=a cleared Record: a page that an ended dw had set aside is archived with the others
//   fails_when=the clear archives the listed pages and leaves the hidden one, which the next save puts back as a page of the
//   cleared Record; no_claim=the panel's side of the clear
test('a clear archives a page that an ended dw had moved aside, and the next save brings none back', async () => {
  // Arrange
  const scratch = makePageScratch()
  const pages = path.join(twoPageRecord(scratch), 'pages')
  renameSync(path.join(pages, '02-二枚目.md'), path.join(pages, '.02.aside.99999.0'))
  // Act
  const cleared = await scratch.dw('explain', '--clear')
  const saved = await savePageAgain(scratch, 1, '# 新しい一枚目\n')
  // Assert
  expect([cleared.status, saved.status]).toEqual([0, 0])
  const [archive = ''] = archives(pages)
  expect(namesIn(pages)).toEqual(['01-新しい一枚目.md', archive, 'sections.tsv'])
  expect(namesIn(path.join(pages, archive))).toEqual(['01-一枚目.md', '02-二枚目.md', 'sections.tsv'])
})

// Value: protects=issue 206: a page set aside that cannot be put back is said by every command that sweeps the Record: the
//   save names it and goes on, and the clear names it and removes nothing
//   fails_when=either passes over it: the clear then archives the Record without that page
//   seam=the page set aside locked (chflags uchg); no_claim=how it becomes so
test("a page set aside that cannot be put back is named by dw explain's save, which goes on, and by dw explain --clear, which removes nothing", async () => {
  // Arrange
  const scratch = makePageScratch()
  const pages = path.join(twoPageRecord(scratch), 'pages')
  const aside = path.join(pages, '.02.aside.4242.0')
  renameSync(path.join(pages, '02-二枚目.md'), aside)
  lockFile(aside)
  // Act
  const saved = await savePageAgain(scratch, 3, '# 三枚目\n')
  const cleared = await scratch.dw('explain', '--clear')
  // Assert
  const left = `${pages} holds a page a dw set aside (.02.aside.4242.0) that could not be put back under its number`
  expect([saved.status, said({ output: saved.stderr })]).toEqual([
    0,
    `dw: ${left}: rename it to NN-<title>.md, or dw go cannot take up the Record\n`,
  ])
  expect([cleared.status, cleared.output]).toEqual([
    1,
    `dw: explain --clear: ${left}: rename it to NN-<title>.md, then clear again; nothing was removed\n` +
      'dw: explain --clear: nothing was removed: the panel and the record keep every page\n',
  ])
  expect(namesIn(pages)).toEqual(['.02.aside.4242.0', '01-一枚目.md', '03-三枚目.md', 'sections.tsv'])
})

test('a pages/ that is a link to another Record is refused by saves and clears, the other Record untouched', async () => {
  // Arrange
  const scratch = makePageScratch()
  const other = path.join(twoPageRecord(scratch, 'link-target', false), 'pages')
  const record = scratch.record('linked-writer')
  rmSync(path.join(record, 'pages'), { recursive: true })
  symlinkSync(other, path.join(record, 'pages'))
  // Act
  const saved = await savePageAgain(scratch, 1, '# 上書き\n')
  const cleared = await scratch.dw('explain', '--clear')
  // Assert
  const refused = `dw: ${record}/pages is a symbolic link: put the record's own pages folder in its place; nothing was changed\n`
  expect([saved.status, said({ output: saved.stderr })]).toEqual([1, refused])
  expect([cleared.status, cleared.stderr]).toEqual([
    1,
    `${refused}dw: explain --clear: nothing was removed: the panel and the record keep every page\n`,
  ])
  expect(namesIn(other)).toEqual(['01-一枚目.md', '02-二枚目.md', 'sections.tsv'])
  expect(textOf(other, '01-一枚目.md')).toBe('# 一枚目\n\n本文 1\n')
})

// Why: the archive could not keep such an entry. Its name is a page's title, which nothing has scanned: it is never said
test('a clear stops, nothing removed, when a page file has a line break in its name or is a link whose file is gone, said by number', async () => {
  // Arrange
  const scratch = makePageScratch()
  const pages = path.join(twoPageRecord(scratch), 'pages')
  const broken = scratch.writeAt(path.join(pages, '03-古い\n題.md'), '# 古い\n')
  // Act
  const withBreak = await scratch.dw('explain', '--clear')
  rmSync(broken)
  symlinkSync(path.join(scratch.folder, 'no-such-page.md'), path.join(pages, '03-消えた.md'))
  const withLink = await scratch.dw('explain', '--clear')
  // Assert
  const refusal = (what: string): string =>
    `dw: explain --clear: page 3 in pages/ is ${what}: rename or remove it, then clear again; nothing was removed\n` +
    'dw: explain --clear: nothing was removed: the panel and the record keep every page\n'
  expect([withBreak.status, withBreak.output]).toEqual([1, refusal('a file with a line break in its name')])
  expect([withLink.status, withLink.output]).toEqual([1, refusal('a link whose file is gone')])
  expect(namesIn(pages)).toEqual(['01-一枚目.md', '02-二枚目.md', '03-消えた.md', 'sections.tsv'])
})

// Value: protects=the look at the entries is made again with the lock held, where the list to archive is taken
//   seam=another writer holds the Record's lock; the link comes while the clear waits for it
test("an entry that is no page file, put there while a clear waits for the record's lock, stops it: nothing removed", async () => {
  // Arrange
  const scratch = makePageScratch()
  const pages = path.join(twoPageRecord(scratch), 'pages')
  const release = scratch.hold(path.relative(scratch.state, path.join(pages, '.dw-lock')))
  const clearing = scratch.start(['explain', '--clear'])
  await eventually(() => existsSync(scratch.at(`explain/index.json.part.${clearing.pid}`)))
  // Past its first look, which comes right after that file
  await new Promise((go) => setTimeout(go, 300))
  // Act
  symlinkSync(path.join(scratch.folder, 'no-such-page.md'), path.join(pages, '03-後から.md'))
  release()
  const { status, stderr } = await clearing.done
  // Assert
  expect(status).toBe(1)
  expect(stderr).toContain('page 3 in pages/ is a link whose file is gone')
  expect(namesIn(pages)).toEqual(['01-一枚目.md', '02-二枚目.md', '03-後から.md', 'sections.tsv'])
})

test("an entry numbered 0 or past nine digits is no page entry; a folder under a page's name is one, said as page 7", async () => {
  // Arrange
  const scratch = makePageScratch()
  const pages = path.join(scratch.record(), 'pages')
  for (const name of ['0-零.md', '0000000001-長い.md']) {
    symlinkSync(path.join(scratch.folder, 'no-such-page.md'), path.join(pages, name))
  }
  // Act
  const none = await scratch.dw('explain', '--clear')
  mkdirSync(path.join(pages, '07-フォルダ.md'))
  const folder = await scratch.dw('explain', '--clear')
  // Assert
  expect([none.status, none.output]).toEqual([0, 'explainer: every page removed\n'])
  expect(folder.status).toBe(1)
  expect(folder.stderr).toContain('page 7 in pages/ is a folder: rename or remove it')
})

test('a sections.tsv made private stays private when a save rewrites it and when a clear empties it', async () => {
  // Arrange
  const scratch = makePageScratch()
  const pages = path.join(twoPageRecord(scratch), 'pages')
  const sections = path.join(pages, 'sections.tsv')
  execFileSync('/bin/chmod', ['600', sections])
  const mode = (): string => execFileSync('/usr/bin/stat', ['-f', '%Lp', sections], { encoding: 'utf8' })
  // Act
  const saved = await savePageAgain(scratch, 1, '# 一枚目\n')
  const afterSave = mode()
  const cleared = await scratch.dw('explain', '--clear')
  // Assert
  expect([saved.status, afterSave]).toEqual([0, '600\n'])
  expect([cleared.status, mode()]).toEqual([0, '600\n'])
  expect(textOf(sections)).toBe('')
})

test('dw explain --clear on a record without pages makes no archive and leaves its sections', async () => {
  // Arrange
  const scratch = makePageScratch()
  const pages = path.join(scratch.record(), 'pages')
  scratch.writeAt(path.join(pages, 'sections.tsv'), '1\t章\n')
  // Act
  const { status } = await scratch.dw('explain', '--clear')
  // Assert
  expect(status).toBe(0)
  expect(namesIn(pages)).toEqual(['sections.tsv'])
  expect(textOf(pages, 'sections.tsv')).toBe('1\t章\n')
})

// Value: protects=a clear never takes pages from under another dw that changes the Record: without its lock it fails before
//   it removes anything
//   fails_when=the clear empties the panel, or archives or removes the Record's pages, without the Record's lock (issue 173)
//   no_claim=a clear that waits longer than a second
test("dw explain --clear while another dw holds the Record's lock fails and leaves every page, the panel's and the Record's, as it was", async () => {
  // Arrange
  const scratch = makePageScratch()
  const pages = path.join(twoPageRecord(scratch), 'pages')
  await savePageAgain(scratch, 1, '# 一枚目\n\n表示中\n')
  const release = scratch.hold(path.relative(scratch.state, path.join(pages, '.dw-lock')))
  const before = [listedPages(scratch), namesIn(scratch.at('explain/pages')), namesIn(pages)]
  // Act
  const { status } = await scratch.start(['explain', '--clear'], { env: { DW_LOCK_WAIT: '1' } }).done
  release()
  // Assert
  expect(status).toBe(1)
  expect([listedPages(scratch), namesIn(scratch.at('explain/pages')), namesIn(pages)]).toEqual(before)
  expect(archives(pages)).toEqual([])
})

// Value: protects=the archive of a clear is its own; fails_when=the second copies its pages over the first one's
//   seam=a clock that stands still
test('two clears within one second keep two archives: neither overwrites the other', async () => {
  // Arrange
  const scratch = makePageScratch()
  const pages = path.join(scratch.record(), 'pages')
  const { dw } = scratch.call({ now: () => new Date(2026, 10, 28, 1, 0, 0).getTime() })
  // Act
  scratch.writeAt(path.join(pages, '01-a.md'), '一回目\n')
  const first = await clearRecord(dw)
  scratch.writeAt(path.join(pages, '01-a.md'), '二回目\n')
  const second = await clearRecord(dw)
  // Assert
  expect([first, second]).toEqual(['cleared', 'cleared'])
  expect(archives(pages)).toEqual(['cleared-20261128-010000', 'cleared-20261128-010000-1'])
  expect(textOf(pages, 'cleared-20261128-010000/01-a.md')).toBe('一回目\n')
  expect(textOf(pages, 'cleared-20261128-010000-1/01-a.md')).toBe('二回目\n')
})

/** A Record of two pages whose page 1 the panel shows. */
async function shownAndRecorded(): Promise<{ scratch: Scratch; pages: string }> {
  const scratch = makePageScratch()
  const pages = path.join(twoPageRecord(scratch), 'pages')
  await savePageAgain(scratch, 1, '# 一枚目\n\n表示中\n')
  return { scratch, pages }
}

/** Takes the write permission of a folder away until the test ends. */
function refuseWrites(folder: string): () => void {
  const allow = (): void => chmodSync(folder, 0o755)
  chmodSync(folder, 0o555)
  onTestFinished(allow)
  return allow
}

const unlockFile = (file: string): void => void execFileSync('/usr/bin/chflags', ['nouchg', file])

test('a clear whose archive cannot be made keeps every page in the panel and in the record', async () => {
  // Arrange
  const { scratch, pages } = await shownAndRecorded()
  refuseWrites(pages)
  // Act
  const { status, stderr } = await scratch.dw('explain', '--clear')
  // Assert
  expect([status, stderr]).toEqual([
    1,
    `dw: explain --clear: no archive folder could be made in ${pages}: nothing was removed\n` +
      'dw: explain --clear: nothing was removed: the panel and the record keep every page\n',
  ])
  expect(listedPages(scratch)).toHaveLength(2)
  expect(namesIn(scratch.at('explain/pages'))).toContain('001.md')
  expect(namesIn(pages)).toEqual(['01-一枚目.md', '02-二枚目.md', 'sections.tsv'])
})

/** Clears the Record as an editor saves page 1, right before or after the copy of page COPIED into the archive. */
async function clearedDuringSave(
  when: 'before' | 'after',
  copied: string,
): Promise<{ cleared: string; pages: string; printed: string }> {
  const scratch = makePageScratch()
  const pages = path.join(twoPageRecord(scratch), 'pages')
  const { dw, printed } = scratch.call()
  const save = (): void => appendFileSync(path.join(pages, '01-一枚目.md'), '後から保存した行\n')
  const run: typeof dw.run = async (program, args, options) => {
    const isIt = program === '/bin/cp' && args.some((arg) => arg.includes(copied))
    if (isIt && when === 'before') save()
    const result = await dw.run(program, args, options)
    if (isIt && when === 'after') save()
    return result
  }
  const cleared = await clearRecord({ ...dw, run })
  return { cleared, pages, printed: printed() }
}

// Why: the copy is not the page any more
test('a page saved between its copy to the archive and the check of the copy stops the clear: nothing is removed', async () => {
  // Act
  const { cleared, pages, printed } = await clearedDuringSave('after', '01-一枚目.md')
  // Assert
  expect([cleared, printed]).toEqual([
    'nothing',
    'dw: explain --clear: page 1 could not be copied to the archive: nothing was removed\n',
  ])
  expect(namesIn(pages)).toEqual(['01-一枚目.md', '02-二枚目.md', 'sections.tsv'])
  expect(textOf(pages, '01-一枚目.md')).toBe('# 一枚目\n\n本文 1\n後から保存した行\n')
  expect(textOf(pages, 'sections.tsv')).toBe('1\t\n2\t\n')
})

// Why: no save is lost; seam=the save comes as page 2 is copied, once the copy of page 1 was found whole
test('a page saved again while the clear archives it stays in pages/ with its row: the archive holds it as it was copied', async () => {
  // Act
  const { cleared, pages, printed } = await clearedDuringSave('before', '02-二枚目.md')
  // Assert
  const [archive = ''] = archives(pages)
  expect(cleared).toBe('part')
  expect(printed).toContain('page(s) 1 could not be removed from pages/, or were saved again meanwhile')
  expect(namesIn(pages)).toEqual(['01-一枚目.md', archive, 'sections.tsv'])
  expect(textOf(pages, '01-一枚目.md')).toBe('# 一枚目\n\n本文 1\n後から保存した行\n')
  expect(textOf(pages, 'sections.tsv')).toBe('1\t\n')
  expect(namesIn(path.join(pages, archive))).toEqual(['01-一枚目.md', '02-二枚目.md', 'sections.tsv'])
  expect(textOf(pages, archive, '01-一枚目.md')).toBe('# 一枚目\n\n本文 1\n')
})

test("a clear that cannot empty the record's sections.tsv says so and keeps the panel; clearing again clears it", async () => {
  // Arrange
  const { scratch, pages } = await shownAndRecorded()
  const sections = path.join(pages, 'sections.tsv')
  lockFile(sections)
  // Act
  const first = await scratch.dw('explain', '--clear')
  const kept = listedPages(scratch).length
  unlockFile(sections)
  // The archive's copy has the flag too
  execFileSync('/usr/bin/chflags', ['-R', 'nouchg', pages])
  const again = await scratch.dw('explain', '--clear')
  // Assert
  expect(first.status).toBe(1)
  expect(first.stderr).toMatch(
    /the pages are in pages\/cleared-[-0-9]*\/, but sections\.tsv could not be emptied \(check its permissions\)/,
  )
  expect(first.stderr).toContain('dw: explain --clear: only part of the record was cleared (see above)')
  expect(kept).toBe(2)
  expect([again.status, again.stdout]).toEqual([0, 'explainer: every page removed\n'])
  expect(listedPages(scratch)).toEqual([])
  expect(namesIn(pages)).not.toContain('01-一枚目.md')
})

test("a clear that cannot replace the panel's index puts the panel's pages back and says the panel keeps them", async () => {
  // Arrange
  const { scratch } = await shownAndRecorded()
  lockFile(scratch.at('explain/index.json'))
  // Act
  const { status, stderr } = await scratch.dw('explain', '--clear')
  // Assert
  expect(status).toBe(1)
  expect(stderr).toContain(
    `the panel's index (${scratch.at('explain/index.json')}) could not be replaced (check its permissions): the panel keeps every page`,
  )
  expect(listedPages(scratch)).toHaveLength(2)
  expect(namesIn(scratch.at('explain/pages'))).toContain('001.md')
  expect(namesIn(scratch.at('explain')).filter((name) => name.includes('.part'))).toEqual([])
  expect(namesIn(scratch.at('explain/cleared'))).toEqual([])
})

test('a clear replaces a panel index that is only read-only: the panel lists no page afterwards', async () => {
  // Arrange
  const { scratch } = await shownAndRecorded()
  chmodSync(scratch.at('explain/index.json'), 0o444)
  // Act
  const { status, stdout } = await scratch.dw('explain', '--clear')
  // Assert
  expect([status, stdout]).toEqual([0, 'explainer: every page removed\n'])
  expect(listedPages(scratch)).toEqual([])
  expect(existsSync(scratch.at('explain/pages'))).toBe(false)
})

test("a clear that cannot stage the panel's empty index removes nothing: the panel and the record keep the page", async () => {
  // Arrange
  const { scratch, pages } = await shownAndRecorded()
  refuseWrites(scratch.at('explain'))
  // Act
  const { status, stderr } = await scratch.dw('explain', '--clear')
  // Assert
  expect(status).toBe(1)
  expect(stderr).toContain("nothing was removed: the panel's index could not be written")
  expect(listedPages(scratch)).toHaveLength(2)
  expect(namesIn(scratch.at('explain/pages'))).toContain('001.md')
  expect(namesIn(pages)).toEqual(['01-一枚目.md', '02-二枚目.md', 'sections.tsv'])
})

test('a clear whose archive cannot hold every page removes nothing, in the record or the panel', async () => {
  // Arrange
  const { scratch, pages } = await shownAndRecorded()
  chmodSync(path.join(pages, '02-二枚目.md'), 0o000)
  // Act
  const { status, stderr } = await scratch.dw('explain', '--clear')
  // Assert
  expect(status).toBe(1)
  expect(stderr).toContain(
    'dw: explain --clear: page 2 could not be copied to the archive: nothing was removed\n',
  )
  expect(namesIn(pages)).toEqual(['01-一枚目.md', '02-二枚目.md', 'sections.tsv'])
  expect(namesIn(scratch.at('explain/pages'))).toContain('001.md')
})

test('a page a clear cannot remove keeps its row in sections.tsv, the clear says only part was cleared, and the panel is left as it was', async () => {
  // Arrange
  const { scratch, pages } = await shownAndRecorded()
  scratch.writeAt(path.join(pages, 'sections.tsv'), '1\t準備\n2\t確認\n')
  lockFile(path.join(pages, '02-二枚目.md'))
  // Act
  const { status, stderr } = await scratch.dw('explain', '--clear')
  // Assert
  expect(status).toBe(1)
  expect(stderr).toContain('page(s) 2 could not be removed from pages/')
  expect(stderr).toContain('only part of the record was cleared')
  expect(stderr).not.toContain('nothing was removed')
  expect(namesIn(pages)).toEqual(['02-二枚目.md', ...archives(pages), 'sections.tsv'])
  expect(textOf(pages, 'sections.tsv')).toBe('2\t確認\n')
  expect(namesIn(scratch.at('explain/pages'))).toContain('001.md')
})
