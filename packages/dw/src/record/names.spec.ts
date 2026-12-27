import { spawnSync } from 'node:child_process'
import { chmodSync, existsSync, readdirSync, readFileSync, renameSync, rmSync, symlinkSync } from 'node:fs'
import path from 'node:path'

import { expect, onTestFinished, test } from 'vitest'

import { hudProgram } from '../hud/program.ts'
import { drawPages, listedPages, makePageScratch, namesIn, said, twoPageRecord } from '../testing/panel.ts'
import { runs } from '../testing/runs.ts'
import { eventually, SESSION, type Scratch } from '../testing/scratch.ts'
import { readyToStart, type Around } from '../testing/walkthrough.ts'
import { record as dwRecord } from './command.ts'

/** A scratch folder without a network in which a walkthrough can start. */
function ready(around: Around = {}): Scratch {
  const scratch = makePageScratch()
  readyToStart(scratch, around)
  return scratch
}

/** Writes a file of a Record. Gives the Record's folder. */
function writeInRecord(scratch: Scratch, record: string, name: string, text: string): string {
  scratch.writeAt(path.join(scratch.records, record, name), text)
  return path.join(scratch.records, record)
}

/** Another session's walkthrough runs. */
function anotherRuns(scratch: Scratch): void {
  scratch.write('bridge/owner', 'session-running')
}

/** The name of the Record that the walkthrough is kept in; undefined for none. */
const recording = (scratch: Scratch): string | undefined => {
  const folder = scratch.read('record_dir')
  return folder === undefined ? undefined : path.basename(folder)
}

/** Every file of a Record with its text. */
const contentOf = (record: string): Record<string, string> =>
  Object.fromEntries(
    readdirSync(record, { recursive: true, encoding: 'utf8' })
      .filter((name) => !name.endsWith('.dw-lock') && path.extname(name) !== '')
      .toSorted()
      .map((name) => [name, readFileSync(path.join(record, name), 'utf8')]),
  )

/** How often the HUD's program was compiled. */
const builds = (scratch: Scratch): number => scratch.calls('swiftc').length

/** Has the next command build the HUD first, with DOING while it does: shell text, in the folder of the Records. */
function whileBuilding(scratch: Scratch, doing: string): void {
  const { file } = hudProgram(scratch.call().dw)!
  if (scratch.read('next-program') === undefined) scratch.write('next-program', readFileSync(file, 'utf8'))
  rmSync(`${file}.sources`, { force: true })
  scratch.program(
    'swiftc',
    `cd '${scratch.records}'; ${doing}; cp "$DW_HOME/next-program" "\${!#}"; chmod +x "\${!#}"`,
  )
}

// Value: protects=issue 210: the command in a Fix line is one a shell takes as it stands, the Record keeps the spelling that
//   dw explain … --record names, and after dw end the way back into the Record is named
//   fails_when=dw go Demo Walkthrough runs on two words, record_dir takes the other spelling, or the ended walkthrough's own
//   Record is called another walkthrough's; no_claim=a disk that tells Demo from demo
test("the folder check quotes the name in its Fix lines, dw record keeps the spelling of the record it names again, so the retry dw explain --record prints is taken, and after dw end it names dw go for the walkthrough's own Record", async () => {
  // Arrange: a whole Record whose name has a blank, and a walkthrough kept in demo with one page
  const scratch = ready()
  const spaced = twoPageRecord(scratch, 'Demo Walkthrough', false)
  const record = scratch.record('demo')
  const text = scratch.writeAt(path.join(scratch.folder, 'page.md'), '# 一枚目\n\n記録し直す本文\n')
  drawPages(scratch)
  await scratch.dw('explain', text)
  // Act
  const start = await scratch.dw('start', '--name', 'Demo Walkthrough')
  const named = await scratch.dw('record', 'Demo')
  const spelling = scratch.read('record_dir')
  // Act: the retry that dw prints for a page its Record could not keep
  const page = path.join(record, 'pages/01-一枚目.md')
  rmSync(page)
  const retry = await scratch.dw(
    'explain',
    scratch.at('explain/pages/001.md'),
    '--page',
    '1',
    '--record',
    'demo',
  )
  // Act: after dw end
  rmSync(scratch.at('record_dir'))
  const ended = await scratch.dw('record', 'demo')
  // Assert
  expect([start.status, start.output]).toEqual([
    1,
    `dw start: ${spaced} is a Record with pages. Fix: run dw go 'Demo Walkthrough' to take it up, or use another name.\n`,
  ])
  expect([named.status, spelling]).toEqual([0, record])
  expect([said({ output: retry.stderr }), readFileSync(page, 'utf8')]).toEqual([
    '',
    '# 一枚目\n\n記録し直す本文\n',
  ])
  expect([ended.status, ended.output]).toEqual([
    1,
    `dw record: ${record} is the Record of the walkthrough that ended. Fix: run dw go 'demo' to take it up, or choose another name (dw records lists the names in use).\n`,
  ])
})

