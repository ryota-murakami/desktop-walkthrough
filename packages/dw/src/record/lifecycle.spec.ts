import { execFileSync, spawn } from 'node:child_process'
import {
  chmodSync,
  cpSync,
  existsSync,
  mkdirSync,
  readFileSync,
  renameSync,
  rmdirSync,
  rmSync,
  symlinkSync,
  utimesSync,
  watch,
} from 'node:fs'
import path from 'node:path'

import { expect, onTestFinished, test } from 'vitest'

import {
  drawPages,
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
import { eventually, SESSION, type Outcome, type Scratch, standWhile } from '../testing/scratch.ts'
import { go, readyToStart } from '../testing/walkthrough.ts'

/*
 * The panel and the Records across the start and the end of a walkthrough: dw go, dw start and dw end as programs, with a
 * stand-in for the HUD's program. No test here uses `scratch.hud`: dw go and dw end end the process of the HUD that runs.
 */

const textOf = (...parts: string[]): string => readFileSync(path.join(...parts), 'utf8')

const wordOf = (scratch: Scratch, name: string): string | undefined => scratch.read(name)?.trim()

const lineOfPageThree = (record: string): number =>
  (textOf(record, 'journal.md').match(/Explainer のページ 3「三枚目」/g) ?? []).length

/** The walkthrough of another session is on, and shows three pages, of which its Record has two. */
function anotherWalkthrough(scratch: Scratch, session: string): string {
  const record = twoPageRecord(scratch, 'running')
  scratch.write('bridge/owner', session)
  scratch.write('explain/.walkthrough', 'gen-old\n')
  scratch.write('bridge/watch.gen', 'gen-old\n')
  showThreePages(scratch)
  return record
}

/** Waits until a `dw` has fetched its libraries: what it does next is to ask for its locks. */
async function pastLibraries(scratch: Scratch, calls: number): Promise<void> {
  await eventually(() => scratch.calls('curl').length >= calls, 20_000)
  await new Promise((later) => setTimeout(later, 700))
}

test('dw handout without a name exports the running record, else the last one, else the newest journal', async () => {
  // Arrange: Records without a page: the export names the one it takes and ends
  const scratch = makePageScratch()
  for (const name of ['older', 'pointed', 'running', 'newer']) {
    const journal = scratch.writeAt(path.join(scratch.records, name, 'journal.md'), `# 記録：${name}\n`)
    const day = new Date(2026, 10, name === 'newer' ? 2 : 1)
    utimesSync(journal, day, day)
  }
  const exported = async (): Promise<string> => (await scratch.dw('handout')).stdout.split('\n')[0]!
  // Act
  const newest = await exported()
  scratch.write('last_record', path.join(scratch.records, 'pointed'))
  const last = await exported()
  scratch.write('record_dir', path.join(scratch.records, 'running'))
  const running = await exported()
  // Assert
  expect([newest, last, running]).toEqual([
    `handout: record newer (${scratch.records}/newer)`,
    `handout: record pointed (${scratch.records}/pointed)`,
    `handout: record running (${scratch.records}/running)`,
  ])
})

// Value: protects=issue 80: with no DW_CONFIG, dw keeps its Records under ~/.config/desktop-walkthrough
//   fails_when=the default reads XDG_CONFIG_HOME: dw records lists, and dw go writes, another folder than the Bridge and the
//   rule files use; no_claim=any command but dw records
test('dw records lists the folder under ~/.config/desktop-walkthrough, though XDG_CONFIG_HOME names another', async () => {
  // Arrange
  const scratch = makePageScratch()
  const other = path.join(scratch.folder, 'xdg')
  const mine = path.join(scratch.home, '.config/desktop-walkthrough/walkthroughs/in-home-config')
  mkdirSync(mine, { recursive: true })
  mkdirSync(path.join(other, 'desktop-walkthrough/walkthroughs/in-xdg-config'), { recursive: true })
  // Act
  const { output } = await scratch.start(['records'], { env: { DW_CONFIG: '', XDG_CONFIG_HOME: other } }).done
  // Assert
  expect(output).toBe(`in-home-config\t0 pages\t${mine}\n`)
})

// Value: protects=issue 172: dw go saves the page an ended dw explain left out of the running walkthrough's Record before it
//   drops the panel; while another dw holds the explainer's lock it ends with 1 and ends nothing; and it saves before it
//   looks at the folder: a start under the name of a Record whose only page was that one is refused
//   fails_when=the mark goes with the panel's pages, the panel is replaced under another dw, or the look at the folder comes
//   first (the new walkthrough's page 1 then replaces the page just saved); no_claim=who ended the dw explain
test("dw go saves the page of an ended dw explain into the running walkthrough's Record before it drops the panel, ends nothing while another dw holds the explainer's lock, and looks at the folder after the save", async () => {
  // Arrange
  const scratch = makePageScratch()
  readyToStart(scratch)
  const record = anotherWalkthrough(scratch, 'sess-running')
  leaveMark(scratch, record)
  const release = scratch.hold('explain/.dw-lock')
  // Act: while another dw holds the explainer's lock
  const held = await go(scratch, 'fresh', { DW_LOCK_WAIT: '0' })
  const untouched = [
    wordOf(scratch, 'bridge/owner'),
    wordOf(scratch, 'record_dir'),
    listedPages(scratch).length,
    isMarked(scratch),
  ]
  // Act: once the lock is free
  release()
  const started = await go(scratch, 'fresh')
  const saved = [textOf(record, 'pages/03-三枚目.md'), lineOfPageThree(record), isMarked(scratch)]
  // Arrange: a walkthrough whose Record lacks the only page its panel shows
  const own = scratch.record('only-pending')
  scratch.write('explain/pages/001.md', '# 最初の一枚\n')
  writeHtml(scratch, 1, { buildId: 'build-1' })
  scratch.write('explain/index.json', '{"current":1,"pages":[{"n":1,"title":"最初の一枚"}]}')
  leaveMark(scratch, own, 1)
  // Act: a start under that Record's name
  const refused = await scratch.dw('start', '--name', 'only-pending')
  // Assert
  expect(held.status).toBe(1)
  expect(untouched).toEqual(['sess-running', record, 3, true])
  expect(started.status).toBe(0)
  expect(saved).toEqual(['# 三枚目\n\n本文 3\n', 1, false])
  expect([refused.status, said({ output: refused.stderr })]).toEqual([
    1,
    `dw start: ${own} is a Record with pages. Fix: run dw go 'only-pending' to take it up, or use another name.\n`,
  ])
  expect(textOf(own, 'pages/01-最初の一枚.md')).toBe('# 最初の一枚\n')
})

/**
 * Starts a `dw` of the session sess-old and gives its end once it has begun: it has read whose panel it is, and then says
 * the warning that is left for it.
 *
 * @param hold - Its standard input, the page `late.md`, comes once this file is gone.
 */
async function beginsInEarlier(
  scratch: Scratch,
  args: string[],
  hold?: string,
): Promise<{ done: Promise<Outcome> }> {
  scratch.write('go-notice', 'gen-old sess-old\nbegun\n')
  if (hold !== undefined) scratch.writeAt(hold, '')
  const wait = `{ ${standWhile('[ -e "$HOLD" ]')}; cat '${scratch.folder}/late.md'; }`
  const command = [path.join(scratch.plugin, 'scripts/dw'), ...args].map((word) => `'${word}'`).join(' ')
  const child = spawn('/bin/bash', ['-c', hold === undefined ? `exec ${command}` : `${wait} | ${command}`], {
    env: {
      ...scratch.env,
      CLAUDE_CODE_SESSION_ID: 'sess-old',
      DW_LOCK_WAIT: '60',
      HOLD: hold ?? '',
    } as NodeJS.ProcessEnv,
    stdio: ['ignore', 'pipe', 'pipe'],
  })
  let [stdout, stderr] = ['', '']
  child.stdout.on('data', (text: Buffer) => (stdout += text.toString()))
  child.stderr.on('data', (text: Buffer) => (stderr += text.toString()))
  const done = new Promise<Outcome>((resolve) => {
    child.on('close', (code) => resolve({ status: code ?? 1, stdout, stderr, output: stdout + stderr }))
  })
  await eventually(() => stderr.includes('begun'), 20_000)
  return { done }
}

const TAKEN_OVER = "the panel's walkthrough ended, or another one started, while this command waited"
const STARTING = 'a walkthrough is starting (or its dw go was ended on the way: then run dw go again)'

// Value: protects=issue 172: a command of the earlier walkthrough that waited while another session's dw go took up a Record
//   changes nothing once it goes on, and names no Record; one in the middle of that dw go is told that a walkthrough is
//   starting
//   fails_when=the late page takes the next number of the panel that was restored, 3, and replaces page 3 of the earlier
//   Record, or goes into the Record that was taken up; a clear empties that panel and leaves its Record's pages; or dw record
//   renames whatever Record is being recorded once it has the lock
//   seam=dw go stands still as it fetches the libraries with the explainer's lock held, and as it starts its agent-desktop
//   session, which is before it names its Record; no_claim=how often two sessions meet there
test("a dw explain of the earlier walkthrough, a page or a clear, that waited for another session's dw go changes nothing in either Record or the new panel, and neither does one in the middle of that dw go; a dw record that waited names nothing; after that dw go the next page is taken", async () => {
  // Arrange
  const scratch = makePageScratch()
  readyToStart(scratch)
  drawPages(scratch)
  const earlier = anotherWalkthrough(scratch, 'sess-old')
  cpSync(scratch.at('explain/pages/003.md'), path.join(earlier, 'pages/03-三枚目.md'))
  const taken = twoPageRecord(scratch, 'taken-up', false)
  // A HUD that the user quit: the late page of the earlier walkthrough starts none
  scratch.write('hud-closed-by-user', '')
  const late = scratch.writeAt(path.join(scratch.folder, 'late.md'), '# 遅れたページ\n')
  const session = pauseAt(scratch, 'session')
  scratch.program(
    'agent-desktop',
    `if [ "$1 $2" = "session start" ]; then : > "${session.env['HOLD']}.reached"
  ${standWhile(`[ -e "${session.env['HOLD']}" ]`)}
fi
echo '{"ok":true,"data":{}}'`,
  )
  // Two pages of the earlier walkthrough have begun, and their text comes later
  const waits = path.join(scratch.folder, 'hold-waiting')
  const sleeps = path.join(scratch.folder, 'hold-sleeping')
  const waitingPage = await beginsInEarlier(scratch, ['explain', '-'], waits)
  const sleepingPage = await beginsInEarlier(scratch, ['explain', '-'], sleeps)
  // Act: another session's dw go has taken the earlier panel away and holds both locks
  const restoring = pauseAt(scratch, 'restoring', 'explain/index.json')
  const starting = go(scratch, 'taken-up', restoring.env)
  await restoring.reached()
  rmSync(waits)
  const waitingClear = await beginsInEarlier(scratch, ['explain', '--clear'])
  const waitingName = await beginsInEarlier(scratch, ['record', 'late-name'])
  restoring.goOn()
  // Act: in the middle of the start, once the panel is the new walkthrough's
  await session.reached()
  await eventually(() => scratch.read('hud.pid') !== undefined, 20_000)
  const middleClear = await scratch.dw('explain', '--clear')
  const middlePage = await scratch.dw('explain', late)
  session.goOn()
  const started = await starting
  // Act: the start is over
  rmSync(sleeps)
  const [page, sleeping, clear, name] = await Promise.all([
    waitingPage.done,
    sleepingPage.done,
    waitingClear.done,
    waitingName.done,
  ])
  const unchanged = [
    namesIn(path.join(earlier, 'pages')),
    namesIn(path.join(taken, 'pages')),
    listedPages(scratch).map(({ title }) => title),
    wordOf(scratch, 'record_dir'),
  ]
  const next = await scratch.dw('explain', late)
  // Assert
  expect(started.status).toBe(0)
  const last = ({ status, stderr }: Outcome): unknown[] => [status, stderr.trimEnd().split('\n').at(-1)]
  expect([page, sleeping, clear, name].map(last)).toEqual([
    [1, `dw: ${TAKEN_OVER}: nothing changed`],
    [1, `dw: ${TAKEN_OVER}: nothing changed`],
    [1, `dw: explain --clear: nothing was removed: ${TAKEN_OVER}`],
    [1, `dw record: the record was not named or started: ${TAKEN_OVER}`],
  ])
  expect([middleClear, middlePage].map(last)).toEqual([
    [1, `dw: explain --clear: nothing was removed: ${STARTING}`],
    [1, `dw: ${STARTING}: nothing changed`],
  ])
  expect(unchanged).toEqual([
    ['01-一枚目.md', '02-二枚目.md', '03-三枚目.md', 'sections.tsv'],
    ['01-一枚目.md', '02-二枚目.md', 'sections.tsv'],
    ['一枚目', '二枚目'],
    taken,
  ])
  expect(next.status).toBe(0)
  expect(namesIn(path.join(taken, 'pages'))).toContain('03-遅れたページ.md')
})

// Value: protects=issue 172: a dw explain --clear that waits up to 2 s for the Bridge before it begins changes nothing when
//   another walkthrough takes the panel in that time
//   fails_when=the panel is first read once that wait is over: the clear empties the other one's panel and Record
//   seam=a go-rules file whose Bridge never answers, and the other start's watch.gen once dw took that file, which it does
//   after its first look at the panel and before the wait
test('a dw explain --clear that waited for the Bridge while another walkthrough took the panel removes nothing', async () => {
  // Arrange
  const scratch = makePageScratch()
  scratch.own()
  twoPageRecord(scratch)
  showThreePages(scratch)
  scratch.write('explain/.walkthrough', 'generation-1\n')
  scratch.write('go-rules', `generation-1 ${SESSION}\n`)
  // Act
  const clearing = scratch.dw('explain', '--clear')
  await eventually(() => scratch.read('go-rules') === undefined, 20_000)
  scratch.write('bridge/watch.gen', 'gen-new\n')
  const { status, output } = await clearing
  // Assert
  expect([status, output]).toEqual([1, `dw: explain --clear: nothing was removed: ${TAKEN_OVER}\n`])
  expect(listedPages(scratch)).toHaveLength(3)
})

// Value: protects=issue 207: a dw go that takes up a Record looks again under bridge.lock whether it is there: one that a dw
//   record gave another name in between ends dw go with 1 before anything ends, and no empty Record takes its old name
//   fails_when=the start goes on with the name alone: the running walkthrough ends for an empty new Record
//   seam=the Record moved away while dw go waits for bridge.lock, and while it fetches the libraries; no_claim=who moved it
test('dw go on a Record that another dw named anew at that moment ends nothing and makes no empty Record', async () => {
  // Arrange
  const scratch = makePageScratch()
  readyToStart(scratch)
  const record = twoPageRecord(scratch, 'demo', false)
  scratch.write('bridge/owner', 'sess-old')
  const release = scratch.hold('bridge/bridge.lock')
  // Act: named anew once dw go has chosen to take it up
  const choosing = go(scratch, 'demo')
  await pastLibraries(scratch, 5)
  renameSync(record, `${record}-anew`)
  release()
  const chosen = await choosing
  const afterChoice = [wordOf(scratch, 'bridge/owner'), existsSync(record)]
  // Act: named anew before it chooses
  renameSync(`${record}-anew`, record)
  const pause = pauseAt(scratch, 'libraries')
  const looking = go(scratch, 'demo', pause.env)
  await pause.reached()
  renameSync(record, `${record}-anew`)
  pause.goOn()
  const looked = await looking
  // Assert
  expect([chosen.status, said(chosen), ...afterChoice]).toEqual([
    1,
    `dw: ${record} is no Record any more (another dw named it anew, or it was moved): nothing was started. dw records lists the names in use.\n`,
    'sess-old',
    false,
  ])
  expect([looked.status, said(looked), wordOf(scratch, 'bridge/owner'), existsSync(record)]).toEqual([
    1,
    `dw: no such record: ${record} (dw records lists them)\n`,
    'sess-old',
    false,
  ])
})

// Value: protects=issue 214: dw end removes the panel's mark before record_dir, so a dw explain that reads them the other way
//   round finds a Record or a panel that ended, at any moment
//   fails_when=dw end removes record_dir first: a page in between is shown and saved nowhere
//   seam=macOS reports the removal of two watched files in their order
test("dw end takes the panel's mark away before record_dir, so no dw explain finds the panel without its Record", async () => {
  // Arrange
  const scratch = makePageScratch()
  readyToStart(scratch)
  scratch.own()
  twoPageRecord(scratch)
  scratch.write('explain/.walkthrough', 'gen-old\n')
  const gone: string[] = []
  for (const name of ['record_dir', 'explain/.walkthrough']) {
    const watcher = watch(scratch.at(name), () => {
      if (!existsSync(scratch.at(name)) && !gone.includes(name)) gone.push(name)
    })
    onTestFinished(() => watcher.close())
  }
  // Act
  const { status } = await scratch.dw('end')
  await eventually(() => gone.length === 2)
  // Assert
  expect(status).toBe(0)
  expect(gone).toEqual(['explain/.walkthrough', 'record_dir'])
})

// Value: protects=issue 172: a start that cannot remove record_dir, or the panel's mark, ends with 1, names the file, and
//   ends nothing: the running walkthrough keeps its owner, its panel and its flow
//   fails_when=the failure is ignored (the new walkthrough records into the earlier Record), or it is seen only once the
//   panel is gone: page 1 of an empty panel then replaces that Record's page 1; no_claim=who locked the file
test.each(['record_dir', 'explain/.walkthrough'])(
  'dw go ends nothing and starts nothing while it cannot remove %s, and names the file',
  async (locked) => {
    // Arrange
    const scratch = makePageScratch()
    readyToStart(scratch)
    anotherWalkthrough(scratch, 'sess-old')
    scratch.write('flow.txt', '流れ\n')
    execFileSync('/usr/bin/chflags', ['uchg', scratch.at(locked)])
    // Act
    const { status, stderr } = await go(scratch, 'fresh-locked')
    // Assert
    expect([status, said({ output: stderr })]).toEqual([
      1,
      `dw: cannot remove ${scratch.at(locked)}. Unlock the file or restore permission to remove it, then run dw go again\n`,
    ])
    expect(wordOf(scratch, 'bridge/owner')).toBe('sess-old')
    expect(listedPages(scratch)).toHaveLength(3)
    expect(scratch.read('flow.txt')).toBe('流れ\n')
    expect(namesIn(scratch.records)).toEqual(['running'])
  },
)

/** Ends a walkthrough of this session whose dw explain was ended on page 3; its Record has two pages. */
function endsWithPending(name = 'demo'): { scratch: Scratch; record: string } {
  const scratch = makePageScratch()
  readyToStart(scratch)
  scratch.own()
  const record = twoPageRecord(scratch, name)
  showThreePages(scratch)
  leaveMark(scratch, record)
  return { scratch, record }
}

/** What a shell and `dw` say of a journal that cannot take a line: each in its own words. */
const withoutJournalReason = (text: string): string =>
  text.replace(/^.*(?:Permission denied|journal\.md could not be written)$\n/gm, '')

// Value: protects=issue 214: dw end saves the page an ended dw explain left into its Record, before the line of the end; when
//   another dw holds the explainer's lock or the Record's, or the journal cannot take its line, the walkthrough ends all the
//   same, dw end names dw record, keeps the mark and ends with 1, and that dw record saves the page, ends with 0 and names no
//   Record; with no DW_LOCK_WAIT it waits about 2 s for a lock
//   fails_when=dw end leaves the mark without a word, writes the end's line before the page's, or waits longer than a Stop
//   should; dw record refuses the ended walkthrough's own Record after it saved the page into it, or takes the page it finds
//   there for a whole save; no_claim=how long a real dw holds the lock
test("dw end saves the page of an ended dw explain into the running walkthrough's Record, and when a lock is held ends all the same (after about 2 s of its own wait), names dw record and keeps the mark for it", async () => {
  // Arrange
  const [free, explainer, locked, journal, waits] = [
    endsWithPending(),
    endsWithPending(),
    endsWithPending(),
    endsWithPending(),
    endsWithPending(),
  ]
  const releases = [
    explainer.scratch.hold('explain/.dw-lock'),
    locked.scratch.hold(path.relative(locked.scratch.state, path.join(locked.record, 'pages/.dw-lock'))),
    waits.scratch.hold('explain/.dw-lock'),
  ]
  chmodSync(path.join(journal.record, 'journal.md'), 0o444)
  const end = async ({ scratch, record }: typeof free, wait?: string): Promise<unknown[]> => {
    const began = Date.now()
    const { status, stderr } = await scratch.start(['end'], { ...(wait && { env: { DW_LOCK_WAIT: wait } }) })
      .done
    return [
      status,
      withoutJournalReason(stderr),
      existsSync(scratch.at('bridge/owner')),
      isMarked(scratch),
      existsSync(path.join(record, 'pages/03-三枚目.md')),
      Date.now() - began,
    ]
  }
  // Act
  const ends = await Promise.all([
    end(free, '0'),
    end(explainer, '0'),
    end(locked, '0'),
    end(journal, '0'),
    end(waits),
  ])
  for (const release of releases) release()
  chmodSync(path.join(journal.record, 'journal.md'), 0o644)
  const named = await Promise.all(
    [explainer, locked, journal, waits].map(({ scratch }) => scratch.dw('record', 'demo')),
  )
  // Assert
  const held = `explainer: page 3 is shown, but the Record demo does not hold it yet (another dw holds the explainer): run dw record 'demo' to save it\n`
  const refused = `explainer: page 3 is shown, but the record could not keep it (see above): run dw record 'demo' to save it\n`
  const busy = `dw: ${locked.record}/pages is being changed by another dw: nothing changed; run the command again\n`
  expect(ends.map((one) => one.slice(0, 5))).toEqual([
    [0, '', false, false, true],
    [1, held, false, true, false],
    [1, busy + refused, false, true, false],
    [1, refused, false, true, true],
    [1, held, false, true, false],
  ])
  expect(ends[4]![5]).toBeGreaterThan(1500)
  expect(ends[4]![5]).toBeLessThan(8000)
  const lines = textOf(free.record, 'journal.md').trimEnd().split('\n').slice(-2)
  expect(lines.map((line) => line.replace(/^- [0-9:]* /, ''))).toEqual([
    '📖 Explainer のページ 3「三枚目」 → pages/03-三枚目.md',
    '■ ウォークスルーを終了',
  ])
  ;[explainer, locked, journal, waits].forEach(({ scratch, record }, way) => {
    expect([named[way]!.status, named[way]!.output]).toEqual([
      0,
      `dw record: page 3 went into ${record}, the Record of the walkthrough that ended (dw go 'demo' takes it up)\n`,
    ])
    expect(textOf(record, 'pages/03-三枚目.md')).toBe('# 三枚目\n\n本文 3\n')
    expect(lineOfPageThree(record)).toBe(1)
    expect([isMarked(scratch), existsSync(scratch.at('record_dir'))]).toEqual([false, false])
  })
})

// Value: protects=issues 172 and 214: after dw end, a page whose Record cannot take it locks no dw go out: dw go keeps a copy
//   where dw deletes nothing, names it and the dw explain that shows it again, and starts; the dw record that dw end named
//   names the copy too, until a page of the Record holds its text; a page that cannot be copied either ends dw go with 1
//   before anything ends
//   fails_when=every dw go ends with 1 while the Record cannot take the page, dw go removes the page's last copy, or any
//   entry of its number counts as the page; seam=the Record's pages/ a link, explain/cleared made read-only
//   no_claim=how either becomes so
test("after dw end, dw go keeps the page of an ended dw explain that its Record cannot take in the panel's kept pages, names it, and starts (and ends nothing while no copy can be kept); a later dw record of that Record names it too", async () => {
  // Arrange: the mark stays, and no save goes into the Record
  const { scratch, record } = endsWithPending()
  const other = twoPageRecord(scratch, 'other', false)
  const release = scratch.hold('explain/.dw-lock')
  await scratch.start(['end'], { env: { DW_LOCK_WAIT: '0' } }).done
  release()
  const pages = path.join(record, 'pages')
  renameSync(pages, `${record}.elsewhere`)
  symlinkSync(`${record}.elsewhere`, pages)
  const cleared = scratch.at('explain/cleared')
  mkdirSync(cleared)
  chmodSync(cleared, 0o555)
  // Act: neither the Record nor explain/cleared takes the page
  const none = await go(scratch, 'fresh-zero')
  const untouched = [
    isMarked(scratch),
    scratch.read('explain/pages/003.md'),
    existsSync(scratch.at('bridge/owner')),
  ]
  // Act: explain/cleared does
  chmodSync(cleared, 0o755)
  const kept = await go(scratch, 'fresh-one')
  const marked = isMarked(scratch)
  const copy = path.join(cleared, namesIn(cleared)[0]!, '003.md')
  const again = await go(scratch, 'fresh-two')
  // Act: the Record's own pages/ is back, and dw record is run as dw end said
  rmSync(pages)
  renameSync(`${record}.elsewhere`, pages)
  const name = async (): Promise<unknown[]> => {
    const { status, output } = await scratch.dw('record', 'demo')
    return [status, output]
  }
  const reminded = await name()
  const third = path.join(pages, '03-三枚目.md')
  mkdirSync(third)
  const withFolder = await name()
  rmdirSync(third)
  scratch.writeAt(third, '# 三枚目\n\n別の本文\n')
  const withAnother = await name()
  cpSync(copy, path.join(pages, '04-三枚目.md'))
  const withThePage = await name()
  rmSync(path.join(pages, '04-三枚目.md'))
  const elsewhere = await scratch.dw('record', 'other')
  // Assert
  expect([none.status, ...untouched]).toEqual([1, true, '# 三枚目\n\n本文 3\n', false])
  expect(none.stderr).toContain(
    `and no copy of it could be kept in ${cleared} (check that folder's permissions)\n`,
  )
  expect(none.stderr).toContain(
    'dw: the walkthrough was not started: the page above was neither saved nor kept; run dw go again once one of them can be written\n',
  )
  const back = `dw explain '${copy}' shows it again as a new page and records it, while ${record} is being recorded (dw go 'demo' takes it up)\n`
  expect([kept.status, marked, wordOf(scratch, 'bridge/owner')]).toEqual([0, false, SESSION])
  expect(kept.stderr).toContain(`it is kept in ${copy}. ${back}`)
  expect(readFileSync(copy, 'utf8')).toBe('# 三枚目\n\n本文 3\n')
  expect(again.status).toBe(0)
  const refusal = (folder: string): string =>
    `dw record: ${folder} holds the pages of another walkthrough. Fix: choose another name (dw records lists the names in use).\n`
  const reminder = `dw record: a page shown for ${record} is not in it: dw kept it in ${copy}. ${back}`
  expect(reminded).toEqual([1, refusal(record) + reminder])
  expect(withFolder).toEqual([1, refusal(record) + reminder])
  expect(withAnother).toEqual([1, refusal(record) + reminder])
  expect(withThePage).toEqual([1, refusal(record)])
  expect([elsewhere.status, elsewhere.output]).toEqual([1, refusal(other)])
  expect(wordOf(scratch, 'record_dir')).toBe(path.join(scratch.records, 'fresh-two'))
})

/** The page of an ended dw explain that `dw` kept aside, its Record away for a moment. Gives the command of dw's line. */
async function keptAside(): Promise<{ scratch: Scratch; record: string; back: string }> {
  const scratch = makePageScratch()
  readyToStart(scratch)
  drawPages(scratch)
  const record = twoPageRecord(scratch)
  showThreePages(scratch)
  leaveMark(scratch, record)
  renameSync(record, `${record}.away`)
  const { stderr } = await scratch.dw('explain', '--rebuild')
  renameSync(`${record}.away`, record)
  const [, back = ''] = /dw explain '([^']*)' shows it again/.exec(stderr) ?? []
  return { scratch, record, back }
}

