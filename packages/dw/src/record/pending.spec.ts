import { execFileSync } from 'node:child_process'
import {
  chmodSync,
  copyFileSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync,
  utimesSync,
} from 'node:fs'
import path from 'node:path'

import { expect, onTestFinished, test } from 'vitest'

import { clearPanel } from '../explain/clear.ts'
import {
  drawPages,
  htmlData,
  isMarked,
  leaveMark,
  listedPages,
  makePageScratch,
  namesIn,
  pauseAt,
  said,
  showThreePages,
  twoPageRecord,
  writeHtml,
} from '../testing/panel.ts'
import { eventually, type Outcome, type Scratch } from '../testing/scratch.ts'

/*
 * Most tests settle the mark of an ended dw explain with dw explain --rebuild: of the commands that do, it changes nothing
 * else in the Record.
 */
const settle = (scratch: Scratch): Promise<Outcome> => scratch.dw('explain', '--rebuild')

const textOf = (...parts: string[]): string => readFileSync(path.join(...parts), 'utf8')

/** Dates a file long before the mark of a page. */
const makeOld = (file: string): void => utimesSync(file, new Date(2026, 0, 1), new Date(2026, 0, 1))

const makePipe = (file: string): void => {
  mkdirSync(path.dirname(file), { recursive: true })
  execFileSync('/usr/bin/mkfifo', [file])
}

/** Takes the write permission of a file or folder away until the test ends. */
function refuseWrites(file: string): () => void {
  const { mode } = statSync(file)
  chmodSync(file, mode & 0o555)
  // A test may have moved it since
  const allow = (): void => void (existsSync(file) && chmodSync(file, mode))
  onTestFinished(allow)
  return allow
}

/** The kept pages of the panel: the names in each folder of explain/cleared/. */
const keptPages = (scratch: Scratch): string[][] =>
  namesIn(scratch.at('explain/cleared')).map((name) => namesIn(scratch.at('explain/cleared', name)))

/** The names of folders in explain/cleared/ hold a time and a pid. */
const withoutTimes = (text: string, scratch: Scratch): string =>
  text.replaceAll(new RegExp(`${scratch.at('explain/cleared')}/pages-[-0-9]*/`, 'g'), 'KEPT/')

const lineOfPageThree = (record: string): number =>
  (textOf(record, 'journal.md').match(/解説 3「三枚目」/g) ?? []).length

// Value: protects=a Record's pages after a dw explain was ended between the panel and the Record: the page of its mark is
//   saved with its journal line, and every other page of the Record stays, also one that someone changed by hand
//   fails_when=nothing saves that page (the reader saw a page that no Handout ever gets), or every page that differs from
//   the panel is written over; no_claim=who ended the dw explain
test('the page a dw explain was ended on is saved with its journal line, and a page of the record changed by hand stays', async () => {
  // Arrange
  const scratch = makePageScratch()
  const record = twoPageRecord(scratch)
  scratch.writeAt(path.join(record, 'pages/02-二枚目.md'), '# 二枚目\n\n手で直した本文\n')
  showThreePages(scratch)
  leaveMark(scratch, record)
  const first = statSync(path.join(record, 'pages/01-一枚目.md'), { bigint: true })
  // Act
  const { status } = await settle(scratch)
  // Assert
  expect(status).toBe(0)
  const after = statSync(path.join(record, 'pages/01-一枚目.md'), { bigint: true })
  expect([after.ino, after.mtimeNs]).toEqual([first.ino, first.mtimeNs])
  expect(textOf(record, 'pages/02-二枚目.md')).toBe('# 二枚目\n\n手で直した本文\n')
  expect(textOf(record, 'pages/03-三枚目.md')).toBe('# 三枚目\n\n本文 3\n')
  expect(lineOfPageThree(record)).toBe(1)
  expect(isMarked(scratch)).toBe(false)
})