const noJournal = (command: string, folder: string): string =>
  `dw ${command}: ${folder} holds pages but no journal.md. Fix: put its journal.md back and run dw go '${path.basename(folder)}', or use another name.\n`

// Value: protects=issue 207: the pages of an earlier Record are never replaced: a dw record that would rename it into the name
//   a start takes waits for that start, and dw go looks at the folder again once its build is done
//   fails_when=dw record renames under the explainer's lock alone, or the start skips the look after the build
//   seam=a HUD that comes up when the test says so, and a compiler that changes the folder; no_claim=how long a start takes
test('a dw record that renames the running Record into the name a start switches to waits for that start and names nothing, and dw go looks at the folder again after its build', async () => {
  // Arrange
  const scratch = ready({ hud: 'until [ -e "$1/hud-may-come" ]; do sleep 0.02; done' })
  const running = twoPageRecord(scratch, 'running')
  // Act: the start holds bridge.lock until its HUD is up
  const starting = scratch.start(['start', '--name', 'renamed'])
  await eventually(() => scratch.hudStarts().length === 1)
  const naming = runs(scratch, (dw) => dwRecord(dw, ['renamed']))
  const waited = await Promise.race([naming.waits.then(() => true), naming.done.then(() => false)])
  scratch.write('hud-may-come', '')
  const [started, named] = await Promise.all([starting.done, naming.done])
  const after = [recording(scratch), namesIn(path.join(running, 'pages'))]
  const renamed = namesIn(path.join(scratch.records, 'renamed/pages'))
  // Act: the journal goes during the build, then pages come
  whileBuilding(scratch, 'rm running/journal.md')
  const gone = await scratch.dw('go', 'running')
  whileBuilding(scratch, "mkdir -p late/pages; echo '# 途中' > late/pages/01-途中.md")
  const late = await scratch.dw('go', 'late')
  // Assert
  expect([started.status, waited, named.status]).toEqual([0, true, 1])
  expect(after).toEqual(['renamed', ['01-一枚目.md', '02-二枚目.md', 'sections.tsv']])
  expect(renamed).toEqual([])
  expect([gone.status, late.status, recording(scratch)]).toEqual([1, 1, 'renamed'])
  expect(said({ output: gone.output })).toContain(noJournal('go', running))
  expect(said({ output: late.output })).toContain(noJournal('go', path.join(scratch.records, 'late')))
})

// Value: protects=issue 207: a name that is no folder's writes nothing, and a page that no list shows is still a page
//   fails_when=../x or a line break names a Record, or the new page 1 replaces a page whose name ends in .MD (this disk takes
//   it for the .md file) or one in a pages/ that cannot be listed; no_claim=a disk that tells .md from .MD
test('dw start --name and dw record refuse a name that is no plain folder name before anything is written, and a folder whose page ends in .MD or whose pages/ cannot be listed', async () => {
  // Arrange
  const scratch = ready()
  scratch.own()
  writeInRecord(scratch, 'md-only', 'pages/01-一枚目.MD', '# 一枚目\n')
  const closed = path.join(writeInRecord(scratch, 'closed', 'pages/01-一枚目.md', '# 一枚目\n'), 'pages')
  chmodSync(closed, 0o000)
  onTestFinished(() => chmodSync(closed, 0o755))
  const status = async (...args: string[]): Promise<number> => (await scratch.dw(...args)).status
  // Act
  const names = [
    await status('start', '--name', '../x'),
    await status('start', '--name', '.x'),
    await status('record', 'a\nb'),
  ]
  const written = [readdirSync(scratch.records).toSorted(), readdirSync(scratch.config)]
  const hidden = []
  for (const name of ['md-only', 'closed'])
    hidden.push(await status('start', '--name', name), await status('record', name))
  // Assert
  expect(names).toEqual([2, 2, 2])
  expect(written).toEqual([['closed', 'md-only'], ['walkthroughs']])
  expect(hidden).toEqual([1, 1, 1, 1])
  expect(recording(scratch)).toBeUndefined()
})