const lastLines = (record: string): string[] =>
  namesIn(path.join(record, 'pages'))
    .filter((name) => /^0[3-9]/.test(name))
    .map((name) => `${name}: ${textOf(record, 'pages', name).trimEnd().split('\n').at(-1)}`)

// Value: protects=issue 172: a page in explain/cleared is safe there, and each way back into its Record loses no page and no
//   text: by the dw explain that dw's line names it takes the next free number, also while the Record holds an earlier text
//   of it; by dw record, from the panel that still lists it; and a file of its number that no list reads (its name ends in
//   .MD) stays as it is and is named
//   fails_when=dw's line asks for a copy under the old number, which the running walkthrough's next page takes, a save goes
//   through a file the disk takes for the page's own, or dw record calls a page missing that it has just saved
//   no_claim=who made the .MD file
test('a page dw kept aside comes back as a new page by the dw explain its line names, or from the panel by dw record, and neither takes the place of a page of the Record or of an edit in one that no list reads', async () => {
  const comesBack = async (earlierText: boolean): Promise<unknown[]> => {
    // Arrange
    const { scratch, record, back } = await keptAside()
    if (earlierText) scratch.writeAt(path.join(record, 'pages/03-三枚目.md'), '# 三枚目\n\n前の本文\n')
    rmSync(scratch.at('record_dir'))
    const next = scratch.writeAt(path.join(scratch.folder, 'next.md'), '# 次のページ\n')
    // Act
    await go(scratch, 'demo')
    await scratch.dw('explain', back)
    await scratch.dw('explain', next)
    const { status, stderr } = await scratch.dw('record', 'demo')
    return [status, stderr, ...lastLines(record)]
  }
  const fromPanel = async (): Promise<unknown[]> => {
    const { scratch, record } = await keptAside()
    // Act
    const { status, stderr } = await scratch.dw('record', 'demo')
    return [status, stderr, ...lastLines(record)]
  }
  const besideAnEdit = async (): Promise<unknown[]> => {
    // Arrange
    const { scratch, record, back } = await keptAside()
    const odd = scratch.writeAt(path.join(record, 'pages/03-三枚目.MD'), '# 三枚目\n\n直した本文\n')
    // Act
    const refused = await scratch.dw('record', 'demo')
    renameSync(odd, path.join(record, 'pages/03-三枚目.md'))
    const renamed = await scratch.dw('record', 'demo')
    const lines = refused.stderr.replaceAll(record, 'RECORD').replaceAll(back, 'KEPT')
    return [refused.status, lines, renamed.status, ...lastLines(record)]
  }
  const [fresh, older, listed, edited] = await Promise.all([
    comesBack(false),
    comesBack(true),
    fromPanel(),
    besideAnEdit(),
  ])
  // Assert
  expect(fresh).toEqual([0, '', '03-三枚目.md: 本文 3', '04-次のページ.md: # 次のページ'])
  expect(older).toEqual([
    0,
    '',
    '03-三枚目.md: 前の本文',
    '04-三枚目.md: 本文 3',
    '05-次のページ.md: # 次のページ',
  ])
  expect(listed).toEqual([0, '', '03-三枚目.md: 本文 3'])
  expect(edited).toEqual([
    1,
    'dw: page 3: RECORD/pages holds that number as a page whose name does not end in .md (rename it to end in .md): rename or remove it, then save the page again; the record was left as it was\n' +
      "dw record: page(s) 3 of the panel could not be saved in the record yet (see above): run dw record 'demo' again to save them\n" +
      "dw record: a page shown for RECORD is not in it: dw kept it in KEPT. dw explain 'KEPT' shows it again as a new page and records it, while RECORD is being recorded (dw go 'demo' takes it up)\n",
    0,
    '03-三枚目.md: 直した本文',
  ])
})