// Value: protects=issue 172: a refused dw explain leaves the mark of an unsaved page to the walkthrough that has the
//   panel; a page whose Record lost its folder is refused, and the line says which folder to put back
//   fails_when=the refused command tries to save that page and takes the mark away, or the page is shown and saved nowhere
//   seam=the panel gets another walkthrough's mark while dw explain fetches its libraries; no_claim=who moved the folder
test('a refused dw explain leaves the mark of an unsaved page alone, and a page whose Record is gone is refused, names the folder, and dw record of a new name saves every page', async () => {
  // Arrange: no save goes into the Record
  const scratch = makePageScratch()
  const record = twoPageRecord(scratch)
  showThreePages(scratch)
  leaveMark(scratch, record)
  const allow = refuseWrites(path.join(record, 'pages'))
  scratch.write('explain/.walkthrough', 'gen-old\n')
  const late = scratch.writeAt(path.join(scratch.folder, 'late.md'), '# 遅れたページ\n')
  const pause = pauseAt(scratch, 'late')
  const explaining = scratch.start(['explain', late], { env: pause.env })
  await pause.reached()
  // Act
  scratch.write('explain/.walkthrough', 'gen-new\n')
  pause.goOn()
  const refused = await explaining.done
  const marked = isMarked(scratch)
  // Arrange: the walkthrough that runs loses its Record
  allow()
  rmSync(scratch.at('explain/.recording'))
  renameSync(record, `${record}.moved`)
  // Act
  const lost = await scratch.dw('explain', late)
  const listed = listedPages(scratch).length
  const named = await scratch.dw('record', 'demo-again')
  // Assert
  expect([refused.status, said(refused), marked]).toEqual([
    1,
    "dw: the panel's walkthrough ended, or another one started, while this command waited: nothing changed\n",
    true,
  ])
  expect([lost.status, said(lost), listed]).toEqual([
    1,
    `dw: the Record being recorded, ${record}, is gone: nothing changed. Put its folder back, or run dw record <new name> (it saves every page of the panel), then run this command again\n`,
    3,
  ])
  expect(named.status).toBe(0)
  expect(namesIn(path.join(scratch.records, 'demo-again/pages'))).toEqual([
    '01-一枚目.md',
    '02-二枚目.md',
    '03-三枚目.md',
    'sections.tsv',
  ])
})

// Value: protects=issues 172 and 214: the page an ended dw explain left is kept in explain/cleared, with its Record's name,
//   when that Record's folder is gone, and the folder is not made anew; a dw record of that name then saves it from the
//   panel; a clear that keeps such a page keeps the panel's pages beside it, in one second too
//   fails_when=the mark goes without a word, the save makes a new folder under the old name, dw record calls a page missing
//   that it has just saved, or the two kept folders share a name; seam=a clock that stands still for the clear
//   no_claim=who moved the folder
test("the page of an ended dw explain whose Record's folder is gone is kept in the panel's kept pages and named, the folder is not made anew, a dw record of that name saves it from the panel, and a clear in the same second keeps the panel's pages beside it", async () => {
  // Arrange
  const scratch = makePageScratch()
  const record = twoPageRecord(scratch, 'pending-gone', false)
  twoPageRecord(scratch, 'running')
  showThreePages(scratch)
  renameSync(record, `${record}.moved`)
  leaveMark(scratch, record)
  // Act
  const kept = await settle(scratch)
  const [seen, madeAnew] = [isMarked(scratch), existsSync(record)]
  const text = textOf(scratch.at('explain/cleared'), namesIn(scratch.at('explain/cleared'))[0]!, '003.md')
  const named = await scratch.dw('record', 'pending-gone')
  // Assert
  const lines =
    `dw: page 3 belongs to the Record ${record}, which is gone\n` +
    `explainer: page 3 is shown, but the record could not keep it (see above): it is kept in KEPT/003.md. dw explain 'KEPT/003.md' shows it again as a new page and records it, while ${record} is being recorded (dw go 'pending-gone' takes it up)\n`
  expect([kept.status, withoutTimes(kept.stderr, scratch)]).toEqual([0, lines])
  expect([seen, madeAnew, text]).toEqual([false, false, '# 三枚目\n\n本文 3\n'])
  expect([named.status, named.output]).toEqual([0, `recording: ${record}\n`])
  expect(textOf(record, 'pages/03-三枚目.md')).toBe('# 三枚目\n\n本文 3\n')
  // Arrange: the same page waits again, its Record gone again
  rmSync(scratch.at('explain/cleared'), { recursive: true })
  rmSync(scratch.at('record_dir'))
  rmSync(record, { recursive: true })
  showThreePages(scratch)
  leaveMark(scratch, record)
  const { dw } = scratch.call({ now: () => new Date(2026, 0, 1).getTime() })
  // Act
  await clearPanel(dw, '||')
  // Assert
  expect(namesIn(scratch.at('explain/cleared'))).toEqual([
    `pages-20260101-000000-${process.pid}`,
    `pages-20260101-000000-${process.pid}-1`,
  ])
  expect(keptPages(scratch)).toEqual([
    ['003.md', '003.md.record'],
    ['001.html', '001.md', '002.html', '002.md', '003.html', '003.md'],
  ])
})