// Value: protects=issue 206: a page that a dw left set aside comes back under its number before the panel does, so the next
//   page takes no number of the Record's; what dw go cannot put back or list ends it before anything ends
//   fails_when=the resume goes by the listed pages alone: the next page takes number 2, and its save replaces the page set aside
//   seam=a Record with the left-over of an ended dw; no_claim=who ended that dw
test('dw go puts back a page a dw set aside before it restores the panel, and refuses a Record whose page it cannot put back or list, or whose pages/ is a link', async () => {
  // Arrange: page 1 in place, page 2 only where a dw set it aside
  const scratch = ready()
  const record = writeInRecord(scratch, 'aside', 'journal.md', '# 記録：aside\n')
  writeInRecord(scratch, 'aside', 'pages/01-一枚目.md', '# 一枚目\n\n本文 1\n')
  writeInRecord(scratch, 'aside', 'pages/.02.aside.4242.0', '# 二枚目\n\n本文 2\n')
  drawPages(scratch)
  // Act
  const taken = await scratch.dw('go', 'aside')
  const panel = listedPages(scratch).map(({ n }) => n)
  await scratch.dw('explain', scratch.writeAt(path.join(scratch.folder, 'third.md'), '# 三枚目\n\n本文 3\n'))
  // Arrange: Records that dw go has to refuse while another walkthrough runs
  anotherRuns(scratch)
  for (const name of ['stuck', 'md-page', 'closed', 'linked'])
    writeInRecord(scratch, name, 'journal.md', `# 記録：${name}\n`)
  const stuck = writeInRecord(scratch, 'stuck', 'pages/.02.aside.4242.0', '# 二枚目\n')
  // With its lock file there, only the page's own rename fails
  writeInRecord(scratch, 'stuck', 'pages/.dw-lock', '')
  writeInRecord(scratch, 'md-page', 'pages/01-一枚目.MD', '# 一枚目\n')
  const closed = writeInRecord(scratch, 'closed', 'pages/01-一枚目.md', '# 一枚目\n')
  symlinkSync(path.join(closed, 'pages'), path.join(scratch.records, 'linked/pages'))
  chmodSync(path.join(stuck, 'pages'), 0o555)
  chmodSync(path.join(closed, 'pages'), 0o000)
  onTestFinished(() => [stuck, closed].forEach((folder) => chmodSync(path.join(folder, 'pages'), 0o755)))
  // Act
  const refused = []
  for (const name of ['stuck', 'md-page', 'closed', 'linked']) refused.push(await scratch.dw('go', name))
  // Assert
  expect([taken.status, panel]).toEqual([0, [1, 2]])
  expect(contentOf(record)).toMatchObject({
    'pages/02-二枚目.md': '# 二枚目\n\n本文 2\n',
    'pages/03-三枚目.md': '# 三枚目\n\n本文 3\n',
  })
  expect(refused.map(({ status }) => status)).toEqual([1, 1, 1, 1])
  expect(refused[0]!.stderr).toContain(
    `dw go: ${stuck}/pages holds a page a dw set aside (.02.aside.4242.0) that could not be put back under its number. Fix: rename it to NN-<title>.md, then run dw go 'stuck' again.\n`,
  )
  expect([scratch.read('bridge/owner'), recording(scratch)]).toEqual(['session-running', 'aside'])
  expect(namesIn(path.join(stuck, 'pages'))).toEqual(['.02.aside.4242.0'])
})

