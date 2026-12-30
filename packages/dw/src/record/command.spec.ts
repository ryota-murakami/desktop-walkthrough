import { execFileSync } from 'node:child_process'
import { chmodSync, existsSync, mkdirSync, readFileSync, rmSync } from 'node:fs'
import path from 'node:path'

import { expect, onTestFinished, test } from 'vitest'

import {
  drawPages,
  listedPages,
  makePageScratch,
  namesIn,
  pauseAt,
  said,
  savePageAgain,
  twoPageRecord,
} from '../testing/panel.ts'
import type { Outcome, Scratch } from '../testing/scratch.ts'

/** One entry of the panel's index, as these tests write it. */
type Entry = Record<string, unknown>

const textOf = (...parts: string[]): string => readFileSync(path.join(...parts), 'utf8')

const pagesOf = (scratch: Scratch, record: string): string[] =>
  namesIn(path.join(scratch.records, record, 'pages'))

function writeIndex(scratch: Scratch, entries: Entry[]): void {
  scratch.write('explain/index.json', JSON.stringify({ current: entries.length, pages: entries }))
}

/** A panel that shows two pages, and a walkthrough that is kept in no Record. */
function twoPagesShown(): Scratch {
  const scratch = makePageScratch()
  scratch.write('explain/pages/001.md', '# 一枚目\n')
  scratch.write('explain/pages/002.md', '# 二枚目\n')
  writeIndex(scratch, [
    { n: 1, title: '一枚目', step: '', file: 'pages/001.html' },
    { n: 2, title: '二枚目', step: '', file: 'pages/002.html' },
  ])
  return scratch
}

/** `chflags uchg`, taken back by the function it gives. */
function lockFile(file: string): () => void {
  execFileSync('/usr/bin/chflags', ['uchg', file])
  return () => void execFileSync('/usr/bin/chflags', ['nouchg', file])
}

test('dw record says which pages shown so far it could not save, and fails', async () => {
  // Arrange
  const scratch = twoPagesShown()
  scratch.hold(path.relative(scratch.state, path.join(scratch.records, 'backfill/pages/.dw-lock')))
  // Act
  const { status, output } = await scratch.start(['record', 'backfill'], { env: { DW_LOCK_WAIT: '0' } }).done
  // Assert
  expect(status).toBe(1)
  expect(output).toContain(`recording: ${scratch.records}/backfill\n`)
  expect(output).toContain(
    "dw record: page(s) 1 2 of the panel could not be saved in the record yet (see above): run dw record 'backfill' again to save them\n",
  )
})

test('dw record again saves the pages it could not save before', async () => {
  // Arrange
  const scratch = twoPagesShown()
  const release = scratch.hold(
    path.relative(scratch.state, path.join(scratch.records, 'backfill/pages/.dw-lock')),
  )
  await scratch.start(['record', 'backfill'], { env: { DW_LOCK_WAIT: '0' } }).done
  release()
  // Act
  const { status } = await scratch.dw('record', 'backfill')
  // Assert
  expect(status).toBe(0)
  expect(pagesOf(scratch, 'backfill')).toEqual(['01-一枚目.md', '02-二枚目.md', 'sections.tsv'])
})

/** A Record of the two pages shown, whose index is locked while the panel shows a third page with a given title. */
async function thirdPageBesideLockedIndex(): Promise<{ scratch: Scratch; unlock: () => void }> {
  const scratch = twoPagesShown()
  await scratch.dw('record', 'backfill')
  scratch.write('explain/pages/003.md', '# 三枚目\n')
  writeIndex(scratch, [
    ...listedPages(scratch),
    { n: 3, title: '三枚目の題', step: '後半', file: 'pages/003.html' },
  ])
  return { scratch, unlock: lockFile(path.join(scratch.records, 'backfill/pages/sections.tsv')) }
}

// Why: left without its row, the page would be skipped by the next dw record
test('a page whose row in sections.tsv cannot be saved is not kept without it: the record stays as it was', async () => {
  // Arrange
  const { scratch } = await thirdPageBesideLockedIndex()
  // Act
  const { status, stderr } = await scratch.dw('record', 'backfill')
  // Assert
  expect(status).toBe(1)
  expect(stderr).toContain("dw: page 3: its row in the record's sections.tsv could not be saved")
  expect(stderr).toContain('page(s) 3 of the panel could not be saved')
  expect(pagesOf(scratch, 'backfill')).toEqual(['01-一枚目.md', '02-二枚目.md', 'sections.tsv'])
})