// Value: protects=issue 210: a pipe where dw reads a file holds no dw: at bridge/state.json the wait for the Bridge ends at
//   its 2 s, and one beside a kept page or at the panel's marks is passed over
//   fails_when=an open waits for the pipe's writer, and with it nearly every command of the session, or dw record with both
//   its locks held; no_claim=who put a pipe there
test("a pipe at the Bridge's state file, at the file beside a kept page or at the panel's own mark holds no dw", async () => {
  // Arrange
  const scratch = makePageScratch()
  scratch.own()
  scratch.write('go-rules', 'generation-1 session-of-the-test\n')
  makePipe(scratch.at('bridge/state.json'))
  const other = makePageScratch()
  makePipe(other.at('explain/.walkthrough'))
  makePipe(other.at('bridge/watch.gen'))
  makePipe(other.at('explain/cleared/pages-20260101-000000-1/003.md.record'))
  const began = Date.now()
  // Act
  const [waited, named] = await Promise.all([scratch.dw('record'), other.dw('record', 'pipes')])
  // Assert
  expect(Date.now() - began).toBeLessThan(10_000)
  expect([waited.status, waited.stdout]).toEqual([0, 'not recording: dw record <name>\n'])
  expect(waited.stderr).toContain('⚠ from dw go: no bridge in this session')
  expect([named.status, named.output]).toEqual([0, `recording: ${other.records}/pipes\n`])
})

// Value: protects=issue 214: a dw record after dw end that could only keep a copy of the page ends with 1 and does not say
//   that the page went into the Record
//   fails_when=the mark that is gone counts as a save: the agent reads that the Record is whole
//   seam=the page's own HTML made unreadable; no_claim=who changed its permissions
test('a dw record after dw end that could only keep a copy of the page ends with 1 and does not call it saved', async () => {
  // Arrange
  const scratch = makePageScratch()
  const record = twoPageRecord(scratch, 'demo', false)
  showThreePages(scratch)
  leaveMark(scratch, record)
  chmodSync(scratch.at('explain/pages/003.html'), 0o000)
  // Act
  const { status, output } = await scratch.dw('record', 'demo')
  // Assert
  expect(status).toBe(1)
  expect(output).not.toContain('went into')
  expect(output).toContain('it is kept in')
  expect(keptPages(scratch)).toEqual([['003.md', '003.md.record']])
})