/** Two folders with a page and no journal; no list holds the page of the second, as its name has a line break. */
function pagesWithoutJournal(): Scratch {
  const scratch = ready()
  writeInRecord(scratch, 'kept', 'pages/01-一枚目.md', '# 一枚目\n')
  writeInRecord(scratch, 'odd', 'pages/01-一枚\n目.md', '# 一枚目\n')
  whileBuilding(scratch, ':')
  return scratch
}

// Value: protects=a page whose journal is missing: the first page of a new walkthrough would take its place
//   fails_when=the missing journal alone makes the folder a new Record; no_claim=how a journal goes missing
test('dw go and a start under a name refuse a folder that holds pages and no journal, before any build, and leave its page', async () => {
  // Arrange
  const scratch = pagesWithoutJournal()
  // Act
  const outcomes = [
    await scratch.dw('go', 'kept'),
    await scratch.dw('go', 'odd'),
    await scratch.dw('start', '--name', 'kept'),
  ]
  // Assert
  const [kept, odd] = [path.join(scratch.records, 'kept'), path.join(scratch.records, 'odd')]
  expect(outcomes.map(({ status, output }) => [status, output])).toEqual([
    [1, noJournal('go', kept)],
    [1, noJournal('go', odd)],
    [1, noJournal('start', kept)],
  ])
  expect([builds(scratch), scratch.read('bridge/owner')]).toEqual([0, undefined])
  expect(contentOf(kept)).toEqual({ 'pages/01-一枚目.md': '# 一枚目\n' })
  expect(contentOf(odd)).toEqual({ 'pages/01-一枚\n目.md': '# 一枚目\n' })
})

// Value: protects=the refusal itself; fails_when=its answer is the status of the write: a line that nobody can read then means
//   "start here"; seam=standard error is closed
test('dw go refuses the folder also when it cannot write why', () => {
  // Arrange
  const scratch = pagesWithoutJournal()
  // Act
  const { status } = spawnSync(
    '/bin/bash',
    ['-c', 'exec "$0" go kept 2>&-', path.join(scratch.plugin, 'scripts/dw')],
    { env: scratch.env as NodeJS.ProcessEnv, stdio: 'ignore' },
  )
  // Assert
  expect([status, builds(scratch)]).toEqual([1, 0])
})

// Value: protects=issue 169: a start under a name takes no folder with pages for a new Record, and ends nothing for it; the
//   agent reads the fix and not the lock's "run the command again"
//   fails_when=the journal alone makes the folder a new Record, --pages-of skips the look, a page set aside does not count, the
//   look comes before the build alone, or only once bridge.lock is had
//   seam=a compiler that saves a page into the folder, as a prepared step of the running walkthrough could
//   no_claim=the HUD and agent-desktop's session
test('a start under a name ends with 1 on a folder that holds pages (a Record, also at once while another dw holds bridge.lock, with --pages-of, a page set aside, a page saved during the build) and leaves it and the running walkthrough alone; dw go refuses the page set aside too, before the build, and still takes the Record up', async () => {
  // Arrange
  const scratch = ready()
  anotherRuns(scratch)
  const whole = twoPageRecord(scratch, 'whole', false)
  const aside = path.dirname(
    path.dirname(scratch.writeAt(path.join(scratch.records, 'aside/pages/.01.aside.4242.0'), '# 一枚目\n')),
  )
  const late = writeInRecord(scratch, 'late', 'journal.md', '# 記録：late\n')
  const before = contentOf(whole)
  whileBuilding(scratch, "mkdir -p late/pages; echo '# 途中' > late/pages/01-途中.md")
  // Act
  const start = (...args: string[]): ReturnType<Scratch['dw']> => scratch.dw('start', '--name', ...args)
  const plain = await start('whole')
  const release = scratch.hold('bridge/bridge.lock')
  const locked = await scratch.start(['start', '--name', 'whole'], { env: { DW_LOCK_WAIT: '0' } }).done
  release()
  const outcomes = [
    plain,
    locked,
    await start('whole', '--pages-of', scratch.folder),
    await start('aside'),
    await scratch.dw('go', 'aside'),
  ]
  const buildsBefore = builds(scratch)
  const during = await start('late')
  const left = [scratch.read('bridge/owner'), contentOf(whole), builds(scratch)]
  // Act: the ways that are open
  const back = await scratch.dw('go', 'whole')
  const fresh = await scratch.dw('go', 'fresh')
  // Assert
  const isRecord = (folder: string): string =>
    `dw start: ${folder} is a Record with pages. Fix: run dw go '${path.basename(folder)}' to take it up, or use another name.\n`
  expect(outcomes.map(({ status, output }) => [status, output])).toEqual([
    [1, isRecord(whole)],
    [1, isRecord(whole)],
    [1, isRecord(whole)],
    [1, noJournal('start', aside)],
    [1, noJournal('go', aside)],
  ])
  expect([buildsBefore, during.status]).toEqual([0, 1])
  expect(during.output).toContain(isRecord(late))
  expect(left).toEqual(['session-running', before, 1])
  expect([back.status, fresh.status]).toEqual([0, 0])
  expect(back.stdout).toContain('resumed:  2 page(s) back in the explainer')
  expect(fresh.stdout).toContain(`record:   ${path.join(scratch.records, 'fresh')}\n`)
})