test('a replaced page whose row cannot be saved keeps its earlier file and title', async () => {
  // Arrange
  const { scratch } = await thirdPageBesideLockedIndex()
  // Act
  const { status } = await savePageAgain(scratch, 1, '# 新しい題\n')
  // Assert
  expect(status).toBe(1)
  expect(pagesOf(scratch, 'backfill')).toEqual(['01-一枚目.md', '02-二枚目.md', 'sections.tsv'])
  expect(textOf(scratch.records, 'backfill/pages/01-一枚目.md')).toBe('# 一枚目\n')
})

test('dw record again saves that page with its section and the title it was given', async () => {
  // Arrange
  const { scratch, unlock } = await thirdPageBesideLockedIndex()
  await scratch.dw('record', 'backfill')
  unlock()
  // Act
  const { status } = await scratch.dw('record', 'backfill')
  // Assert
  expect(status).toBe(0)
  expect(pagesOf(scratch, 'backfill')).toContain('03-三枚目の題.md')
  expect(textOf(scratch.records, 'backfill/pages/sections.tsv')).toBe('1\t\n2\t\n3\t後半\t三枚目の題\n')
})

test("dw record keeps a page the record holds as 001-, edited there, and does not replace it with the panel's copy", async () => {
  // Arrange
  const scratch = twoPagesShown()
  await scratch.dw('record', 'backfill')
  const pages = path.join(scratch.records, 'backfill/pages')
  rmSync(path.join(pages, '01-一枚目.md'))
  scratch.writeAt(path.join(pages, '001-一枚目.md'), '# 一枚目（記録で直した）\n')
  // Act
  const { status } = await scratch.dw('record', 'backfill')
  // Assert
  expect(status).toBe(0)
  expect(pagesOf(scratch, 'backfill')).toEqual(['001-一枚目.md', '02-二枚目.md', 'sections.tsv'])
  expect(textOf(pages, '001-一枚目.md')).toBe('# 一枚目（記録で直した）\n')
})

test("dw record keeps a page whose file name has a line break, and does not replace it with the panel's copy", async () => {
  // Arrange: a page of a Record from before file names lost their line breaks
  const scratch = twoPagesShown()
  await scratch.dw('record', 'backfill')
  const pages = path.join(scratch.records, 'backfill/pages')
  rmSync(path.join(pages, '02-二枚目.md'))
  scratch.writeAt(path.join(pages, '02-古い\n題.md'), '# 二枚目（記録で直した）\n')
  // Act
  const { status } = await scratch.dw('record', 'backfill')
  // Assert
  expect(status).toBe(0)
  expect(pagesOf(scratch, 'backfill')).toEqual(['01-一枚目.md', '02-古い\n題.md', 'sections.tsv'])
  expect(textOf(pages, '02-古い\n題.md')).toBe('# 二枚目（記録で直した）\n')
})

test('dw record while another dw holds the panel names no record, renames none and leaves the pointer: it says so and fails', async () => {
  // Arrange
  const scratch = twoPagesShown()
  const running = scratch.record('running')
  scratch.hold('explain/.dw-lock')
  // Act
  const { status, output } = await scratch.start(['record', 'serial'], { env: { DW_LOCK_WAIT: '0' } }).done
  // Assert
  expect(status).toBe(1)
  expect(output).not.toContain('recording: ')
  expect(output).toContain('dw record: the record was not named or started (see above)')
  expect(namesIn(scratch.records)).toEqual(['running'])
  expect(scratch.read('record_dir')).toBe(running)
})