// Value: protects=issues 169 and 214: dw record after dw end saves the page a dw explain was ended on into the Record it was
//   shown for, also when it refuses the name: the next dw go drops the panel and its mark
//   fails_when=dw record refuses the name before it saves that page, or says that the page went into the Record it was
//   given; no_claim=what the reader does with the refusal
test('dw record after dw end saves the page a dw explain was ended on into its Record, and names no record, also when it is given another Record, which it refuses', async () => {
  // Arrange: as dw end leaves the pointers
  const scratch = makePageScratch()
  const record = twoPageRecord(scratch, 'demo', false)
  const other = twoPageRecord(scratch, 'other', false)
  scratch.write('last_record', record)
  showThreePages(scratch)
  leaveMark(scratch, record)
  // Act
  const own = await scratch.dw('record', 'demo')
  const saved = textOf(record, 'pages/03-三枚目.md')
  const pointers = [isMarked(scratch), existsSync(scratch.at('record_dir'))]
  // Arrange: the page waits again
  rmSync(path.join(record, 'pages/03-三枚目.md'))
  leaveMark(scratch, record)
  // Act
  const refused = await scratch.dw('record', 'other')
  // Assert
  expect([own.status, own.output]).toEqual([
    0,
    `dw record: page 3 went into ${record}, the Record of the walkthrough that ended (dw go 'demo' takes it up)\n`,
  ])
  expect(saved).toBe('# 三枚目\n\n本文 3\n')
  expect(pointers).toEqual([false, false])
  expect([refused.status, refused.output]).toEqual([
    1,
    `dw record: ${other} holds the pages of another walkthrough. Fix: choose another name (dw records lists the names in use).\n`,
  ])
  expect(textOf(record, 'pages/03-三枚目.md')).toBe('# 三枚目\n\n本文 3\n')
  expect(namesIn(path.join(other, 'pages'))).toEqual(['01-一枚目.md', '02-二枚目.md', 'sections.tsv'])
})

// Value: protects=issue 169: after dw end, a save that fails because another dw holds the Record's lock keeps its mark
//   fails_when=the failed save removes it: its retry needs a Record being recorded, dw record refuses the name, and the next
//   dw go drops the page; no_claim=how long a real dw handout holds that lock
test("after dw end, a save of an ended dw explain's page that another dw's lock holds up keeps its mark, and the next dw record saves the page", async () => {
  // Arrange
  const scratch = makePageScratch()
  const record = twoPageRecord(scratch, 'demo', false)
  showThreePages(scratch)
  leaveMark(scratch, record)
  const release = scratch.hold(path.relative(scratch.state, path.join(record, 'pages/.dw-lock')))
  // Act
  const held = await scratch.start(['record', 'demo'], { env: { DW_LOCK_WAIT: '0' } }).done
  const afterFirst = [isMarked(scratch), existsSync(path.join(record, 'pages/03-三枚目.md'))]
  release()
  const free = await scratch.dw('record', 'demo')
  // Assert
  expect([held.status, ...afterFirst]).toEqual([1, true, false])
  expect(held.stderr).toContain(
    "explainer: page 3 is shown, but the record could not keep it (see above): run dw record 'demo' to save it\n",
  )
  expect([free.status, isMarked(scratch)]).toEqual([0, false])
  expect(existsSync(path.join(record, 'pages/03-三枚目.md'))).toBe(true)
})

// Value: protects=issue 169: while the page of an ended dw explain waits for dw record, the commands that change the panel
//   change nothing, so that dw record still finds the build that the mark names
//   fails_when=the rebuild gives the page a build without the mark's id, or a new page takes the mark away
//   seam=the Record's pages folder made read-only for the command; no_claim=what the reader does with the stop
test('after dw end, while the page of an ended dw explain waits for dw record, dw explain and dw explain --rebuild change nothing, and dw record then saves the page and ends with 0', async () => {
  // Arrange
  const waiting = (): { scratch: Scratch; allow: () => void } => {
    const scratch = makePageScratch()
    const record = twoPageRecord(scratch, 'demo', false)
    showThreePages(scratch)
    leaveMark(scratch, record)
    return { scratch, allow: refuseWrites(path.join(record, 'pages')) }
  }
  const [rebuilt, shown] = [waiting(), waiting()]
  const next = shown.scratch.writeAt(path.join(shown.scratch.folder, 'next.md'), '# 次のページ\n')
  // Act
  const stops = await Promise.all([settle(rebuilt.scratch), shown.scratch.dw('explain', next)])
  const panels = [rebuilt, shown].map(({ scratch }) => [
    isMarked(scratch),
    htmlData(scratch, 3)['buildId'],
    existsSync(scratch.at('explain/pages/004.md')),
  ])
  for (const { allow } of [rebuilt, shown]) allow()
  const saves = await Promise.all([rebuilt, shown].map(({ scratch }) => scratch.dw('record', 'demo')))
  // Assert
  expect(stops.map(({ status }) => status)).toEqual([1, 1])
  expect(stops[0].stderr).toContain(
    'explainer: no page was rebuilt: record the page above with dw record first, then run dw explain --rebuild again\n',
  )
  expect(stops[1].stderr).toContain(
    'dw: nothing changed: record the page above with dw record first, then run this command again\n',
  )
  expect(panels).toEqual([
    [true, 'build-3', false],
    [true, 'build-3', false],
  ])
  expect(saves.map(({ status }) => status)).toEqual([0, 0])
  for (const { scratch } of [rebuilt, shown]) {
    expect(namesIn(path.join(scratch.records, 'demo/pages'))).toContain('03-三枚目.md')
  }
})