// Value: protects=issue 169: dw record gives the running walkthrough no folder with another one's pages: its next page would take
//   the place of the page of that number; the Record being recorded is still named again, in any spelling
//   fails_when=a journal is written into such a folder, a page set aside or half cleared does not count, the Record is told by
//   its path's text, or dw end leaves a Record that dw record takes for the walkthrough's own; no_claim=a folder without pages
test("dw record ends with 1 and writes nothing on a folder that holds another walkthrough's pages (with or without a journal, a page set aside or one half cleared, or after dw end), and still names the Record being recorded, also in another spelling of its folder's name", async () => {
  // Arrange: the walkthrough is kept in current, and its panel has one page
  const scratch = ready()
  scratch.own()
  const current = scratch.record('current')
  scratch.write('last_record', current)
  scratch.write('explain/pages/001.md', '# 一枚目\n')
  scratch.write('explain/index.json', '{"current":1,"pages":[{"n":1,"title":"一枚目","step":""}]}')
  const folders = [
    writeInRecord(scratch, 'loose', 'pages/01-別の一枚目.md', '# 別の一枚目\n'),
    twoPageRecord(scratch, 'other', false),
    writeInRecord(scratch, 'aside', 'pages/.01.aside.4242.0', '# 別の一枚目\n'),
    writeInRecord(scratch, 'clearing', 'pages/.1.clearing.4242', '# 別の一枚目\n'),
  ]
  const content = (): string[][] => folders.map((folder) => readdirSync(folder).toSorted())
  const before = content()
  // Act
  const refused = []
  for (const folder of folders) refused.push(await scratch.dw('record', path.basename(folder)))
  const pointers = [scratch.read('record_dir'), scratch.read('last_record')]
  const untouched = [content(), namesIn(path.join(current, 'pages'))]
  // Act: the Record being recorded, then in another spelling, then once dw end has let go of it
  const again = await scratch.dw('record', 'current')
  const pages = namesIn(path.join(current, 'pages'))
  const spelled = await scratch.dw('record', 'CURRENT')
  renameSync(scratch.at('record_dir'), scratch.at('ended'))
  const ended = await scratch.dw('record', 'current')
  // Assert
  expect(refused.map(({ status, output }) => [status, output])).toEqual(
    folders.map((folder) => [
      1,
      `dw record: ${folder} holds the pages of another walkthrough. Fix: choose another name (dw records lists the names in use).\n`,
    ]),
  )
  expect(pointers).toEqual([current, current])
  expect(untouched).toEqual([before, []])
  expect([again.status, pages]).toEqual([0, ['01-一枚目.md', 'sections.tsv']])
  expect([spelled.status, spelled.stderr]).toEqual([0, ''])
  expect([ended.status, existsSync(scratch.at('record_dir'))]).toEqual([1, false])
  expect(scratch.read('bridge/owner')).toBe(SESSION)
})