// Value: protects=issue 210: a line that says to run dw record again names the Record, not the first word of its name
//   seam=another dw holds bridge.lock, then the explainer's lock
test("dw record's line that says to run it again names the record as one shell word", async () => {
  // Arrange
  const named = async (lock: string): Promise<Outcome> => {
    const scratch = makePageScratch()
    scratch.hold(lock)
    const { done } = scratch.start(['record', 'Demo Walkthrough'], { env: { DW_LOCK_WAIT: '0' } })
    const outcome = await done
    expect(namesIn(scratch.records)).toEqual([])
    return outcome
  }
  // Act
  const refused = [await named('bridge/bridge.lock'), await named('explain/.dw-lock')]
  // Assert
  for (const { status, stderr } of refused) {
    expect(status).toBe(1)
    expect(stderr).toContain(
      "dw record: the record was not named or started (see above): run dw record 'Demo Walkthrough' again\n",
    )
  }
})

// Value: protects=the pages go into the Record that this command named; fails_when=each save reads the pointer again
//   seam=the pointer moves while the save of the first page waits for the Record's lock
test("dw record saves the panel's pages into the record it named, not the one the pointer moved to meanwhile", async () => {
  // Arrange
  const scratch = twoPagesShown()
  const elsewhere = path.join(scratch.records, 'elsewhere')
  mkdirSync(path.join(elsewhere, 'pages'), { recursive: true })
  const release = scratch.hold(
    path.relative(scratch.state, path.join(scratch.records, 'named-here/pages/.dw-lock')),
  )
  const naming = scratch.start(['record', 'named-here'])
  while (scratch.read('last_record') === undefined) await new Promise((go) => setTimeout(go, 10))
  // Act
  scratch.write('record_dir', elsewhere)
  release()
  const { status } = await naming.done
  // Assert
  expect(status).toBe(0)
  expect(pagesOf(scratch, 'named-here')).toEqual(['01-一枚目.md', '02-二枚目.md', 'sections.tsv'])
  expect(pagesOf(scratch, 'elsewhere')).toEqual([])
})

// Why: a Handout then still names it by its handout-only heading
test('dw record saves no title for a page the panel named 解説 N for want of a HUD heading', async () => {
  // Arrange
  const scratch = makePageScratch()
  scratch.write(
    'explain/pages/001.md',
    '<!-- handout-only -->\n# 配布用の題\n<!-- /handout-only -->\n\n本文\n',
  )
  writeIndex(scratch, [{ n: 1, title: '解説 1', step: '', file: 'pages/001.html' }])
  // Act
  const { status } = await scratch.dw('record', 'fallback-title')
  // Assert
  expect(status).toBe(0)
  expect(textOf(scratch.records, 'fallback-title/pages/sections.tsv')).toBe('1\t\n')
})

test('dw record saves a panel page whose title holds a tab or a line break, under a file name and a row without them', async () => {
  // Arrange
  const scratch = twoPagesShown()
  writeIndex(scratch, [
    { n: 1, title: '前\t後', step: '', file: 'pages/001.html' },
    { n: 2, title: '上\n下', step: '', file: 'pages/002.html' },
  ])
  // Act
  const { status } = await scratch.dw('record', 'odd-titles')
  // Assert
  expect(status).toBe(0)
  expect(pagesOf(scratch, 'odd-titles')).toEqual(['01-前-後.md', '02-上下.md', 'sections.tsv'])
  expect(textOf(scratch.records, 'odd-titles/pages/sections.tsv')).toBe('1\t\t前 後\n2\t\t上 下\n')
})

test('dw record says which panel page has no source left and fails; the pages it has are saved', async () => {
  // Arrange
  const scratch = twoPagesShown()
  writeIndex(scratch, [
    { n: 1, title: '一枚目', step: '', file: 'pages/001.html' },
    { n: 3, title: '三枚目', step: '', file: 'pages/003.html' },
  ])
  // Act
  const { status, stderr } = await scratch.dw('record', 'no-source')
  // Assert
  expect([status, stderr]).toEqual([
    1,
    `dw record: page(s) 3 of the panel have no source left in ${scratch.at('explain/pages')}, so the record does not hold them: show each again (dw explain <file> --page N), then run dw record 'no-source'\n`,
  ])
  expect(pagesOf(scratch, 'no-source')).toEqual(['01-一枚目.md', 'sections.tsv'])
})