// Value: protects=issue 172: the page is kept aside, and named with the reason, when its Record holds a page of that number
//   whose name ends in .MD (the disk takes the save's name for that file), and when the panel's index or the page's own HTML
//   cannot be read; fails_when=the save goes through the .MD file and an edit in it is lost, the mark goes without a word, or
//   a page of another number under .MD keeps this one out; no_claim=who wrote those files
test("the page of an ended dw explain is kept aside and named when its Record holds a page of that number under .MD (one of another number does not matter), and when the panel's own files cannot be read", async () => {
  // Arrange
  const pending = (
    change: (scratch: Scratch, record: string) => void,
  ): { scratch: Scratch; record: string } => {
    const scratch = makePageScratch()
    readyToStart(scratch)
    const record = twoPageRecord(scratch)
    showThreePages(scratch)
    leaveMark(scratch, record)
    change(scratch, record)
    return { scratch, record }
  }
  const other = pending((scratch, record) =>
    scratch.writeAt(path.join(record, 'pages/07-七枚目.MD'), '# 七枚目\n'),
  )
  const odd = pending((scratch, record) =>
    scratch.writeAt(path.join(record, 'pages/03-三枚目.MD'), '# 三枚目\n\n直した本文\n'),
  )
  const index = pending((scratch) => scratch.write('explain/index.json', '{"current":'))
  const html = pending((scratch) => chmodSync(scratch.at('explain/pages/003.html'), 0o000))
  const all = [other, odd, index, html]
  // Act
  const starts = await Promise.all(all.map(({ scratch }) => go(scratch, 'fresh')))
  // Assert
  expect(starts.map(({ status }) => status)).toEqual([0, 0, 0, 0])
  expect(all.map(({ scratch }) => isMarked(scratch))).toEqual([false, false, false, false])
  expect(all.map(({ record }) => lastLines(record))).toEqual([
    ['03-三枚目.md: 本文 3', '07-七枚目.MD: # 七枚目'],
    ['03-三枚目.MD: 直した本文'],
    [],
    [],
  ])
  const kept = all.map(({ scratch }) =>
    namesIn(scratch.at('explain/cleared')).map((name) =>
      textOf(scratch.at('explain/cleared'), name, '003.md'),
    ),
  )
  const page = '# 三枚目\n\n本文 3\n'
  expect(kept).toEqual([[], [page], [page], [page]])
  expect(starts[1]!.stderr).toContain(
    `dw: page 3: ${odd.record}/pages holds that number as a page whose name does not end in .md (rename it to end in .md)`,
  )
  for (const at of [2, 3]) {
    expect(starts[at]!.stderr).toContain(
      `dw: the panel's own files of page 3 cannot be read (check their permissions in ${all[at]!.scratch.at('explain')})\n`,
    )
  }
})