// Value: protects=the Record after a dw explain was ended before its page took its place in the panel, and a page of the
//   Record that was changed after the mark
//   fails_when=a text the panel never showed is saved under the title it lists, or a later change is written over
//   no_claim=a page changed within the second of its mark (bash compares whole seconds)
test("a mark whose build the panel does not show or list saves nothing, and a record's page changed since its mark stays", async () => {
  // Arrange: a build that never took its place; a Record's page changed later; a page the index does not list
  const unbuilt = makePageScratch()
  showThreePages(unbuilt)
  leaveMark(unbuilt, twoPageRecord(unbuilt), 3, 'build-never-shown')
  const changed = makePageScratch()
  showThreePages(changed)
  leaveMark(changed, twoPageRecord(changed), 2)
  changed.age('explain/.recording', 3600)
  const page = path.join(changed.records, 'demo/pages/02-二枚目.md')
  changed.writeAt(page, '# 二枚目\n\n手で直した本文\n')
  const unlisted = makePageScratch()
  showThreePages(unlisted)
  unlisted.write(
    'explain/index.json',
    '{"current":2,"pages":[{"n":1,"title":"一枚目"},{"n":2,"title":"二枚目"}]}',
  )
  leaveMark(unlisted, twoPageRecord(unlisted))
  // Act
  const ended = await Promise.all([unbuilt, changed, unlisted].map(settle))
  // Assert
  expect(ended.map(({ status }) => status)).toEqual([0, 0, 0])
  for (const scratch of [unbuilt, changed, unlisted]) {
    expect(isMarked(scratch)).toBe(false)
    expect(namesIn(path.join(scratch.records, 'demo/pages'))).toEqual([
      '01-一枚目.md',
      '02-二枚目.md',
      'sections.tsv',
    ])
  }
  expect(readFileSync(page, 'utf8')).toBe('# 二枚目\n\n手で直した本文\n')
})

// Value: protects=the Record when dw explain itself is ended between the panel and the Record and no wait looks after it
//   (Ctrl-C, a wait that was ended too): the next dw explain saves that page before its own
//   fails_when=only the wait of a prepared step saves such a page
//   seam=KILL while dw explain waits for the Record's lock; no_claim=a walkthrough that ends with no further page
test('a dw explain that was ended between the panel and the record has its page saved by the next dw explain', async () => {
  // Arrange
  const scratch = makePageScratch()
  drawPages(scratch)
  const record = scratch.record()
  const pages = path.join(record, 'pages')
  const pending = scratch.writeAt(path.join(scratch.folder, 'pending.md'), '# 途中で終わった\n\n本文\n')
  const after = scratch.writeAt(path.join(scratch.folder, 'after.md'), '# 次のページ\n\n本文\n')
  const release = scratch.hold(path.relative(scratch.state, path.join(pages, '.dw-lock')))
  const explaining = scratch.start(['explain', pending])
  await eventually(() => scratch.read('narration.log')?.includes('途中で終わった'))
  process.kill(explaining.pid, 'SIGKILL')
  await eventually(() => !isRunning(explaining.pid))
  release()
  const marked = isMarked(scratch)
  // Act
  const { status } = await scratch.dw('explain', after)
  // Assert
  expect([marked, status, isMarked(scratch)]).toEqual([true, 0, false])
  expect(namesIn(pages)).toEqual(['01-途中で終わった.md', '02-次のページ.md', 'sections.tsv'])
  expect(scratch.journal().match(/解説 1「途中で終わった」/g)).toHaveLength(1)
})