test('dw record leaves out index entries without a page number, says how many, and saves the others', async () => {
  // Arrange: an index edited by hand
  const scratch = twoPagesShown()
  writeIndex(scratch, [
    { n: 1.5, title: '小数', step: '', file: 'pages/001.html' },
    { n: '二', title: '文字', step: '', file: 'pages/002.html' },
    { n: 2, title: '二枚目', step: '', file: 'pages/002.html' },
  ])
  // Act
  const { status, stderr } = await scratch.dw('record', 'index-numbers')
  // Assert
  expect([status, stderr]).toEqual([
    1,
    `dw record: 2 of the entries in the panel's index (${scratch.at('explain/index.json')}) carry no page number (a whole number from 1): they were not saved\n`,
  ])
  expect(pagesOf(scratch, 'index-numbers')).toEqual(['02-二枚目.md', 'sections.tsv'])
})

test("dw record saves an index entry without a title under the page's own heading, with no title given", async () => {
  // Arrange
  const scratch = twoPagesShown()
  writeIndex(scratch, [{ n: 1, step: '', file: 'pages/001.html' }])
  // Act
  const { status } = await scratch.dw('record', 'untitled-entry')
  // Assert
  expect(status).toBe(0)
  expect(pagesOf(scratch, 'untitled-entry')).toEqual(['01-一枚目.md', 'sections.tsv'])
  expect(textOf(scratch.records, 'untitled-entry/pages/sections.tsv')).toBe('1\t\n')
})

test("dw record says when the panel's index cannot be read, and fails", async () => {
  // Arrange
  const scratch = twoPagesShown()
  scratch.write('explain/index.json', '{"current":1,"pages":[{"n":1,')
  // Act
  const { status, output } = await scratch.dw('record', 'broken-index')
  // Assert
  expect(status).toBe(1)
  expect(output).toContain(`recording: ${scratch.records}/broken-index\n`)
  expect(output).toContain(
    `dw record: the panel's index (${scratch.at('explain/index.json')}) could not be read`,
  )
})

/**
 * A page that dw explain showed with a title and that its Record could not keep. Gives the command that dw's line names, as
 * the words after `dw explain`.
 */
async function shownButNotRecorded(): Promise<{ scratch: Scratch; record: string; said: string }> {
  const scratch = makePageScratch()
  drawPages(scratch)
  const record = twoPageRecord(scratch)
  const release = scratch.hold(path.relative(scratch.state, path.join(record, 'pages/.dw-lock')))
  const source = scratch.writeAt(path.join(scratch.folder, 'waiting.md'), '# 待つページ\n')
  const { done } = scratch.start(['explain', source, '--title', "it's"], { env: { DW_LOCK_WAIT: '1' } })
  const { status, stdout } = await done
  expect(status).toBe(1)
  release()
  return { scratch, record, said: stdout }
}

/** The arguments of that command, as a shell reads them. */
function retryOf(stdout: string): string[] {
  const words = /record it with: dw (.*)$/m.exec(stdout)?.[1] ?? ''
  return execFileSync('/bin/bash', ['-c', `printf '%s\\n' ${words}`], { encoding: 'utf8' })
    .trimEnd()
    .split('\n')
}

test('a page the record cannot keep is said, with the command that records that page into that record (its title kept)', async () => {
  // Act
  const { scratch, said: stdout } = await shownButNotRecorded()
  // Assert
  expect(stdout).toBe(
    `explainer: page 1 is shown, but the record could not keep it (see above): record it with: dw explain '${scratch.at('explain/pages/001.md')}' --page 1 --record 'demo' --title 'it'\\''s'\n`,
  )
})

const NOT_THIS_RECORD =
  "dw: --record: this page belongs to the record 'demo', which is not the one being recorded now: nothing changed\n"

// Why: it would save this page into the other Record, or the other walkthrough's page of that number
test('the retry for a record changes nothing once another record is the one being recorded', async () => {
  // Arrange
  const { scratch, record, said: stdout } = await shownButNotRecorded()
  scratch.record('took-over')
  // Act
  const outcome = await scratch.dw(...retryOf(stdout))
  // Assert
  expect([outcome.status, said(outcome)]).toEqual([1, NOT_THIS_RECORD])
  expect(pagesOf(scratch, 'took-over')).toEqual([])
  expect(namesIn(path.join(record, 'pages'))).toEqual(['01-一枚目.md', '02-二枚目.md', 'sections.tsv'])
})