// Value: protects=issue 210: after dw end, dw record on a Record whose only page is the page of the mark saves that page and
//   names the Record: the look at the folder comes before the save
//   fails_when=dw record refuses a Record into which it has just written the first page
test('after dw end, dw record on a Record whose only page is the page of an ended dw explain saves it and names the Record', async () => {
  // Arrange
  const scratch = makePageScratch()
  readyToStart(scratch)
  scratch.own()
  const record = scratch.record('first-only')
  scratch.write('explain/pages/001.md', '# 最初の一枚\n')
  writeHtml(scratch, 1, { buildId: 'build-1' })
  scratch.write('explain/index.json', '{"current":1,"pages":[{"n":1,"title":"最初の一枚"}]}')
  leaveMark(scratch, record, 1)
  const release = scratch.hold('explain/.dw-lock')
  await scratch.start(['end'], { env: { DW_LOCK_WAIT: '0' } }).done
  release()
  // Act
  const { status, output } = await scratch.dw('record', 'first-only')
  // Assert
  expect([status, output]).toEqual([0, `recording: ${record}\n`])
  expect(textOf(record, 'pages/01-最初の一枚.md')).toBe('# 最初の一枚\n')
  expect(wordOf(scratch, 'record_dir')).toBe(record)
})

// Value: protects=the mark's end when dw explain could not show or keep its page, and at a new walkthrough: the user was told
//   with a retry, or the panel is another walkthrough's
//   fails_when=the mark stays: a later dw explain saves a page nobody expects; no_claim=the messages of those failures
test('dw explain takes its mark away when its build or its save failed, and dw go takes away the mark of the walkthrough before', async () => {
  // Arrange: the page's template cannot be read; the Record's folder cannot be written; a mark of an earlier walkthrough
  const build = makePageScratch()
  const plugin = build.pluginWith({ 'explainer/page.html': 'x\n' })
  chmodSync(path.join(plugin, 'explainer/page.html'), 0o000)
  build.record()
  const save = makePageScratch()
  drawPages(save)
  const pages = path.join(save.record(), 'pages')
  chmodSync(pages, 0o555)
  onTestFinished(() => chmodSync(pages, 0o755))
  const earlier = makePageScratch()
  readyToStart(earlier)
  leaveMark(earlier, earlier.record('before'), 1)
  const page = (scratch: Scratch): string =>
    scratch.writeAt(path.join(scratch.folder, 'page.md'), '# 一枚目\n\n本文\n')
  // Act
  const [notBuilt, notSaved, started] = await Promise.all([
    build.dw('explain', page(build)),
    save.dw('explain', page(save)),
    go(earlier, 'mark-go'),
  ])
  // Assert
  expect([notBuilt.status, notSaved.status, started.status]).toEqual([1, 1, 0])
  expect(notBuilt.stderr).toContain('dw: page 1 could not be built (its HTML could not be written in')
  expect(notSaved.stdout).toContain(
    'explainer: page 1 is shown, but the record could not keep it (see above)',
  )
  expect([build, save, earlier].map(isMarked)).toEqual([false, false, false])
})

// Value: protects=the reports of builds that nobody waits for any more
//   fails_when=dw start removes rendered.json alone and leaves explain/rendered/ behind
test('dw start removes leftover per-build rendered reports between walkthroughs', async () => {
  // Arrange
  const scratch = makePageScratch()
  readyToStart(scratch)
  scratch.write('explain/rendered/orphan.json', '{"page":1,"buildId":"orphan"}\n')
  scratch.write('explain/rendered.json', '{"page":1,"buildId":"orphan"}\n')
  // Act
  const { status } = await scratch.dw('start', '--name', 'clean')
  // Assert
  expect(status).toBe(0)
  expect(existsSync(scratch.at('explain/rendered'))).toBe(false)
  expect(existsSync(scratch.at('explain/rendered.json'))).toBe(false)
})