function isRunning(pid: number): boolean {
  try {
    process.kill(pid, 0)
    return true
  } catch {
    return false
  }
}

// Value: protects=the journal and the Record when the save meets a Record that holds the page already: a page that this
//   showing itself saved gets its row and the handbook back and no second line; an earlier version is replaced; the same
//   text of an earlier showing is filed under its new title with its line
//   fails_when=one showing gets two lines, a correction never reaches the Record, a row or the handbook stays missing, or a
//   page is renamed with no line; no_claim=a page of the same second as its mark (bash compares whole seconds)
test('a pending page the record holds: its own save is finished without a second journal line, an earlier version is replaced, and a page shown again under a new title gets its line', async () => {
  // Arrange: saved after the mark, then its row and the handbook went
  const same = makePageScratch()
  const own = twoPageRecord(same)
  showThreePages(same)
  leaveMark(same, own)
  same.age('explain/.recording', 3600)
  copyFileSync(same.at('explain/pages/003.md'), path.join(own, 'pages/03-三枚目.md'))
  same.writeAt(
    path.join(own, 'journal.md'),
    '# 記録：demo\n- 10:00:00 📖 解説 3「三枚目」 → pages/03-三枚目.md\n',
  )
  // Arrange: the Record has an earlier text of page 2
  const earlier = makePageScratch()
  const corrected = twoPageRecord(earlier)
  showThreePages(earlier)
  leaveMark(earlier, corrected, 2)
  makeOld(path.join(corrected, 'pages/02-二枚目.md'))
  // Arrange: the Record has the same text from long before, and the page has a new title
  const again = makePageScratch()
  const renamed = twoPageRecord(again)
  showThreePages(again)
  copyFileSync(again.at('explain/pages/002.md'), path.join(renamed, 'pages/02-二枚目.md'))
  makeOld(path.join(renamed, 'pages/02-二枚目.md'))
  writeHtml(again, 2, { title: '新しい題', buildId: 'build-new' })
  leaveMark(again, renamed, 2, 'build-new')
  // Act
  const ended = await Promise.all([same, earlier, again].map(settle))
  // Assert
  expect(ended.map(({ status }) => status)).toEqual([0, 0, 0])
  expect([same, earlier, again].map(isMarked)).toEqual([false, false, false])
  expect(lineOfPageThree(own)).toBe(1)
  expect(textOf(own, 'pages/sections.tsv')).toBe('1\t\n2\t\n3\t\n')
  expect(textOf(own, 'handbook.md')).toContain('# 三枚目\n')
  expect(textOf(corrected, 'pages/02-二枚目.md')).toBe('# 二枚目\n\nパネルの本文\n')
  expect(earlier.journal().match(/解説 2「二枚目」/g)).toHaveLength(1)
  expect(namesIn(path.join(renamed, 'pages'))).toEqual(['01-一枚目.md', '02-新しい題.md', 'sections.tsv'])
  expect(again.journal().match(/解説 2「新しい題」/g)).toHaveLength(1)
})

