import { execFileSync, spawnSync } from 'node:child_process'
import {
  chmodSync,
  existsSync,
  linkSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  readlinkSync,
  renameSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs'
import path from 'node:path'

import { expect, onTestFinished, test } from 'vitest'

import { holdLock } from '../os/lock.ts'
import { makePageScratch, namesIn, said, savePageAgain, twoPageRecord } from '../testing/panel.ts'
import type { Running, Scratch } from '../testing/scratch.ts'
import { rebuildHandbook } from './handbook.ts'
import { recordReady } from './names.ts'
import { savePage, type PageToSave } from './page.ts'
import { parseSections, recordedTitle } from './sections.ts'
import { titleSlug } from './slug.ts'
import { journal } from './store.ts'

const modeOf = (file: string): string => (statSync(file).mode & 0o777).toString(8)

/** The access control list of a file as `ls` prints it, '' for none. */
const listOf = (file: string): string =>
  execFileSync('/bin/ls', ['-le', file], { encoding: 'utf8' }).trimEnd().split('\n').slice(1).join('\n')

const addToList = (file: string, entry: string): void => void execFileSync('/bin/chmod', ['+a', entry, file])

const makePipe = (file: string): void => void execFileSync('/usr/bin/mkfifo', [file])

/** `chflags uchg`: macOS refuses to rename, change or remove the file. */
const lockFile = (file: string): void => void execFileSync('/usr/bin/chflags', ['uchg', file])

/** What a plain write gives a file is 644 in these tests. */
function usualUmask(): void {
  const before = process.umask(0o022)
  onTestFinished(() => void process.umask(before))
}

const markdownOf = (record: string, name: string): string =>
  readFileSync(path.join(record, 'pages', name), 'utf8')

test('pages are listed in reading order up to page 100 (numbers, not text)', async () => {
  // Arrange
  const scratch = makePageScratch()
  const record = scratch.record()
  for (const name of ['100-p100', '99-p99', '01-p1', '10-p10']) {
    scratch.writeAt(path.join(record, 'pages', `${name}.md`), `# ${name}\n`)
  }
  // Act: a save writes the handbook out of the list
  await savePageAgain(scratch, 2, '# 02-p2\n')
  // Assert
  const handbook = readFileSync(path.join(record, 'handbook.md'), 'utf8')
  expect(handbook.match(/p\d+$/gm)).toEqual(['p1', 'p2', 'p10', 'p99', 'p100'])
})

test('a page numbered 0 or with more than nine digits is no page: the lists skip it', async () => {
  // Arrange
  const scratch = makePageScratch()
  const record = scratch.record('numbers')
  for (const name of ['00-zero', '1234567890-long', '01-one']) {
    scratch.writeAt(path.join(record, 'pages', `${name}.md`), '# p\n')
  }
  // Act
  const { stdout } = await scratch.dw('records')
  // Assert
  expect(stdout).toBe(`numbers\t1 pages\t${record}\n`)
})

test('a title with a tab or a line break keeps one sections.tsv row per page and a file name without them', async () => {
  // Arrange
  const scratch = makePageScratch()
  const record = scratch.record()
  // Act
  await savePageAgain(scratch, 1, '本文\n', { args: ['--title', 'タブ\tの\n題'] })
  // Assert
  expect(namesIn(path.join(record, 'pages'))).toEqual(['01-タブ-の題.md', 'sections.tsv'])
  expect(markdownOf(record, 'sections.tsv')).toBe('1\t\tタブ の 題\n')
})

// Why: dw handout reads both spellings as page 1 and would refuse the Record
test('correcting a page spelt 001- replaces it: one file of number 1 stays', async () => {
  // Arrange
  const scratch = makePageScratch()
  const record = twoPageRecord(scratch)
  renameSync(path.join(record, 'pages/01-一枚目.md'), path.join(record, 'pages/001-一枚目.md'))
  // Act
  const { status } = await savePageAgain(scratch, 1, '# 直した一枚目\n')
  // Assert
  expect(status).toBe(0)
  expect(namesIn(path.join(record, 'pages'))).toEqual(['01-直した一枚目.md', '02-二枚目.md', 'sections.tsv'])
})

// Why: the rename would put the page inside the folder
test("a folder at the page's file name stops the save and the earlier page stays", async () => {
  // Arrange
  const scratch = makePageScratch()
  const record = twoPageRecord(scratch)
  const folder = path.join(record, 'pages/01-新しい題.md')
  mkdirSync(folder)
  // Act
  const { status, output } = await savePageAgain(scratch, 1, '# 新しい題\n')
  // Assert
  expect(status).toBe(1)
  expect(output).toContain('is not a plain file')
  expect(existsSync(path.join(record, 'pages/01-一枚目.md'))).toBe(true)
  expect(readdirSync(folder)).toEqual([])
})

/** Starts the save of page 1 and calls ACT as soon as the file that SIGN names is in pages/. */
async function onSign(
  scratch: Scratch,
  record: string,
  sign: (pid: number) => string,
  act: (running: Running) => void,
): Promise<{ status: number; seen: boolean }> {
  scratch.write(
    'explain/index.json',
    '{"current":900,"pages":[{"n":1,"title":"","step":""},{"n":900,"title":"","step":""}]}',
  )
  const file = scratch.writeAt(path.join(scratch.folder, 'page.md'), '# 直した一枚目\n')
  const running = scratch.start(['explain', file, '--page', '1'])
  const place = path.join(record, 'pages', sign(running.pid))
  let ended = false
  void running.done.then(() => (ended = true))
  let seen = false
  while (!seen && !ended) {
    // Looks without a pause for 2 ms, then lets the end of the process be heard
    for (const until = performance.now() + 2; !seen && performance.now() < until;) seen = existsSync(place)
    if (seen) act(running)
    await new Promise((go) => setImmediate(go))
  }
  return { status: (await running.done).status, seen }
}

/** A Record whose page 1 has 60 earlier files, each with a title of its own: they are looked at, and set aside, one by one. */
function manyFilesOfPageOne(scratch: Scratch): string {
  rmSync(path.join(scratch.records, 'demo'), { recursive: true, force: true })
  const record = twoPageRecord(scratch)
  rmSync(path.join(record, 'pages/01-一枚目.md'))
  for (let n = 0; n < 60; n++) {
    scratch.writeAt(path.join(record, 'pages', `01-前の題-${n}.md`), `# 前の題 ${n}\n`)
  }
  return record
}

/**
 * Saves page 1 over those files and sends TERM between two of the renames. The window lasts some milliseconds, so on a busy
 * Mac this test can sleep through it: the save is then made again. Gives the Record of the one that was met.
 */
async function savedUnderTerm(scratch: Scratch): Promise<string> {
  for (let tries = 0; tries < 30; tries++) {
    const record = manyFilesOfPageOne(scratch)
    const { seen } = await onSign(
      scratch,
      record,
      (pid) => `.01.aside.${pid}.0`,
      ({ pid }) => process.kill(pid, 'SIGTERM'),
    )
    if (seen) return record
  }
  throw new Error('the window between two renames was never met')
}

// Value: protects=a Record's page while it is replaced: a signal between the rename that sets the earlier page aside and
//   the one that puts the new page in its place leaves the Record whole
//   fails_when=the signal ends the command in that window: the Record has no page of that number
//   seam=60 files of number 1, so the window lasts long enough to be met; TERM is sent when the first of them is aside
//   no_claim=the KILL that follows Stop's TERM (the next case)
test('a TERM while a page is being replaced leaves the Record with the new page and nothing aside', async () => {
  // Arrange
  const scratch = makePageScratch()
  // Act
  const record = await savedUnderTerm(scratch)
  // Assert
  expect(namesIn(path.join(record, 'pages'))).toEqual(['01-直した一枚目.md', '02-二枚目.md', 'sections.tsv'])
  expect(markdownOf(record, '01-直した一枚目.md')).toBe('# 直した一枚目\n')
})

// Value: protects=issue 80: Stop on a prepared page that takes another's place: TERM, and KILL 100 ms later, leave the
//   Record with a page of that number
//   fails_when=the earlier page is set aside before the walk over the Record's other pages is over: on a long Record the
//   KILL comes while the page is under its hidden name
//   seam=a Record of 300 pages; no_claim=a KILL with no TERM before it, or one between the renames themselves
test("Stop's TERM and the KILL that follows leave a replaced page in the Record, on a Record that is slow to walk", async () => {
  // Arrange
  const scratch = makePageScratch()
  const record = twoPageRecord(scratch)
  for (let n = 3; n <= 300; n++) scratch.writeAt(path.join(record, 'pages', `${n}-p.md`), '# p\n')
  // Act
  await onSign(
    scratch,
    record,
    (pid) => `.01.aside.${pid}.0`,
    ({ pid }) => {
      process.kill(pid, 'SIGTERM')
      setTimeout(() => spawnSync('/bin/kill', ['-KILL', String(pid)], { stdio: 'ignore' }), 100)
    },
  )
  // Assert
  const names = readdirSync(path.join(record, 'pages'))
  expect(names.filter((name) => name.startsWith('01-'))).toHaveLength(1)
  expect(names.filter((name) => name.includes('.aside.'))).toEqual([])
})

// Value: protects=a signal that comes before the renames still ends the command at once, with the Record as it was
//   fails_when=the save ignores TERM for as long as it holds the lock: Stop waits for its KILL, and Ctrl-C does nothing
//   seam=TERM once the new page is staged, while the permissions of 60 earlier files are read one by one
//   no_claim=the staged files such an end leaves under hidden names (the next save removes them)
test("a TERM before a page's renames ends the command and leaves the earlier page", async () => {
  // Arrange
  const scratch = makePageScratch()
  const record = manyFilesOfPageOne(scratch)
  // Act
  const { status, seen } = await onSign(
    scratch,
    record,
    (pid) => `.01.md.part.${pid}`,
    ({ pid }) => process.kill(pid, 'SIGTERM'),
  )
  // Assert
  expect([seen, status]).toEqual([true, 143])
  const names = readdirSync(path.join(record, 'pages'))
  expect(names.filter((name) => name.startsWith('01-前の題-'))).toHaveLength(60)
  expect(names.filter((name) => name.includes('.aside.') || name.includes('直した'))).toEqual([])
})

// Value: protects=a Record's page after a dw was ended inside a save (Stop's KILL, a crash): the next save of any page puts
//   back the page it had set aside and removes what it staged; one whose number the Record holds again goes
//   fails_when=nothing looks at what such a dw left: a resume and the Handout miss the page, and the files stay for good
//   no_claim=who ended that dw
test('the next save of a page puts back a page that an ended dw had moved aside and removes what it left', async () => {
  // Arrange: page 1 was set aside and never replaced; page 2 was replaced and its earlier file never removed
  const scratch = makePageScratch()
  const record = twoPageRecord(scratch)
  const pages = path.join(record, 'pages')
  renameSync(path.join(pages, '01-一枚目.md'), path.join(pages, '.01.aside.99999.0'))
  scratch.writeAt(path.join(pages, '.02.aside.99999.0'), '# 二枚目の前の版\n')
  scratch.writeAt(path.join(pages, '.sections.rows.99999'), '')
  scratch.writeAt(path.join(pages, 'sections.tsv.part.99999'), '')
  scratch.writeAt(path.join(record, '.handbook.md.99999'), '')
  scratch.writeAt(path.join(pages, '.01.md.part.99999'), '# 途中\n')
  // Act
  const { status } = await savePageAgain(scratch, 3, '# 三枚目\n')
  // Assert
  expect(status).toBe(0)
  expect(namesIn(pages)).toEqual(['01-一枚目.md', '02-二枚目.md', '03-三枚目.md', 'sections.tsv'])
  expect(markdownOf(record, '01-一枚目.md')).toBe('# 一枚目\n\n本文 1\n')
  expect(markdownOf(record, '02-二枚目.md')).toBe('# 二枚目\n\n本文 2\n')
  expect(namesIn(record)).toEqual(['handbook.md', 'journal.md', 'pages'])
})

// Value: protects=issue 206: the sweep removes a page set aside only when a page of its number is in place as dw writes one
//   (a plain file it can read, under a name every list reads); else that page goes back, or stays aside and is named
//   fails_when=any entry under the number counts as its page, and the page set aside, its only copy, goes without a word
//   seam=a link whose file is gone, a folder, a link to a file elsewhere and an unreadable page under page 2's number
//   no_claim=how those entries got there
test('a page set aside goes back beside a link or an unreadable page under its number, or stays aside and is named under a folder: no save or dw go removes it', async () => {
  // Arrange
  const scratch = makePageScratch()
  const setAside = (name: string): string => {
    const pages = path.join(twoPageRecord(scratch, name), 'pages')
    renameSync(path.join(pages, '02-二枚目.md'), path.join(pages, '.02.aside.4242.0'))
    return pages
  }
  const besideLink = setAside('aside-beside-link')
  symlinkSync(path.join(scratch.folder, 'gone.md'), path.join(besideLink, '02-前の二枚目.md'))
  // Act: page 3 is saved into the Record whose page 2 has a link whose file is gone
  const beside = await savePageAgain(scratch, 3, '# 三枚目\n')
  // Arrange
  const underFolder = setAside('aside-under-folder')
  mkdirSync(path.join(underFolder, '02-二枚目.md'))
  // Act: page 3 is saved into the Record with a folder where page 2 would go back
  const under = await savePageAgain(scratch, 3, '# 三枚目\n')
  // Arrange
  const besideOther = setAside('aside-beside-other')
  const elsewhere = scratch.writeAt(path.join(scratch.folder, 'elsewhere.md'), '# 別の二枚目\n')
  symlinkSync(elsewhere, path.join(besideOther, '02-別の二枚目.md'))
  chmodSync(scratch.writeAt(path.join(besideOther, '02-読めない二枚目.md'), '# 読めない二枚目\n'), 0o000)
  // Act: dw go looks at the Record before it takes it up
  const { dw, printed } = scratch.call()
  const ready = await recordReady(dw, path.dirname(besideOther))
  // Assert
  const second = '# 二枚目\n\n本文 2\n'
  const rewritten = 'explainer: page 3 rewritten (三枚目); the reader sees it when they open it again\n'
  expect([beside.status, said(beside)]).toEqual([0, rewritten])
  expect(readFileSync(path.join(besideLink, '02-二枚目.md'), 'utf8')).toBe(second)
  expect([under.status, said(under)]).toEqual([
    0,
    `dw: ${underFolder} holds a page a dw set aside (.02.aside.4242.0) that could not be put back under its number: rename it to NN-<title>.md, or dw go cannot take up the Record\n${rewritten}`,
  ])
  expect(readFileSync(path.join(underFolder, '.02.aside.4242.0'), 'utf8')).toBe(second)
  expect(existsSync(path.join(underFolder, '03-三枚目.md'))).toBe(true)
  expect([ready, printed()]).toEqual([true, ''])
  expect(readFileSync(path.join(besideOther, '02-二枚目.md'), 'utf8')).toBe(second)
  const aside = [besideLink, besideOther].flatMap((pages) =>
    readdirSync(pages).filter((name) => name.includes('.aside.')),
  )
  expect(aside).toEqual([])
})

// Value: protects=the journal line of a page and the word that it is missing: a page that took its place has its line, and
//   a journal that cannot take it ends the save with 1, so dw explain names the command that records the page again
//   fails_when=the line is written after the renames (a Stop there loses it), or its failure is passed over
//   seam=TERM as the first of 60 earlier files is aside, and a journal that is read-only
//   no_claim=a journal that is a link (said, and the save goes on)
test("a page's journal line is written with the page, and a journal that cannot take it ends the save with 1", async () => {
  // Arrange
  const scratch = makePageScratch()
  const locked = twoPageRecord(scratch, 'locked', false)
  chmodSync(path.join(locked, 'journal.md'), 0o444)
  // Act
  await savedUnderTerm(scratch)
  scratch.write('record_dir', locked)
  const refused = await savePageAgain(scratch, 3, '# 三枚目\n')
  // Assert
  expect(scratch.journal().match(/📖 解説 1「直した一枚目」 → pages\/01-直した一枚目.md$/gm)).toHaveLength(1)
  expect(refused.status).toBe(1)
  expect(refused.stdout).toContain('explainer: page 3 is shown, but the record could not keep it (see above)')
  expect(existsSync(path.join(locked, 'pages/03-三枚目.md'))).toBe(true)
})

test('a page number given as 01 replaces page 1 under its new title', async () => {
  // Arrange
  const scratch = makePageScratch()
  const record = twoPageRecord(scratch)
  // Act
  const { status } = await savePageAgain(scratch, '01', '# 直した題\n')
  // Assert
  expect(status).toBe(0)
  expect(namesIn(path.join(record, 'pages'))).toEqual(['01-直した題.md', '02-二枚目.md', 'sections.tsv'])
})

// Why: 2^64 + 1 wrapped around to 1 in the arithmetic of a shell and named page 1
test('a page number of twenty digits, or one that is no whole number, is refused: page 1 and the record stay as they were', async () => {
  // Arrange
  const scratch = makePageScratch()
  const record = twoPageRecord(scratch)
  const before = namesIn(path.join(record, 'pages'))
  // Act
  const wrapped = await savePageAgain(scratch, '18446744073709551617', '# 桁あふれ\n')
  const fraction = await savePageAgain(scratch, '1.5', '# 小数\n')
  // Assert
  expect([wrapped.status, said(wrapped)]).toEqual([
    1,
    'dw: --page needs a page number between 1 and 999999999: nothing changed\n',
  ])
  expect([fraction.status, said(fraction)]).toEqual([
    1,
    'dw: --page needs a page number (digits only, from 1): nothing changed\n',
  ])
  expect(namesIn(path.join(record, 'pages'))).toEqual(before)
  expect(markdownOf(record, '01-一枚目.md')).toBe('# 一枚目\n\n本文 1\n')
})

// Why: past the disk's limit for a name the page could never be written, and would miss in every Handout
test('a page with a title longer than a file name may be is saved under a cut name, its whole title kept in sections.tsv', async () => {
  // Arrange: 311 characters
  const scratch = makePageScratch()
  const record = twoPageRecord(scratch)
  const title = 'a long title '.repeat(24).trimEnd()
  // Act
  const { status } = await savePageAgain(scratch, 3, '# 見出し\n', { args: ['--title', title] })
  // Assert
  expect(status).toBe(0)
  const [name = ''] = namesIn(path.join(record, 'pages')).filter((one) => one.startsWith('03-'))
  expect(Buffer.byteLength(name.slice('03-'.length, -'.md'.length))).toBe(200)
  expect(markdownOf(record, 'sections.tsv')).toBe(`1\t\n2\t\n3\t\t${title}\n`)
})

// Why: 360 bytes keep 66 whole characters, 198 bytes
test("a long title of three-byte characters is cut for the file name at a character's end, never inside one", () => {
  // Act
  const slug = titleSlug('長い題'.repeat(40))
  // Assert
  expect(slug).toBe('長い題'.repeat(22))
})

test("a title's tab, slash and colon become hyphens in the file name, its backtick and line break go, its spaces become one hyphen", () => {
  // Act
  const slug = titleSlug('a\tb/c:d`e\nf  g')
  // Assert
  expect(slug).toBe('a-b-c-def-g')
})

test('a rebuilt handbook.md keeps its permissions, and a link to a folder in its place is replaced, the folder untouched', async () => {
  // Arrange
  const scratch = makePageScratch()
  const record = twoPageRecord(scratch)
  const handbook = scratch.writeAt(path.join(record, 'handbook.md'), '# 古い\n')
  chmodSync(handbook, 0o600)
  // Act
  await savePageAgain(scratch, 1, '# 一枚目\n')
  const kept = modeOf(handbook)
  // Arrange
  const folder = path.join(scratch.folder, 'handbook-folder')
  mkdirSync(folder)
  rmSync(handbook)
  symlinkSync(folder, handbook)
  // Act
  const { status } = await savePageAgain(scratch, 2, '# 二枚目\n')
  // Assert
  expect(kept).toBe('600')
  expect(status).toBe(0)
  expect(readdirSync(folder)).toEqual([])
  expect(() => readlinkSync(handbook)).toThrow()
  expect(readFileSync(handbook, 'utf8')).toContain('# 二枚目\n')
})

test('a rebuilt handbook.md keeps the access list set on it', async () => {
  // Arrange
  const scratch = makePageScratch()
  const record = twoPageRecord(scratch)
  const handbook = scratch.writeAt(path.join(record, 'handbook.md'), '# 古い\n')
  addToList(handbook, 'everyone deny execute')
  // Act
  const { status } = await savePageAgain(scratch, 1, '# 直した一枚目\n')
  // Assert
  expect(status).toBe(0)
  expect(listOf(handbook)).toBe(' 0: group:everyone deny execute')
  expect(readFileSync(handbook, 'utf8')).toContain('# 直した一枚目\n')
})

test('a journal.md that is a link takes no line: a warning, and its target unchanged', () => {
  // Arrange
  const scratch = makePageScratch()
  const record = twoPageRecord(scratch)
  const target = scratch.writeAt(path.join(scratch.folder, 'target.json'), '{"kept": true}\n')
  rmSync(path.join(record, 'journal.md'))
  symlinkSync(target, path.join(record, 'journal.md'))
  const { dw, printed } = scratch.call()
  // Act
  journal(dw, '一行')
  // Assert
  expect(printed()).toBe(
    `dw: ${record}/journal.md is a link or not a plain file: the journal line was not written (put the record's own journal.md there)\n`,
  )
  expect(readFileSync(target, 'utf8')).toBe('{"kept": true}\n')
})

// Why: an open for writing would wait for the pipe's other end before any limit starts
test("a pipe at the lock file's name is refused at once, never waited on", async () => {
  // Arrange
  const scratch = makePageScratch()
  const record = twoPageRecord(scratch)
  makePipe(path.join(record, 'pages/.dw-lock'))
  // Act
  const began = Date.now()
  const { status, output } = await savePageAgain(scratch, 1, '# 一枚目\n')
  // Assert
  expect(status).toBe(1)
  expect(output).toContain(
    `dw: ${record}/pages/.dw-lock is not a plain file (dw makes it): remove it, then run the command again\n`,
  )
  expect(Date.now() - began).toBeLessThan(8000)
})

// Why: the look at the path saw a plain file, or none; what is open is judged itself
//   seam=the pipe is made when the lock asks for the time, between its look and its open
test("a pipe put in the lock file's place after dw looked at it is not waited on: what was opened is refused", async () => {
  // Arrange
  const scratch = makePageScratch()
  const lock = path.join(twoPageRecord(scratch), 'pages/.dw-lock')
  const { dw, printed } = scratch.call({
    now: () => {
      if (!existsSync(lock)) makePipe(lock)
      return Date.now()
    },
  })
  // Act
  const held = await holdLock(dw, lock)
  // Assert
  expect(held).toBeUndefined()
  expect(printed()).toBe(
    `dw: ${lock} is not a plain file (dw makes it): remove it, then run the command again\n`,
  )
})

test('a pipe where sections.tsv goes is refused by a save at once, never read: the record stays as it was', async () => {
  // Arrange
  const scratch = makePageScratch()
  const record = twoPageRecord(scratch)
  const sections = path.join(record, 'pages/sections.tsv')
  rmSync(sections)
  makePipe(sections)
  // Act
  const began = Date.now()
  const { status, output } = await savePageAgain(scratch, 1, '# 新しい題\n')
  // Assert
  expect(status).toBe(1)
  expect(output).toContain('sections.tsv is not a plain file (a link, a pipe or a folder)')
  expect(Date.now() - began).toBeLessThan(8000)
  expect(statSync(sections).isFIFO()).toBe(true)
  expect(namesIn(path.join(record, 'pages'))).toEqual(['01-一枚目.md', '02-二枚目.md', 'sections.tsv'])
})

test("a sections.tsv that is a link is refused by a save: its target is not read as the record's, and the link stays", async () => {
  // Arrange
  const scratch = makePageScratch()
  const record = twoPageRecord(scratch)
  const target = scratch.writeAt(path.join(scratch.folder, 'target.tsv'), '1\t外の章\n')
  const sections = path.join(record, 'pages/sections.tsv')
  rmSync(sections)
  symlinkSync(target, sections)
  // Act
  const { status, output } = await savePageAgain(scratch, 1, '# 新しい題\n')
  // Assert
  expect(status).toBe(1)
  expect(output).toContain('sections.tsv is not a plain file (a link, a pipe or a folder)')
  expect(readlinkSync(sections)).toBe(target)
  expect(readFileSync(target, 'utf8')).toBe('1\t外の章\n')
  expect(namesIn(path.join(record, 'pages'))).toEqual(['01-一枚目.md', '02-二枚目.md', 'sections.tsv'])
})

/** Calls `savePage`, and FAULT once: after the new page and its index are staged, before either gets its place. */
async function saveWithFault(
  scratch: Scratch,
  page: Omit<PageToSave, 'source' | 'given'>,
  fault: () => void,
): Promise<{ saved: boolean; printed: string }> {
  let pending = true
  const { dw, printed } = scratch.call()
  const run: typeof dw.run = (program, args, options) => {
    // The look at the earlier file's access control list
    if (program === '/bin/ls' && pending) {
      pending = false
      fault()
    }
    return dw.run(program, args, options)
  }
  const source = scratch.writeAt(path.join(scratch.folder, 'page.md'), '# 新しい題\n')
  const saved = await savePage({ ...dw, run }, { ...page, source, given: '' })
  expect(pending).toBe(false)
  return { saved, printed: printed() }
}

// Value: protects=an index made private is never replaced by one that others can read
//   fails_when=the save goes on when the new index cannot be given its bits
//   seam=the staged index locked (chflags uchg) once it is there: macOS then refuses its bits
test("a save that cannot give the new index the private index's permissions stops: the index and the page stay as they were", async () => {
  // Arrange
  const scratch = makePageScratch()
  const record = twoPageRecord(scratch)
  const pages = path.join(record, 'pages')
  chmodSync(path.join(pages, 'sections.tsv'), 0o600)
  // Act
  const { saved, printed } = await saveWithFault(scratch, { number: 1, title: '新しい題', record }, () =>
    lockFile(path.join(pages, `sections.tsv.part.${process.pid}`)),
  )
  // Assert
  expect(saved).toBe(false)
  expect(printed).toContain("its row in the record's sections.tsv could not be saved")
  expect(modeOf(path.join(pages, 'sections.tsv'))).toBe('600')
  expect(markdownOf(record, 'sections.tsv')).toBe('1\t\n2\t\n')
  expect(readdirSync(pages).filter((name) => name.startsWith('01-'))).toEqual(['01-一枚目.md'])
})

// Value: protects=the rows of an index made private while the new one is staged: it gets its bits only as it takes the
//   index's place; fails_when=the staged file has the bits of a plain write
test('the index is staged in a file others cannot read; a new index is published with the usual permissions', async () => {
  // Arrange
  usualUmask()
  const scratch = makePageScratch()
  const record = twoPageRecord(scratch)
  const pages = path.join(record, 'pages')
  rmSync(path.join(pages, 'sections.tsv'))
  let staged = ''
  // Act
  const { saved, printed } = await saveWithFault(scratch, { number: 1, title: '一枚目', record }, () => {
    staged = modeOf(path.join(pages, `sections.tsv.part.${process.pid}`))
  })
  // Assert
  expect([saved, printed]).toEqual([true, ''])
  expect(staged).toBe('600')
  expect(modeOf(path.join(pages, 'sections.tsv'))).toBe('644')
})

test('a new page gets the usual permissions; a page shown again keeps those its earlier file had, the tightest of two', async () => {
  // Arrange: page 2 under two spellings
  usualUmask()
  const scratch = makePageScratch()
  const pages = path.join(twoPageRecord(scratch), 'pages')
  chmodSync(path.join(pages, '01-一枚目.md'), 0o600)
  chmodSync(path.join(pages, '02-二枚目.md'), 0o644)
  chmodSync(scratch.writeAt(path.join(pages, '002-別の綴り.md'), '# 二枚目\n'), 0o640)
  // Act
  await savePageAgain(scratch, 3, '# 三枚目\n')
  await savePageAgain(scratch, 1, '# 直した一枚目\n')
  await savePageAgain(scratch, 2, '# 二枚目\n')
  // Assert
  const modes = namesIn(pages).map((name) => [name, modeOf(path.join(pages, name))])
  expect(modes).toEqual([
    ['01-直した一枚目.md', '600'],
    ['02-二枚目.md', '640'],
    ['03-三枚目.md', '644'],
    ['sections.tsv', '644'],
  ])
})

// Value: protects=a page made private is never replaced by one that others can read
//   fails_when=the save goes on when the new page cannot be given its bits; seam=the staged page locked (chflags uchg)
test("a save that cannot give the page the private page's permissions stops: the page stays as it was", async () => {
  // Arrange
  const scratch = makePageScratch()
  const record = twoPageRecord(scratch)
  const pages = path.join(record, 'pages')
  chmodSync(path.join(pages, '01-一枚目.md'), 0o600)
  // Act
  const { saved, printed } = await saveWithFault(scratch, { number: 1, title: '新しい題', record }, () =>
    lockFile(path.join(pages, `.01.md.part.${process.pid}`)),
  )
  // Assert
  expect(saved).toBe(false)
  expect(printed).toBe(
    `dw: page 1 could not be given its permissions in the record (${pages}): its earlier version stays\n`,
  )
  expect(modeOf(path.join(pages, '01-一枚目.md'))).toBe('600')
  expect(markdownOf(record, '01-一枚目.md')).toBe('# 一枚目\n\n本文 1\n')
  expect(markdownOf(record, 'sections.tsv')).toBe('1\t\n2\t\n')
})

// Why: a link's own bits are 755 whatever it leads to
test("a page that takes the place of a link to a private file is private too: its bits are the file's, not the link's", async () => {
  // Arrange
  usualUmask()
  const scratch = makePageScratch()
  const pages = path.join(twoPageRecord(scratch), 'pages')
  const target = scratch.writeAt(path.join(scratch.folder, 'target.md'), '# 旧い題\n\n本文 1\n')
  chmodSync(target, 0o600)
  rmSync(path.join(pages, '01-一枚目.md'))
  symlinkSync(target, path.join(pages, '01-旧い題.md'))
  // Act
  const { status } = await savePageAgain(scratch, 1, '# 一枚目\n')
  // Assert
  expect(status).toBe(0)
  expect(namesIn(pages)).toEqual(['01-一枚目.md', '02-二枚目.md', 'sections.tsv'])
  expect(modeOf(path.join(pages, '01-一枚目.md'))).toBe('600')
  expect(readFileSync(target, 'utf8')).toBe('# 旧い題\n\n本文 1\n')
})

const LEFT_BEHIND =
  "dw: page 1: the file it took the place of was a link, or its group or its access control list was not the one a new file gets here: the new file is its owner's alone; set its group, its list or its permissions again if others should read it\n"

// Why: bits hold no access control list, so an account that the list kept out could read the new file
test("a page whose earlier file kept an account out by an access control list is its owner's alone once shown again, and dw says so", async () => {
  // Arrange
  const scratch = makePageScratch()
  const pages = path.join(twoPageRecord(scratch), 'pages')
  const page = path.join(pages, '01-一枚目.md')
  chmodSync(page, 0o644)
  addToList(page, 'nobody deny read')
  // Act
  const { status, stderr } = await savePageAgain(scratch, 1, '# 一枚目\n')
  // Assert
  expect(status).toBe(0)
  expect([modeOf(page), listOf(page)]).toEqual(['600', ''])
  expect(stderr).toContain(LEFT_BEHIND)
})

/** The groups of this account but the one that new files in a folder get. */
function otherGroups(folder: string): string[] {
  const groups = execFileSync('/usr/bin/id', ['-G'], { encoding: 'utf8' }).trim().split(' ')
  return groups.filter((group) => group !== String(statSync(folder).gid))
}

// Why: bits name no group either: a page its own group read would be readable by the folder's group once replaced
//   no_claim=an account in the folder's group alone, which has no other group to give the page to
test.skipIf(otherGroups('/private/tmp').length === 0)(
  "a page whose earlier file belonged to another group is its owner's alone once shown again: its bits named that group",
  async () => {
    // Arrange
    const scratch = makePageScratch()
    const pages = path.join(twoPageRecord(scratch), 'pages')
    const page = path.join(pages, '01-一枚目.md')
    chmodSync(page, 0o640)
    const [group = ''] = otherGroups(pages)
    execFileSync('/usr/bin/chgrp', [group, page])
    // Act
    const { status, stderr } = await savePageAgain(scratch, 1, '# 一枚目\n')
    // Assert
    expect(status).toBe(0)
    expect([modeOf(page), statSync(page).gid]).toEqual(['600', statSync(pages).gid])
    expect(stderr).toContain(LEFT_BEHIND)
  },
)

test("a list handed down by the folder is the new page's too, so its bits are kept; a page made private there stays private, quietly", async () => {
  // Arrange
  usualUmask()
  const scratch = makePageScratch()
  const pages = path.join(twoPageRecord(scratch), 'pages')
  addToList(pages, 'nobody deny read,file_inherit')
  const [first, second] = [path.join(pages, '01-一枚目.md'), path.join(pages, '02-二枚目.md')]
  for (const page of [first, second]) {
    // Made in the folder, so it has the list
    rmSync(page)
    execFileSync('/bin/sh', ['-c', 'echo "# 前" > "$0"', page])
  }
  chmodSync(second, 0o600)
  execFileSync('/bin/chmod', ['-N', second])
  // Act
  const shared = await savePageAgain(scratch, 1, '# 一枚目\n')
  const hidden = await savePageAgain(scratch, 2, '# 二枚目\n')
  // Assert
  expect([modeOf(first), listOf(first)]).toEqual(['644', ' 0: user:nobody inherited deny read'])
  expect([modeOf(second), listOf(second)]).toEqual(['600', ''])
  expect([shared, hidden].map(({ status, stderr }) => [status, stderr.includes('took the place')])).toEqual([
    [0, false],
    [0, false],
  ])
})

// Value: protects=a private page is not replaced by one with the usual bits because its own could not be read
//   fails_when=the save takes the usual bits for it; seam=a second file of number 1 that goes while the first is looked at
test('a save that cannot read the permissions of the page it replaces stops: the page stays as it was, private', async () => {
  // Arrange
  const scratch = makePageScratch()
  const record = twoPageRecord(scratch)
  const pages = path.join(record, 'pages')
  chmodSync(path.join(pages, '01-一枚目.md'), 0o600)
  const second = scratch.writeAt(path.join(pages, '01-別の題.md'), '# 別の題\n')
  // Act
  const { saved, printed } = await saveWithFault(scratch, { number: 1, title: '新しい題', record }, () =>
    rmSync(second),
  )
  // Assert
  expect(saved).toBe(false)
  expect(printed).toBe(
    'dw: page 1: the permissions of its earlier file 01-別の題.md could not be read: the record was left as it was\n',
  )
  expect(namesIn(pages)).toEqual(['01-一枚目.md', '02-二枚目.md', 'sections.tsv'])
  expect(modeOf(path.join(pages, '01-一枚目.md'))).toBe('600')
  expect(markdownOf(record, '01-一枚目.md')).toBe('# 一枚目\n\n本文 1\n')
})

test('a private handbook.md that is a second name of another file is replaced by one as private; the other name keeps its text', async () => {
  // Arrange
  const scratch = makePageScratch()
  const record = twoPageRecord(scratch)
  const handbook = scratch.writeAt(path.join(record, 'handbook.md'), '# 古い\n')
  chmodSync(handbook, 0o600)
  const other = path.join(scratch.folder, 'other-name.md')
  linkSync(handbook, other)
  // Act
  const { status } = await savePageAgain(scratch, 1, '# 一枚目\n\n保存する本文\n')
  // Assert
  expect(status).toBe(0)
  expect(modeOf(handbook)).toBe('600')
  expect(readFileSync(handbook, 'utf8')).toContain('保存する本文')
  expect(readFileSync(other, 'utf8')).toBe('# 古い\n')
})

test('a handbook.md that cannot be written keeps what it held and dw says it was not rebuilt; the page is saved', async () => {
  // Arrange
  const scratch = makePageScratch()
  const record = twoPageRecord(scratch)
  const handbook = scratch.writeAt(path.join(record, 'handbook.md'), '# 古い\n')
  chmodSync(handbook, 0o444)
  // Act
  const { status, stderr } = await savePageAgain(scratch, 1, '# 一枚目\n\n保存する本文\n')
  // Assert
  expect(status).toBe(0)
  expect(stderr).toContain(
    `dw: ${handbook} could not be rebuilt (check its permissions): it does not show the pages as they are now; the pages themselves are saved\n`,
  )
  expect(readFileSync(handbook, 'utf8')).toBe('# 古い\n')
  expect(markdownOf(record, '01-一枚目.md')).toContain('保存する本文')
})

test('a title with terminal control characters gives a file name without them', async () => {
  // Arrange
  const scratch = makePageScratch()
  const record = scratch.record()
  // Act
  await savePageAgain(scratch, 2, '本文\n', { args: ['--title', '端末\u001B[31m赤\u0007'] })
  // Assert
  expect(namesIn(path.join(record, 'pages'))).toEqual(['02-端末[31m赤.md', 'sections.tsv'])
})

test('DW_LOCK_WAIT=0 gives up at once when another writer holds the lock, never waiting for it', async () => {
  // Arrange
  const scratch = makePageScratch()
  const record = twoPageRecord(scratch)
  scratch.hold(path.relative(scratch.state, path.join(record, 'pages/.dw-lock')))
  let waited = 0
  const { dw, printed } = scratch.call({
    env: { ...scratch.env, DW_LOCK_WAIT: '0' },
    sleep: (ms) => {
      waited += ms
      return new Promise((go) => setTimeout(go, ms))
    },
  })
  const source = scratch.writeAt(path.join(scratch.folder, 'page.md'), '# 待つ\n')
  // Act
  const saved = await savePage(dw, { number: 3, title: '待つ', source, given: '', record })
  const outside = await savePageAgain(scratch, 3, '# 待つ\n', { env: { DW_LOCK_WAIT: '0' } })
  // Assert
  expect([saved, waited]).toEqual([false, 0])
  expect(printed()).toBe(
    `dw: ${record}/pages is being changed by another dw: nothing changed; run the command again\n`,
  )
  expect(outside.status).toBe(1)
  expect(outside.stderr).toContain('is being changed by another dw: nothing changed')
})

test("a page write waits for another writer's lock and touches nothing; once that writer is gone the lock is free", async () => {
  // Arrange
  const scratch = makePageScratch()
  const pages = path.join(twoPageRecord(scratch), 'pages')
  const before = namesIn(pages)
  const release = scratch.hold(path.relative(scratch.state, path.join(pages, '.dw-lock')))
  // Act
  const held = await savePageAgain(scratch, 3, '# 待つ\n', { env: { DW_LOCK_WAIT: '1' } })
  const after = namesIn(pages)
  release()
  const free = await savePageAgain(scratch, 3, '# 待つ\n')
  // Assert
  expect(held.status).toBe(1)
  expect(held.stderr).toContain('is being changed by another dw: nothing changed')
  expect(after).toEqual(before)
  expect(free.status).toBe(0)
  expect(namesIn(pages)).toContain('03-待つ.md')
})

test('a sections.tsv that cannot be written stops a page write before the page changes', async () => {
  // Arrange: nothing can be staged in the folder, whose lock is there already
  const scratch = makePageScratch()
  const record = twoPageRecord(scratch)
  const pages = path.join(record, 'pages')
  scratch.writeAt(path.join(pages, '.dw-lock'), '')
  chmodSync(pages, 0o555)
  onTestFinished(() => chmodSync(pages, 0o755))
  // Act
  const { status, stderr } = await savePageAgain(scratch, 1, '# 書けない索引\n')
  // Assert
  expect(status).toBe(1)
  expect(stderr).toContain(
    "dw: page 1: the record's sections.tsv could not be written: the record was left as it was\n",
  )
  expect(namesIn(pages)).toEqual(['01-一枚目.md', '02-二枚目.md', 'sections.tsv'])
  expect(markdownOf(record, 'sections.tsv')).toBe('1\t\n2\t\n')
})

test('a sections.tsv that cannot be read stops a page write before the page or the other rows change', async () => {
  // Arrange
  const scratch = makePageScratch()
  const record = twoPageRecord(scratch)
  const sections = path.join(record, 'pages/sections.tsv')
  chmodSync(sections, 0o000)
  // Act
  const { status, stderr } = await savePageAgain(scratch, 1, '# 新しい\n')
  // Assert
  chmodSync(sections, 0o644)
  expect(status).toBe(1)
  expect(stderr).toContain(`dw: page 1: ${sections} cannot be read: the record was left as it was\n`)
  expect(namesIn(path.join(record, 'pages'))).toEqual(['01-一枚目.md', '02-二枚目.md', 'sections.tsv'])
  expect(readFileSync(sections, 'utf8')).toBe('1\t\n2\t\n')
})

test('a page shown before the first dw step has no section name (not a blank)', async () => {
  // Arrange
  const scratch = makePageScratch()
  const record = scratch.record()
  // Act
  await savePageAgain(scratch, 1, '# 題\n')
  // Assert
  expect(markdownOf(record, 'sections.tsv')).toBe('1\t\n')
  expect(parseSections('1\t\n').get(1)?.section).toBe('')
})

// Why: Records from before the first dw step had a blank there
test('a record whose section is a lone space reads as no section', () => {
  // Act
  const sections = parseSections('1\t \n')
  // Assert
  expect(sections.get(1)?.section).toBe('')
})

test('a page that cannot be written keeps its earlier version in the record', async () => {
  // Arrange: the page's source in the panel cannot be read, which dw explain would have said before
  const scratch = makePageScratch()
  const record = twoPageRecord(scratch)
  const source = scratch.writeAt(path.join(scratch.folder, 'unreadable.md'), '# 新\n')
  chmodSync(source, 0o000)
  const { dw, printed } = scratch.call()
  // Act
  const saved = await savePage(dw, { number: 1, title: '新', source, given: '', record })
  // Assert
  expect(saved).toBe(false)
  expect(printed()).toBe(
    `dw: page 1 could not be kept in the record (${record}/pages): its earlier version stays\n`,
  )
  expect(namesIn(path.join(record, 'pages'))).toEqual(['01-一枚目.md', '02-二枚目.md', 'sections.tsv'])
})

test('a page whose only heading is hud-only is titled by its number in a Handout, not by its file name', () => {
  // Arrange
  const text = '<!-- hud-only -->\n# HUD だけの見出し\n<!-- /hud-only -->\n\n本文\n'
  const page = { number: 1, file: '/demo/pages/01-HUD-だけの見出し.md', text }
  // Act
  const title = recordedTitle(page, parseSections('1\t\n'), 'handout')
  // Assert
  expect(title).toBe('解説 1')
})

test("a page with no heading is titled 解説 1 in the Handout, not by its file name's 解説-1", () => {
  // Arrange
  const page = { number: 1, file: '/demo/pages/01-解説-1.md', text: '本文だけ\n' }
  // Act
  const title = recordedTitle(page, parseSections('1\t\n'), 'handout')
  // Assert
  expect(title).toBe('解説 1')
})

test('a rewritten page whose earlier file cannot be removed leaves the record as it was, and says so', async () => {
  // Arrange
  const scratch = makePageScratch()
  const record = twoPageRecord(scratch)
  lockFile(path.join(record, 'pages/01-一枚目.md'))
  // Act
  const { status, stderr } = await savePageAgain(scratch, 1, '# 新しい題\n')
  // Assert
  expect(status).toBe(1)
  expect(stderr).toContain(
    'dw: page 1: its earlier file 01-一枚目.md could not be replaced (check its permissions): the record was left as it was\n',
  )
  expect(namesIn(path.join(record, 'pages'))).toEqual(['01-一枚目.md', '02-二枚目.md', 'sections.tsv'])
  expect(markdownOf(record, 'sections.tsv')).toBe('1\t\n2\t\n')
})

test('a rewritten page under a new title replaces its earlier file, nothing left aside', async () => {
  // Arrange
  const scratch = makePageScratch()
  const record = twoPageRecord(scratch)
  // Act
  const { status } = await savePageAgain(scratch, 1, '# 新しい題\n')
  // Assert
  expect(status).toBe(0)
  expect(namesIn(path.join(record, 'pages'))).toEqual(['01-新しい題.md', '02-二枚目.md', 'sections.tsv'])
})

// Why: the name a page is set aside under stays short
test('an earlier file with a name near the length limit is replaced too', async () => {
  // Arrange
  const scratch = makePageScratch()
  const record = twoPageRecord(scratch)
  const pages = path.join(record, 'pages')
  renameSync(path.join(pages, '01-一枚目.md'), path.join(pages, `01-${'a'.repeat(240)}.md`))
  // Act
  const { status } = await savePageAgain(scratch, 1, '# 新しい題\n')
  // Assert
  expect(status).toBe(0)
  expect(namesIn(pages)).toEqual(['01-新しい題.md', '02-二枚目.md', 'sections.tsv'])
})

// Value: protects=the handbook of a Record when the disk is full or a page cannot be read: the one before stays whole
//   fails_when=the file is emptied before the new text is safe, or a page drops out of it without a word
//   seam=a folder has the name the new text is staged under, as a disk without room refuses it
test.each([
  ['the new text has no place on the disk', (record: string) => blockStaging(record)],
  ['a page cannot be read', (record: string) => chmodSync(path.join(record, 'pages/01-一枚目.md'), 0o000)],
])('the handbook stays as it was, and that is said, when %s', (_why, breaks) => {
  // Arrange
  const scratch = makePageScratch()
  const record = twoPageRecord(scratch)
  const handbook = scratch.writeAt(path.join(record, 'handbook.md'), '# 前のハンドブック\n')
  breaks(record)
  const { dw, printed } = scratch.call()
  // Act
  rebuildHandbook(dw, record)
  // Assert
  expect(readFileSync(handbook, 'utf8')).toBe('# 前のハンドブック\n')
  expect(printed()).toContain(`${handbook} could not be rebuilt`)
})

function blockStaging(record: string): void {
  mkdirSync(path.join(record, `.handbook.md.${process.pid}/taken`), { recursive: true })
}

// Value: protects=the section names of a Record's other pages, whatever bytes someone's editor left in them
//   fails_when=saving one page rewrites the rows of the others through a text; no_claim=the bash dw, which refused the save
test.skipIf(process.env['DW_IMPL'] === 'bash')(
  'a save keeps the bytes of the other rows of sections.tsv that are no UTF-8',
  async () => {
    // Arrange
    const scratch = makePageScratch()
    const record = twoPageRecord(scratch)
    const sections = path.join(record, 'pages/sections.tsv')
    const row = Buffer.from([0x31, 0x09, 0x8b, 0x4c, 0xe9, 0x0a])
    writeFileSync(sections, Buffer.concat([row, Buffer.from('2\t\n')]))
    // Act
    const { status } = await savePageAgain(scratch, 2, '# 二枚目\n\n直した本文\n', { section: '注文' })
    // Assert
    expect(status).toBe(0)
    expect(readFileSync(sections)).toEqual(Buffer.concat([row, Buffer.from('2\t注文\n')]))
  },
)