// seam=the pointer moves while the command fetches its libraries: after its first look, before it holds the lock
test('the retry for a record changes nothing when another record takes over while it waits for the panel', async () => {
  // Arrange
  const { scratch, record, said: stdout } = await shownButNotRecorded()
  const pause = pauseAt(scratch, 'retry')
  const retrying = scratch.start(retryOf(stdout), { env: pause.env })
  await pause.reached()
  // Act
  scratch.record('took-over')
  pause.goOn()
  const outcome = await retrying.done
  // Assert
  expect([outcome.status, said(outcome)]).toEqual([1, NOT_THIS_RECORD])
  expect(pagesOf(scratch, 'took-over')).toEqual([])
  expect(namesIn(path.join(record, 'pages'))).toEqual(['01-一枚目.md', '02-二枚目.md', 'sections.tsv'])
  expect(listedPages(scratch)).toHaveLength(1)
})

test('the retry dw explain gives records page 1 in place: the panel still has one page', async () => {
  // Arrange
  const { scratch, record, said: stdout } = await shownButNotRecorded()
  // Act
  const { status } = await scratch.dw(...retryOf(stdout))
  // Assert
  expect(status).toBe(0)
  expect(listedPages(scratch)).toHaveLength(1)
  expect(namesIn(path.join(record, 'pages'))).toEqual(["01-it's.md", '02-二枚目.md', 'sections.tsv'])
})

// Value: protects=a page goes into the Record that was being recorded when dw explain had its turn at the panel
//   fails_when=the save, or its journal line, goes by the pointer; seam=it moves while the save waits for the Record's lock
test("a page is saved in the record dw explain read under the panel's lock, its journal line too, though the pointer moved meanwhile", async () => {
  // Arrange
  const scratch = makePageScratch()
  drawPages(scratch)
  const record = scratch.record()
  const release = scratch.hold(path.relative(scratch.state, path.join(record, 'pages/.dw-lock')))
  const source = scratch.writeAt(path.join(scratch.folder, 'meanwhile.md'), '# 建てている間\n\n本文\n')
  const explaining = scratch.start(['explain', source])
  while (!scratch.read('narration.log')?.includes('建てている間')) {
    await new Promise((go) => setTimeout(go, 10))
  }
  // Act
  scratch.record('took-over')
  release()
  const { status } = await explaining.done
  // Assert
  expect(status).toBe(0)
  expect(pagesOf(scratch, 'demo')).toEqual(['01-建てている間.md', 'sections.tsv'])
  expect(scratch.journal()).toContain('Explainer のページ 1「建てている間」')
  expect([pagesOf(scratch, 'took-over'), scratch.journal('took-over')]).toEqual([[], '# 記録：took-over\n'])
})

// Value: protects=one Record for one walkthrough: a name that could not be given changes nothing
//   fails_when=dw goes on with an empty new Record beside the old one
test('dw record changes nothing when the folder of the running Record cannot get the new name', async () => {
  // Arrange
  const scratch = twoPagesShown()
  const running = scratch.record('2026-12-26-0100')
  onTestFinished(lockFile(running))
  // Act
  const { status, output } = await scratch.dw('record', 'chosen')
  // Assert
  expect([status, output]).toEqual([
    1,
    `dw record: ${running} could not be renamed (check its permissions): nothing changed\n`,
  ])
  expect(existsSync(path.join(scratch.records, 'chosen'))).toBe(false)
  expect(scratch.read('record_dir')).toBe(running)
})

// Value: protects=a walkthrough whose Record got its name still knows it, though its README could not be written
//   fails_when=the folder has the new name and record_dir the old one: the next page finds no Record
test('a dw record that names the running Record keeps it when the README cannot be written', async () => {
  // Arrange
  const scratch = makePageScratch()
  twoPageRecord(scratch, '2026-12-26-0100')
  const before = path.join(scratch.records, '2026-12-26-0100')
  const named = path.join(scratch.records, 'orders')
  chmodSync(before, 0o555)
  // Act
  const { output } = await scratch.dw('record', 'orders')
  chmodSync(named, 0o755)
  // Assert
  expect(scratch.read('record_dir')?.trim()).toBe(named)
  expect(output).toContain('README.md')
})