// Value: protects=the word that a pending page could not be saved: one attempt, then the command that records the page, as
//   dw explain names it for a page of its own, and no mark left behind
//   fails_when=the page is lost with no command named, the command drops a given title, or the mark stays and a later dw
//   explain of that page saves its text under this page's title; no_claim=why the Record could not take the page
test('a pending page that cannot be saved is named once with the command that records it, a given title included, and its mark goes', async () => {
  // Arrange: the Record's folder cannot be written, its journal cannot, and a page with a given title cannot be saved
  const ways = [
    { refuses: 'pages', title: undefined, given: '' },
    { refuses: 'journal.md', title: undefined, given: '' },
    { refuses: 'pages', title: '与えた題', given: " --title '与えた題'" },
  ].map(({ refuses, title, given }) => {
    const scratch = makePageScratch()
    const record = twoPageRecord(scratch)
    showThreePages(scratch)
    if (title !== undefined) writeHtml(scratch, 3, { buildId: 'build-3', title })
    leaveMark(scratch, record)
    refuseWrites(path.join(record, refuses))
    return { scratch, record, given }
  })
  // Act
  const ended = await Promise.all(ways.map(({ scratch }) => settle(scratch)))
  // Assert
  ways.forEach(({ scratch, given }, way) => {
    const retry = `dw explain '${scratch.at('explain/pages/003.md')}' --page 3 --record 'demo'${given}`
    const named = ended[way]!.stderr.split('\n').filter((line) =>
      line.startsWith('explainer: page 3 is shown'),
    )
    expect(named).toEqual([
      `explainer: page 3 is shown, but the record could not keep it (see above): record it with: ${retry}`,
    ])
    expect(isMarked(scratch)).toBe(false)
  })
  const saved = ways.map(({ record }) => existsSync(path.join(record, 'pages/03-三枚目.md')))
  expect(saved).toEqual([false, true, false])
})

// Value: protects=a correction that was ended inside its build (its HTML took its place, the index lists the title of
//   before): the Record gets the text under the title that the panel shows
//   fails_when=the title comes from the index; no_claim=what the HUD draws in that state
test('a correction that was ended inside its build is saved under the title of that build', async () => {
  // Arrange
  const scratch = makePageScratch()
  const record = twoPageRecord(scratch)
  showThreePages(scratch)
  scratch.write('explain/pages/002.md', '# 新しい題\n\n直した本文\n')
  writeHtml(scratch, 2, { title: '新しい題', buildId: 'build-new' })
  leaveMark(scratch, record, 2, 'build-new')
  // Act
  const { status } = await settle(scratch)
  // Assert
  expect(status).toBe(0)
  expect(namesIn(path.join(record, 'pages'))).toEqual(['01-一枚目.md', '02-新しい題.md', 'sections.tsv'])
  expect(textOf(record, 'pages/02-新しい題.md')).toBe('# 新しい題\n\n直した本文\n')
})

// Value: protects=the mark across the other commands that hold the explainer's lock: dw record, which renames the Record
//   that the mark names, the rebuild, which gives every page a new build, and the clear, which empties the panel
//   fails_when=one of them goes on with the mark in place: the next dw explain finds a Record that is gone or a build the
//   panel no longer shows, drops the mark, and the page never reaches the Record
//   no_claim=two of these commands at once (the explainer's lock)
test('dw record, dw explain --rebuild and dw explain --clear save a pending page first; dw record and the clear stop when it cannot be saved; a mark that is not whole names no page', async () => {
  // Arrange
  const pending = (number = 3): { scratch: Scratch; record: string } => {
    const scratch = makePageScratch()
    const record = twoPageRecord(scratch)
    showThreePages(scratch)
    leaveMark(scratch, record, number)
    return { scratch, record }
  }
  const [named, rebuilt, cleared, half, notNamed, notCleared] = [
    pending(2),
    pending(),
    pending(),
    pending(),
    pending(),
    pending(),
  ]
  half.scratch.write('explain/.recording', '3\n')
  for (const { record } of [notNamed, notCleared]) refuseWrites(path.join(record, 'journal.md'))
  // Act
  const [, , , , refusedName, refusedClear] = await Promise.all([
    named.scratch.dw('record', 'renamed-with-a-mark'),
    settle(rebuilt.scratch),
    cleared.scratch.dw('explain', '--clear'),
    settle(half.scratch),
    notNamed.scratch.dw('record', 'renamed-after-a-failure'),
    notCleared.scratch.dw('explain', '--clear'),
  ])
  // Assert: saved first
  expect(textOf(named.scratch.records, 'renamed-with-a-mark/pages/02-二枚目.md')).toBe(
    '# 二枚目\n\nパネルの本文\n',
  )
  expect(namesIn(path.join(rebuilt.record, 'pages'))).toContain('03-三枚目.md')
  const [archive = ''] = namesIn(path.join(cleared.record, 'pages'))
  expect(archive).toMatch(/^cleared-/)
  expect(namesIn(path.join(cleared.record, 'pages', archive))).toContain('03-三枚目.md')
  // Assert: no page
  expect(namesIn(path.join(half.record, 'pages'))).toEqual(['01-一枚目.md', '02-二枚目.md', 'sections.tsv'])
  expect([named, rebuilt, cleared, half].map(({ scratch }) => isMarked(scratch))).toEqual([
    false,
    false,
    false,
    false,
  ])
  // Assert: stopped
  expect([refusedName.status, refusedClear.status]).toEqual([1, 1])
  expect(refusedName.stderr).toContain('record it with: dw explain')
  expect(refusedName.stderr).toContain(
    "dw record: the record was not named or started: record the page above first, then run dw record 'renamed-after-a-failure' again\n",
  )
  expect(namesIn(notNamed.scratch.records)).toEqual(['demo'])
  expect(refusedClear.stderr).toContain(
    'dw: explain --clear: nothing was removed: record the page above first, then clear again\n',
  )
  expect(existsSync(notCleared.scratch.at('explain/pages/001.md'))).toBe(true)
  expect(
    namesIn(path.join(notCleared.record, 'pages')).filter((name) => name.startsWith('cleared-')),
  ).toEqual([])
})

// Value: protects=the end of dw wait-user after it ended a prepared page by force, with a lock held by another dw: on the
//   Record's lock (dw handout) the save gives up after about 2 s and names the command that records the page; on the
//   explainer's lock (another dw explain) the wait does not try, and the mark stays for that command
//   fails_when=the wait stands the usual 10 s on either lock, so Stop seems to do nothing, or the page is lost without a
//   word; seam=a prepared page that itself waits for the lock as Stop is pressed; no_claim=the 2 s themselves
test("after a forced end the wait gives up within seconds on a lock another dw holds: the record's with the retry named, the explainer's with the mark kept", async () => {
  // Arrange
  const stopped = async (
    lock: 'record' | 'explainer',
  ): Promise<{ scratch: Scratch; outcome: Outcome; ms: number }> => {
    const scratch = makePageScratch()
    scratch.own()
    scratch.hud()
    const record = twoPageRecord(scratch)
    showThreePages(scratch)
    leaveMark(scratch, record)
    const next = scratch.writeAt(path.join(scratch.folder, 'next.md'), '# 次\n\n本文\n')
    const file = path.join(record, 'pages/.dw-lock')
    scratch.hold(lock === 'record' ? path.relative(scratch.state, file) : 'explain/.dw-lock')
    const waiting = scratch.start([
      'wait-user',
      '--read',
      '読んでください',
      '--until-answered',
      '--then',
      'explain',
      next,
    ])
    const card = await eventually(() => scratch.read('ask.json'), 20_000)
    const { id } = JSON.parse(card) as { id: string }
    scratch.write(`ask-answer.${id}`, `${id} ok\n`)
    // The step has fetched its libraries: it asks for the lock next
    await eventually(() => scratch.calls('curl').length >= 5, 20_000)
    await new Promise((go) => setTimeout(go, 500))
    // Act
    scratch.write('bridge/stop', 'on\n')
    const began = Date.now()
    const outcome = await waiting.done
    return { scratch, outcome, ms: Date.now() - began }
  }
  const [record, explainer] = await Promise.all([stopped('record'), stopped('explainer')])
  // Assert
  expect([record.outcome.status, explainer.outcome.status]).toEqual([130, 130])
  expect(record.outcome.output).toContain(
    `record it with: dw explain '${record.scratch.at('explain/pages/003.md')}' --page 3 --record 'demo'`,
  )
  expect(isMarked(record.scratch)).toBe(false)
  expect(isMarked(explainer.scratch)).toBe(true)
  for (const { scratch, ms } of [record, explainer]) {
    expect(existsSync(path.join(scratch.records, 'demo/pages/03-三枚目.md'))).toBe(false)
    expect(ms).toBeLessThan(6000)
  }
})
