import { execFileSync } from 'node:child_process'
import { chmodSync, existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import path from 'node:path'

import { expect, onTestFinished, test } from 'vitest'

import { drawPages, htmlData, listedPages, makePageScratch, namesIn, report, said } from '../testing/panel.ts'
import { eventually, type Outcome, type Running, type Scratch } from '../testing/scratch.ts'
import { go, readyToStart } from '../testing/walkthrough.ts'
import { pagePlace } from './arguments.ts'
import { buildPage } from './page.ts'
import { readingBrief } from './reading.ts'
import { ensureLibraries } from './vendor.ts'

const textOf = (...parts: string[]): string => readFileSync(path.join(...parts), 'utf8')

/** Writes a page's Markdown beside the state folder and gives its path. */
const page = (scratch: Scratch, name: string, markdown: string): string =>
  scratch.writeAt(path.join(scratch.folder, name), markdown)

/** The id of the build that page N holds, once it holds one other than BUT. */
const buildOf = (scratch: Scratch, number: number, but?: unknown): Promise<string> =>
  eventually(() => {
    const listed = listedPages(scratch).some(({ n }) => n === number)
    const build = listed ? htmlData(scratch, number)['buildId'] : undefined
    return typeof build === 'string' && build !== but && build
  }, 20_000)

/** Starts a dw explain and stops it, as macOS stops a process, once its page is in the panel: it looks at nothing. */
async function stoppedOnceBuilt(
  scratch: Scratch,
  args: string[],
  number: number,
): Promise<{ running: Running; build: string }> {
  const running = scratch.start(['explain', ...args])
  const build = await buildOf(scratch, number)
  // It has written its line of the log, and let the explainer's lock go
  await eventually(() => scratch.read('narration.log') !== undefined && !scratch.isHeld('explain/.dw-lock'))
  process.kill(running.pid, 'SIGSTOP')
  return { running, build }
}

// Value: protects=issue 80: every library is checked at each call, and only one whose digest differs is fetched
//   fails_when=a changed file keeps its place, or a call that finds them whole starts a program
//   seam=two libraries of known content, and curl; no_claim=that the CDN answers
test('a page checks all Explainer digests at once and fetches only a library whose digest differs', async () => {
  // Arrange: files that hold a and b
  const scratch = makePageScratch()
  scratch.program('curl', 'while [ "$1" != -o ]; do shift; done; printf b > "$2"')
  const libraries = [
    {
      name: 'a.js',
      url: 'https://example.com/a',
      sha256: 'ca978112ca1bbdcafac231b39a23dc4da786eff8147c4e72b9807785afee48bb',
    },
    {
      name: 'b.js',
      url: 'https://example.com/b',
      sha256: '3e23e8160039594a33894f6564e1b1348bbd7a0088d42c4acb73eeaed59c009d',
    },
  ]
  scratch.write('explain/vendor/a.js', 'a')
  scratch.write('explain/vendor/b.js', 'b')
  const { dw, printed } = scratch.call()
  // Act
  await ensureLibraries(dw, {}, libraries)
  const whole = scratch.calls('curl').length
  scratch.write('explain/vendor/b.js', 'c')
  await ensureLibraries(dw, {}, libraries)
  // Assert
  expect(whole).toBe(0)
  expect(scratch.calls('curl').map((args) => args.find((arg) => arg.startsWith('https:')))).toEqual([
    'https://example.com/b',
  ])
  expect(scratch.read('explain/vendor/b.js')).toBe('b')
  expect(printed()).toBe('')
})

// Value: protects=issue 80: a page without a diagram skips the script that takes the longest to load
//   fails_when=a diagram, raw HTML that can name one, or a Handout loses its library; no_claim=the time WebKit takes
test('plain HUD pages skip Mermaid and diagrams and Handout pages keep it', async () => {
  // Arrange
  const scratch = makePageScratch()
  drawPages(scratch)
  const plain = page(scratch, 'plain.md', '# 説明\n\n1. 最初のステップ\n')
  const diagram = page(scratch, 'diagram.md', '~~~mermaid\nflowchart LR\n  Reader --> Note\n~~~\n')
  const html = page(
    scratch,
    'html.md',
    '<pre><code class="language-&#109;ermaid">flowchart LR\nA-->B</code></pre>\n',
  )
  // Act
  for (const file of [plain, diagram, html]) await scratch.dw('explain', file)
  const { dw } = scratch.call()
  const built = buildPage(dw, {
    number: 4,
    title: '説明',
    section: '',
    source: plain,
    current: 4,
    audience: 'handout',
  })
  // Assert
  expect(built).toEqual({ kind: 'built', problems: [] })
  const scripts = [1, 2, 3, 4].map((number) => {
    const text = scratch.read(`explain/pages/00${number}.html`) ?? ''
    return ['marked', 'mermaid'].filter((name) => text.includes(`<script src="../vendor/${name}.js">`))
  })
  expect(scripts).toEqual([['marked'], ['marked', 'mermaid'], ['marked', 'mermaid'], ['marked', 'mermaid']])
})

// Value: protects=each build of dw explain has an id of its own in the page's data, and a page built without one (the HUD's
//   golden pages, a Handout) keeps the data it always had
//   fails_when=the id is always there, or is the same for two builds; no_claim=what WebKit draws of it
test('explain_build omits buildId for golden/handout calls; cmd_explain embeds a unique buildId per build', async () => {
  // Arrange
  const scratch = makePageScratch()
  drawPages(scratch)
  const first = page(scratch, 'a.md', '# 一枚目\n\n最初の本文\n')
  const second = page(scratch, 'c.md', '# 一枚目改\n\n書き換えた本文\n')
  // Act
  await scratch.dw('explain', first)
  const one = htmlData(scratch, 1)['buildId']
  await scratch.dw('explain', second, '--replace')
  const other = htmlData(scratch, 1)['buildId']
  const { dw } = scratch.call()
  buildPage(dw, { number: 1, title: '黄金比較', section: '', source: first, current: 1 })
  // Assert
  expect(one).toMatch(/^[0-9A-F-]{36}$/)
  expect(other).toMatch(/^[0-9A-F-]{36}$/)
  expect(other).not.toBe(one)
  expect(htmlData(scratch, 1)).toEqual({
    n: 1,
    title: '黄金比較',
    step: '',
    markdown: '# 一枚目\n\n最初の本文\n',
  })
})

// Value: protects=AckSound (issue 10): a dw explain at the same time does not take away or write over the report that an
//   earlier one waits for, and each removes its own alone
//   fails_when=dw explain removes rendered.json, or waits for that shared file only
//   seam=the first call is stopped (SIGSTOP) until the second has ended; no_claim=what Explainer.swift writes
test("parallel dw explain cannot erase or overwrite an earlier call's rendered confirmation (AckSound)", async () => {
  // Arrange
  const scratch = makePageScratch()
  const one = page(scratch, 'a.md', '# 一枚目\n\n最初の本文\n')
  const other = page(scratch, 'b.md', '# 二枚目\n\n二番目の本文\n')
  const first = await stoppedOnceBuilt(scratch, [one], 1)
  report(scratch, 1, first.build, { diagrams: 2 })
  const second = scratch.start(['explain', other])
  const build = await buildOf(scratch, 2)
  report(scratch, 2, build)
  const { status } = await second.done
  // The panel reports page 2 once more: rendered.json does not name page 1 again
  report(scratch, 2, build)
  // Act
  process.kill(first.running.pid, 'SIGCONT')
  const confirmed = await first.running.done
  // Assert
  expect(status).toBe(0)
  expect([confirmed.status, confirmed.stdout]).toEqual([0, 'explainer: page 1 shown (一枚目; diagrams: 2)\n'])
  expect(namesIn(scratch.at('explain/rendered'))).toEqual([`${build}.json`])
})

// Value: protects=AckSound across --clear: the clear removes rendered.json alone, not a report that a dw explain still waits
//   for; fails_when=the clear empties explain/rendered/
test('concurrent dw explain --clear leaves per-build confirmation intact for an in-flight waiter (AckSound)', async () => {
  // Arrange
  const scratch = makePageScratch()
  const { running, build } = await stoppedOnceBuilt(scratch, [page(scratch, 'a.md', '# 一枚目\n')], 1)
  report(scratch, 1, build, { diagrams: 1 })
  // Act
  const cleared = await scratch.dw('explain', '--clear')
  process.kill(running.pid, 'SIGCONT')
  const { status, stdout } = await running.done
  // Assert
  expect(cleared.status).toBe(0)
  expect([status, stdout]).toEqual([0, 'explainer: page 1 shown (一枚目; diagrams: 1)\n'])
  expect(existsSync(scratch.at('explain/rendered.json'))).toBe(false)
})

// Value: protects=AckFresh: a report for the same page of another build, or of none, never counts for this one
//   fails_when=dw explain matches the page without the build
test('report with mismatched or missing buildId for the same page is rejected (AckFresh)', async () => {
  // Arrange
  const scratch = makePageScratch()
  scratch.write(
    'explain/rendered/stale-other-build.json',
    '{"type":"rendered","page":1,"buildId":"stale-other-build","diagrams":0,"errors":[]}\n',
  )
  scratch.write('explain/rendered.json', '{"type":"rendered","page":1,"diagrams":0,"errors":[]}\n')
  // Act
  const { status, stdout } = await scratch.dw('explain', page(scratch, 'a.md', '# 一枚目\n'))
  // Assert
  expect([status, stdout]).toEqual([
    3,
    `explainer: page 1 written, but the panel did not confirm it rendered (HUD closed?): ${scratch.at('explain/pages/001.html')}\n`,
  ])
})

// Value: protects=AckFresh the other way round: a page written again does not take a late report of its earlier build
//   fails_when=dw explain takes that build's report, and its errors, for its own
test('--replace ignores a late error report from the old build and confirms on its own buildId (AckFresh)', async () => {
  // Arrange
  const scratch = makePageScratch()
  const first = scratch.start(['explain', page(scratch, 'a.md', '# 一枚目\n')])
  const old = await buildOf(scratch, 1)
  report(scratch, 1, old)
  await first.done
  // Act
  const second = scratch.start(['explain', page(scratch, 'c.md', '# 一枚目改\n'), '--replace'])
  const build = await buildOf(scratch, 1, old)
  report(scratch, 1, old, { diagrams: 1, errors: ['old broken diagram'] })
  // Several of its looks meet the old report alone
  await new Promise((later) => setTimeout(later, 300))
  report(scratch, 1, build, { diagrams: 3 })
  const { status, stdout } = await second.done
  // Assert
  expect([status, stdout]).toEqual([0, 'explainer: page 1 shown (一枚目改; diagrams: 3)\n'])
})

// Value: protects=a HUD from before issue 10, which writes rendered.json alone, still confirms its pages
//   fails_when=dw explain looks at the build's own file only; no_claim=two calls at once under such a HUD
test('cmd_explain confirms via rendered.json fallback when buildId matches (older running HUD)', async () => {
  // Arrange
  const scratch = makePageScratch()
  const explaining = scratch.start(['explain', page(scratch, 'a.md', '# 一枚目\n')])
  const buildId = await buildOf(scratch, 1)
  // Act
  scratch.write(
    'explain/rendered.json',
    `${JSON.stringify({ type: 'rendered', page: 1, buildId, diagrams: 1, errors: [] })}\n`,
  )
  const { status, stdout } = await explaining.done
  // Assert
  expect([status, stdout]).toEqual([0, 'explainer: page 1 shown (一枚目; diagrams: 1)\n'])
})

const STACKED = '# 部分適用とは\n\n引数の一部を先に渡すこと。\n'

/** Two pages of the section 準備 with a Note beside the second, two selections the HUD wrote for page 2, and a Record. */
async function twoPagesAndSelections(): Promise<{ scratch: Scratch; record: string; stacked: string }> {
  const scratch = makePageScratch()
  drawPages(scratch)
  const record = scratch.record('stacked')
  scratch.write('step', '準備')
  await scratch.dw('explain', page(scratch, 'a.md', '# 一枚目\n\n本文\n'))
  await scratch.dw('explain', page(scratch, 'b.md', '# Cart の合計\n\n割引を部分適用した関数。\n'))
  scratch.write('step', '合計')
  scratch.write('explain/selections/2.1.json', '{"page":2,"asked":"割引を"}')
  scratch.write('explain/selections/2.2.json', String.raw`{"page":2,"asked":"部分\t適用</script>"}`)
  scratch.write('explain/note.json', '{"id":"1-1","seq":1}')
  return { scratch, record, stacked: page(scratch, 'c.md', STACKED) }
}

/** What the index says of page N beside its title and its file. */
function entryOf(scratch: Scratch, number: number): Record<string, unknown> | undefined {
  const entry = listedPages(scratch).find(({ n }) => n === number)
  if (!entry) return undefined
  const { title: _title, file: _file, ...rest } = entry
  return rest
}

// Value: protects=issue 239: a page that explains a selection goes over its page, begins with what was selected, and the
//   Record says both; the Note the reader has open stays
//   fails_when=it is one of the row, names another selection, belongs to the section of now, takes the Note away, or the
//   Record's row, journal or handbook does not say what it is about; no_claim=how the panel lays it over the page (the VM)
test('dw explain --over stacks a page over its page, with the selection it explains, and closes no Note', async () => {
  // Arrange
  const { scratch, record, stacked } = await twoPagesAndSelections()
  // Act
  const { status, stdout } = await scratch.dw('explain', stacked, '--over', '2.2')
  // Assert
  expect([status, stdout]).toEqual([0, 'explainer: page 3 shown over page 2 (部分適用とは; diagrams: 0)\n'])
  const asked = '部分 適用</script>'
  expect(entryOf(scratch, 3)).toEqual({ n: 3, step: '準備', over: 2, asked, selection: '2.2' })
  expect(entryOf(scratch, 2)).toEqual({ n: 2, step: '準備' })
  expect([htmlData(scratch, 3)['asked'], 'asked' in htmlData(scratch, 2)]).toEqual([asked, false])
  expect(existsSync(scratch.at('explain/note.json'))).toBe(true)
  expect(JSON.parse(scratch.read('explain/index.json')!)).toMatchObject({ current: 3 })
  expect(textOf(record, 'pages/sections.tsv')).toBe(`1\t準備\n2\t準備\n3\t準備\t\t2\t${asked}\n`)
  expect(textOf(record, 'journal.md')).toMatch(
    /📖 解説 3「部分適用とは」（解説 2 に重ねた） → pages\/03-部分適用とは\.md\n$/,
  )
  expect(textOf(record, 'handbook.md')).toContain(`（解説 2 で選んだ「${asked}」の説明）\n\n# 部分適用とは\n`)
})

// Value: protects=a Stacked page stays stacked when it is corrected, built again, or stacked under another one; a page of its
//   own after it takes the Note's place as ever
//   fails_when=--page, --replace or --rebuild turns it into a page of the row, or --title is lost beside it
test('a stacked page stays stacked through --page, --replace and --rebuild, and can have one over itself', async () => {
  // Arrange
  const { scratch, record, stacked } = await twoPagesAndSelections()
  await scratch.dw('explain', stacked, '--over', '2.2')
  const first = path.join(scratch.folder, 'a.md')
  // Act
  const corrected = page(scratch, 'c2.md', '# 部分適用\n\n直した本文\n')
  const [paged, afterPage] = [await scratch.dw('explain', corrected, '--page', '3'), entryOf(scratch, 3)]
  page(scratch, 'c2.md', '# 部分適用\n\nもう一度直した本文\n')
  const [replaced, afterReplace] = [
    await scratch.dw('explain', corrected, '--replace', '--title', '題'),
    entryOf(scratch, 3),
  ]
  const replacedText = htmlData(scratch, 3)['markdown']
  rmSync(scratch.at('explain/pages/003.html'))
  const [rebuilt, afterRebuild] = [await scratch.dw('explain', '--rebuild'), entryOf(scratch, 3)]
  const rebuiltPage = htmlData(scratch, 3)
  await scratch.dw('explain', first, '--over', '3')
  const noteUnderStacked = existsSync(scratch.at('explain/note.json'))
  await scratch.dw('explain', first)
  // Assert
  const asked = '部分 適用</script>'
  const kept = { n: 3, step: '準備', over: 2, asked, selection: '2.2' }
  expect([paged, replaced, rebuilt].map(({ status }) => status)).toEqual([0, 0, 0])
  expect([afterPage, afterReplace, afterRebuild]).toEqual([kept, kept, kept])
  expect(replacedText).toBe('# 部分適用\n\nもう一度直した本文\n')
  expect(rebuiltPage).toMatchObject({ asked, title: '題' })
  expect(listedPages(scratch)[2]!['title']).toBe('題')
  expect(entryOf(scratch, 4)).toEqual({ n: 4, step: '準備', over: 3 })
  expect([noteUnderStacked, existsSync(scratch.at('explain/note.json'))]).toEqual([true, false])
  expect(entryOf(scratch, 5)).toEqual({ n: 5, step: '合計' })
  expect(textOf(record, 'pages/sections.tsv').split('\n').slice(2)).toEqual([
    `3\t準備\t題\t2\t${asked}`,
    '4\t準備\t\t3\t',
    '5\t合計',
    '',
  ])
})

// Value: protects=a page is never stacked over a page that is not there, nor under another selection's words
//   fails_when=a wrong --over changes the panel, or a page is taken for a number of another form
test('dw explain --over refuses a page or a selection that is not there and changes nothing', async () => {
  // Arrange
  const { scratch, record, stacked } = await twoPagesAndSelections()
  scratch.write('explain/selections/2.7.json', '{"page":1,"asked":"別のページ"}')
  execFileSync('/usr/bin/mkfifo', [scratch.at('explain/selections/2.8.json')])
  const before = scratch.read('explain/index.json')
  const wrong = [
    ['--over', '9'],
    ['--over', '2.5'],
    ['--over', '2.7'],
    ['--over', '2.8'],
    ['--over', '0'],
    ['--over', '02'],
    ['--over', '2.'],
    ['--over', 'x'],
    ['--over', '2.1', '--replace'],
    ['--over', '2', '--page', '1'],
  ]
  // Act
  const refused: unknown[] = []
  for (const args of wrong) {
    const outcome = await scratch.dw('explain', stacked, ...args)
    refused.push([outcome.status, said(outcome)])
  }
  // Assert
  const noSelection = (name: string): string =>
    `dw: nothing changed: there is no selection ${name} (its pages were cleared, or the number is another one). Use --over 2 for the page alone\n`
  const noNumber =
    "dw: --over needs a page number, or a selection as the HUD's message names it (4.2): nothing changed\n"
  const correctsAlone =
    'dw: --over adds a page: correct a stacked page with --page N alone, it stays where it is\n'
  expect(refused).toEqual([
    [1, 'dw: nothing changed: there is no page 9 to stack a page over\n'],
    [1, noSelection('2.5')],
    [1, noSelection('2.7')],
    [1, noSelection('2.8')],
    [1, noNumber],
    [1, noNumber],
    [1, noNumber],
    [1, noNumber],
    [1, correctsAlone],
    [1, correctsAlone],
  ])
  expect(scratch.read('explain/index.json')).toBe(before)
  expect(namesIn(scratch.at('explain/pages'))).not.toContain('003.md')
  expect(namesIn(path.join(record, 'pages'))).toEqual(['01-一枚目.md', '02-Cart-の合計.md', 'sections.tsv'])
})

// Value: protects=issue 239: a resumed walkthrough gets its Stacked pages back as such, and one whose page has left the
//   Record comes back as a page of its own
//   fails_when=the resume drops what it lay over or what was selected, or names a page that is not there
//   no_claim=that the HUD opens it (the VM)
test('a resume brings a stacked page back over its page, and as a page of its own once that is gone', async () => {
  // Arrange
  const { scratch, record, stacked } = await twoPagesAndSelections()
  await scratch.dw('explain', stacked, '--over', '2.2')
  await scratch.dw('explain', path.join(scratch.folder, 'a.md'), '--over', '1', '--title', '題')
  readyToStart(scratch)
  // Act
  await go(scratch, 'stacked')
  const back = [entryOf(scratch, 3), entryOf(scratch, 4), htmlData(scratch, 3)['asked']]
  rmSync(path.join(record, 'pages/02-Cart-の合計.md'))
  await go(scratch, 'stacked')
  // Assert
  const asked = '部分 適用</script>'
  expect(back).toEqual([{ n: 3, step: '準備', over: 2, asked }, { n: 4, step: '準備', over: 1 }, asked])
  expect(entryOf(scratch, 3)).toEqual({ n: 3, step: '準備' })
  expect(listedPages(scratch).map(({ n, title }) => [n, title])).toEqual([
    [1, '一枚目'],
    [3, '部分適用とは'],
    [4, '題'],
  ])
})

// The Handout's libraries come from the network, and dw handout checks each digest: the lane of dw handout has the seam
test.todo('dw handout leaves stacked pages out and names them')

// Value: protects=次へ on a card about a page says how much of that page was read, not of one stacked over it; with no page on
//   screen the one the panel would show counts
//   fails_when=the brief follows the newest page while an earlier one is before the reader
//   seam=what the HUD writes about the pages on screen; no_claim=that the HUD writes it (W322)
test('after 次へ dw says how much of the page under the stacked ones was read', async () => {
  // Arrange
  const scratch = makePageScratch()
  scratch.own()
  scratch.hud()
  scratch.write(
    'explain/index.json',
    '{"current":3,"pages":[{"n":1,"title":"一枚目"},{"n":2,"title":"二枚目"},{"n":3,"title":"三枚目","over":2}]}',
  )
  scratch.write(
    'explain/progress.json',
    '{"pages":{"1":{"read":[0],"total":1},"2":{"read":[0,1],"total":4},"3":{"read":[],"total":2}}}',
  )
  const next = async (): Promise<Outcome> => {
    const waiting = scratch.start(['wait-user', '--read', '読んでください', '--no-anchor'])
    const { id } = JSON.parse(await eventually(() => scratch.read('ask.json'), 20_000)) as { id: string }
    scratch.write(`ask-answer.${id}`, `${id} ok\n`)
    const outcome = await waiting.done
    rmSync(scratch.at('ask.json'), { force: true })
    return outcome
  }
  const { dw } = scratch.call()
  const line = '📖 page 2: 2/4 blocks marked as read (dw explain --progress shows every page)'
  // Act
  scratch.write('explain/on-screen', '3 2')
  const pressed = await next()
  const brief = readingBrief(dw)
  const { stdout: progress } = await scratch.dw('explain', '--progress')
  // Act: the reader closed every page, and the newest was never opened
  scratch.write('explain/on-screen', '0 0')
  const without = await next()
  const noBrief = readingBrief(dw)
  // Assert
  expect(pressed.status).toBe(0)
  expect(pressed.output).toContain(`${line}\n`)
  expect(brief).toBe(line)
  expect(progress).toBe(
    'page 1 [一枚目]: 1/1 blocks marked as read\n' +
      'page 2 [二枚目]: 2/4 blocks marked as read\n' +
      'page 3 (on screen) [三枚目]: 0/2 blocks marked as read\n' +
      'notes understood: 0\nachievements: 0 (0 G)\n',
  )
  expect(without.output).not.toContain('📖 page 2')
  expect(noBrief).toBe('📖 page 3: 0/2 blocks marked as read (dw explain --progress shows every page)')
})

// Value: protects=a page corrected after the reader closed it, or went elsewhere, does not make the agent wait for a page
//   nobody draws and then say that the HUD is closed
//   fails_when=dw waits for a report that never comes, or says rewritten for a page that is before the reader
test('a page that is corrected where nobody sees it is said to be rewritten, and one on screen is confirmed', async () => {
  // Arrange
  const { scratch, stacked } = await twoPagesAndSelections()
  await scratch.dw('explain', stacked, '--over', '2')
  // Act
  scratch.write('explain/on-screen', '2 2')
  const away = await scratch.dw('explain', stacked, '--replace')
  scratch.write('explain/on-screen', '3 2')
  const here = await scratch.dw('explain', stacked, '--replace')
  // Assert
  expect([away.status, away.stdout]).toEqual([
    0,
    'explainer: page 3 rewritten (部分適用とは); the reader sees it when they open it again\n',
  ])
  expect([here.status, here.stdout]).toEqual([
    0,
    'explainer: page 3 shown over page 2 (部分適用とは; diagrams: 0)\n',
  ])
})

// Value: protects=the numbers of cleared pages come again, so what was selected on them goes with them, and with a new
//   walkthrough; fails_when=a page of the next walkthrough is stacked with the words of the one before
test('dw explain --clear and dw start forget what was selected on the pages that go', async () => {
  // Arrange
  const { scratch } = await twoPagesAndSelections()
  readyToStart(scratch)
  // Act
  await scratch.dw('explain', '--clear')
  const cleared = existsSync(scratch.at('explain/selections'))
  scratch.write('explain/selections/1.1.json', '{"page":1,"asked":"前の言葉"}')
  const { status } = await scratch.dw('start', '--name', 'over-start')
  // Assert
  expect([cleared, status, existsSync(scratch.at('explain/selections'))]).toEqual([false, 0, false])
})

// Value: protects=the value of --over is no page of its own where dw reads the options before the command: the timing log and
//   a prepared step; fails_when=--over 4 counts as a source
test('--over takes a value wherever dw reads the options of dw explain', async () => {
  // Arrange
  const scratch = makePageScratch()
  const stacked = page(scratch, 'c.md', STACKED)
  scratch.write('timing/walkthrough', 'd1ad5422')
  const card = ['wait-user', '--read', '読んでください', '--no-anchor', '--then', 'explain']
  // Act: a page that has a source, and two steps, of which one has none
  const places = [pagePlace(['--over', '2.1']), pagePlace(['-', '--over', '2.1'])]
  const refused = await scratch.dw(...card, '--over', '2')
  const armed = await scratch.start([...card, stacked, '--over', '2'], { env: { DW_ASK_WAIT: '1' } }).done
  // Assert
  expect(places).toEqual([undefined, 'front'])
  expect(refused.status).toBe(2)
  expect(refused.stderr).toContain('dw wait-user: --then explain cannot run as given: no source')
  expect(armed.stderr).not.toContain('cannot run as given')
  expect(armed.status).not.toBe(2)
})

// Value: protects=dw says what kind of thing it has shown, in words of its closed list: a page in front or behind the app's
//   window, and a Note that is a step, a kept answer or a plain one
//   fails_when=dw explain --hide counts as a page shown, a --back page as one in front, or what follows --title or --local is
//   read as an option (issue 176); seam=the HUD's frames of Notes, and its mark of a page's first render
test('dw marks a page as in front or behind and a Note as a step, a kept answer or a plain one, and dw explain --hide is no page', async () => {
  // Arrange: a HUD that marks each page it draws, and reports the frame of each Note
  const scratch = makePageScratch()
  scratch.record()
  scratch.write('timing/walkthrough', 'd1ad5422')
  const file = page(scratch, 'page.md', '# 題\n')
  drawPages(scratch, { marksTimes: true })
  const timer = setInterval(() => showNotes(scratch), 20)
  onTestFinished(() => clearInterval(timer))
  const LOCAL = 'https://github.com/acme/shop/blob/main/a.ts'
  const forms = [
    ['page.md'],
    ['page.md', '--back'],
    ['--title', 'page.md', '--back', 'other.md'],
    ['--title', '--back', 'page.md'],
    ['--hide'],
    ['--show'],
    ['--progress'],
    ['--clear'],
    ['--page', '3', 'fixed.md'],
    ['-'],
    ['page.md', '--local', LOCAL, '--back'],
    ['--local', LOCAL, 'page.md', '--back'],
  ]
  // Act
  const places = forms.map(pagePlace)
  await scratch.dw('explain', '--hide')
  await scratch.dw('explain', file, '--replace', '--back')
  await scratch.dw('explain', file, '--replace', '--title', '--back')
  for (const args of [['一つ目', '--step', 'one'], ['答え', '--keep', '--title', '質問'], ['ただのメモ']]) {
    await scratch.dw('note', ...args)
  }
  // Assert
  expect(places).toEqual([
    'front',
    'back',
    'back',
    'front',
    undefined,
    undefined,
    undefined,
    undefined,
    'front',
    'front',
    'front',
    undefined,
  ])
  const shown = (scratch.read('timing/dw.tsv') ?? '')
    .split('\n')
    .map((line) => line.split('\t').slice(1).join(' '))
    .filter((line) => /^dw\.(?:page|note)/.test(line))
  expect(shown).toEqual(['dw.page front', 'dw.note step', 'dw.note keep', 'dw.note plain'])
})

/** Reports the frame of every Note on file, as the Note panel does once a Note is on screen. */
function showNotes(scratch: Scratch): void {
  const show = (note: string, shown: string): void => {
    const text = scratch.read(note)
    if (text === undefined || text === '') return
    const { id } = JSON.parse(text) as { id: string }
    if (!scratch.read(shown)?.includes(id)) scratch.write(shown, `{"id":"${id}","frame":[10,20,460,236]}`)
  }
  show('explain/note.json', 'explain/note-shown.json')
  for (const name of namesIn(scratch.at('explain/kept'))) {
    if (!name.endsWith('.json') || name.endsWith('-shown.json')) continue
    show(`explain/kept/${name}`, `explain/kept/${name.replace(/\.json$/, '-shown.json')}`)
  }
}

/** A page 1 on screen, which the Record holds too. */
async function onePageShown(): Promise<{ scratch: Scratch; record: string; shown: string }> {
  const scratch = makePageScratch()
  drawPages(scratch)
  const record = scratch.record()
  const shown = '# 一枚目\n\n表示中\n'
  await scratch.dw('explain', page(scratch, 'shown.md', shown))
  return { scratch, record, shown }
}

test('a replacement page that cannot be read leaves the page and its recorded copy as they were', async () => {
  // Arrange
  const { scratch, record, shown } = await onePageShown()
  const source = page(scratch, 'locked.md', '# 差し替え\n')
  chmodSync(source, 0o000)
  // Act
  const { status, stderr } = await scratch.dw('explain', source, '--page', '1')
  // Assert
  expect(status).toBe(1)
  expect(stderr).toContain(`dw: ${source} could not be read: nothing changed\n`)
  expect(scratch.read('explain/pages/001.md')).toBe(shown)
  expect(textOf(record, 'pages/01-一枚目.md')).toBe(shown)
})

// Value: protects=issue 80: dw explain shows a page's file called -n, and the page it takes the place of is not emptied
//   fails_when=dw takes the name for an option, reads standard input, and shows an empty page
//   no_claim=other commands of dw that take a file
test('dw explain shows a page whose file is called -n, and leaves no empty page in the place of the one it replaces', async () => {
  // Arrange
  const { scratch, record } = await onePageShown()
  const text = '# 一枚目\n\n名前が -n のファイル\n'
  page(scratch, '-n', text)
  // Act
  const { status } = await scratch.dw('explain', '-n', '--page', '1')
  // Assert
  expect(status).toBe(0)
  expect(scratch.read('explain/pages/001.md')).toBe(text)
  expect(textOf(record, 'pages/01-一枚目.md')).toBe(text)
})

// Value: protects=the agent can tell how far the reader got: page by page the blocks marked as read, which page is on screen,
//   the Notes understood and the achievements; the line after a hand-over says it for the page on screen
//   fails_when=--progress prints nothing or loses a page, or the page on screen is not named
//   seam=progress.json and index.json as the HUD writes them; no_claim=the HUD marking a block as read
test("dw explain --progress says how far each page was read and which page is on screen, and so does dw wait-user's line for that page", async () => {
  // Arrange
  const scratch = makePageScratch()
  scratch.write(
    'explain/index.json',
    '{"current":2,"pages":[{"n":1,"title":"全体の流れ","file":"pages/001.html"},{"n":2,"title":"ログインの処理","file":"pages/002.html"}]}\n',
  )
  scratch.write(
    'explain/progress.json',
    '{"pages":{"2":{"read":[1,3],"total":5},"1":{"read":[1,2,3,4],"total":4}},"notes":1}\n',
  )
  // Act
  const marked = await scratch.dw('explain', '--progress')
  const brief = readingBrief(scratch.call().dw)
  rmSync(scratch.at('explain/progress.json'))
  const nothing = await scratch.dw('explain', '--progress')
  // Assert
  expect([marked.status, marked.output]).toEqual([
    0,
    'page 1 [全体の流れ]: 4/4 blocks marked as read\n' +
      'page 2 (on screen) [ログインの処理]: 2/5 blocks marked as read\n' +
      'notes understood: 1\nachievements: 0 (0 G)\n',
  ])
  expect(brief).toBe('📖 page 2: 2/5 blocks marked as read (dw explain --progress shows every page)')
  expect([nothing.status, nothing.output]).toEqual([0, 'reading: nothing marked yet\n'])
})

test('a page added while another dw explain holds the explainer waits, then gives up changing nothing', async () => {
  // Arrange
  const scratch = makePageScratch()
  const record = scratch.record()
  scratch.hold('explain/.dw-lock')
  const source = page(scratch, 'waiting.md', '# 待つページ\n')
  // Act
  const { status, stderr } = await scratch.start(['explain', source], { env: { DW_LOCK_WAIT: '1' } }).done
  // Assert
  expect(status).toBe(1)
  expect(stderr).toContain('is being changed by another dw: nothing changed; run the command again\n')
  expect(namesIn(scratch.at('explain/pages'))).toEqual([])
  expect(namesIn(path.join(record, 'pages'))).toEqual([])
})

/** A panel of the pages 8, 10 and 12, with the reader on page 12: a page rewritten out of sight is not waited for. */
function threePagesFromEight(): Scratch {
  const scratch = makePageScratch()
  scratch.write('explain/pages/008.md', '# 八枚目\n')
  scratch.write('explain/pages/010.md', '# 十枚目\n')
  scratch.write('explain/pages/012.md', '# 十二枚目\n')
  scratch.write(
    'explain/index.json',
    '{"current":12,"pages":[{"n":8,"title":"八枚目","step":"","file":"pages/008.html"},{"n":10,"title":"十枚目","step":"","file":"pages/010.html"},{"n":12,"title":"十二枚目","step":"","file":"pages/012.html"}]}\n',
  )
  return scratch
}

// Why: a shell reads 010 as octal 8 in one place and as 10 in another
test("dw explain --page 010 rewrites page 10 and --page 08 page 8: no other page's files are written", async () => {
  // Arrange
  const scratch = threePagesFromEight()
  // Act
  const ten = await scratch.dw('explain', page(scratch, 'ten.md', '# 直した十枚目\n'), '--page', '010')
  const eight = await scratch.dw('explain', page(scratch, 'eight.md', '# 直した八枚目\n'), '--page', '08')
  // Assert
  expect([ten.status, eight.status]).toEqual([0, 0])
  expect(listedPages(scratch).map(({ n, title, file }) => [n, title, file])).toEqual([
    [8, '直した八枚目', 'pages/008.html'],
    [10, '直した十枚目', 'pages/010.html'],
    [12, '十二枚目', 'pages/012.html'],
  ])
  expect(['008', '010', '012'].map((name) => scratch.read(`explain/pages/${name}.md`))).toEqual([
    '# 直した八枚目\n',
    '# 直した十枚目\n',
    '# 十二枚目\n',
  ])
  expect(namesIn(scratch.at('explain/pages'))).toEqual(['008.html', '008.md', '010.html', '010.md', '012.md'])
})

test('dw explain --page with letters, 0 or ten digits is refused and nothing changes', async () => {
  // Arrange
  const scratch = threePagesFromEight()
  const source = page(scratch, 'ten.md', '# 直した十枚目\n')
  const before = [scratch.read('explain/index.json'), namesIn(scratch.at('explain/pages'))]
  // Act
  const refused = await Promise.all(
    ['1x', '0', '1000000000'].map((number) => scratch.dw('explain', source, '--page', number)),
  )
  // Assert
  expect(refused.map(({ status, stderr }) => [status, stderr])).toEqual([
    [1, 'dw: --page needs a page number (digits only, from 1): nothing changed\n'],
    [1, 'dw: --page needs a page number between 1 and 999999999: nothing changed\n'],
    [1, 'dw: --page needs a page number between 1 and 999999999: nothing changed\n'],
  ])
  expect([scratch.read('explain/index.json'), namesIn(scratch.at('explain/pages'))]).toEqual(before)
})

// Why: a page added meanwhile would drop out of an index that was read before it
test('dw explain --rebuild while another dw adds a page changes nothing and says so', async () => {
  // Arrange
  const scratch = threePagesFromEight()
  const before = scratch.read('explain/index.json')
  scratch.hold('explain/.dw-lock')
  // Act
  const { status, stderr } = await scratch.start(['explain', '--rebuild'], { env: { DW_LOCK_WAIT: '0' } })
    .done
  // Assert
  expect(status).toBe(1)
  expect(stderr).toBe(
    `dw: ${scratch.at('explain')} is being changed by another dw: nothing changed; run the command again\n`,
  )
  expect(scratch.read('explain/index.json')).toBe(before)
  expect(namesIn(scratch.at('explain/pages'))).toEqual(['008.md', '010.md', '012.md'])
})

test('dw explain --rebuild builds every page once the explainer is free', async () => {
  // Arrange
  const scratch = threePagesFromEight()
  const release = scratch.hold('explain/.dw-lock')
  // Act
  const rebuilding = scratch.start(['explain', '--rebuild'])
  release()
  const { status, stdout } = await rebuilding.done
  // Assert
  expect([status, stdout]).toEqual([
    0,
    'explainer: 3 page(s) rebuilt with the current template; the page on screen is loaded again\n',
  ])
  expect([8, 10, 12].map((number) => htmlData(scratch, number)['title'])).toEqual([
    '八枚目',
    '十枚目',
    '十二枚目',
  ])
})

test('a page whose HTML cannot be written is not listed in the explainer', async () => {
  // Arrange: the template cannot be read
  const scratch = makePageScratch()
  const plugin = scratch.pluginWith({ 'explainer/page.html': 'x\n' })
  chmodSync(path.join(plugin, 'explainer/page.html'), 0o000)
  // Act
  const { status, stderr } = await scratch.dw('explain', page(scratch, 'body.md', '本文\n'))
  // Assert
  expect(status).toBe(1)
  expect(stderr).toContain(
    `dw: page 1 could not be built (its HTML could not be written in ${scratch.at('explain/pages')}): the panel does not list it; run the command again\n`,
  )
  expect(listedPages(scratch)).toEqual([])
  expect(namesIn(scratch.at('explain/pages'))).toEqual(['001.md'])
})

test('a marker error from dw explain leaves the panel and the record as they were', async () => {
  // Arrange
  const scratch = makePageScratch()
  const record = scratch.record()
  const source = page(scratch, 'broken.md', '# 壊れた\n\n<!-- hud-only -->\n')
  // Act
  const { status, output } = await scratch.dw('explain', source)
  // Assert
  expect([status, output]).toEqual([
    1,
    `dw: ${source}:3: <!-- hud-only --> is never closed\n` +
      'dw: an audience marker without its partner or written another way (HANDOUT_MARKER): nothing changed; fix the markers and run the command again\n',
  ])
  expect(existsSync(scratch.at('explain/index.json'))).toBe(false)
  expect(namesIn(path.join(record, 'pages'))).toEqual([])
})

// Differs from bash, which wrote the new page over page 1 and then said that the index could not be updated
test.skipIf(process.env['DW_IMPL'] === 'bash')(
  "dw explain writes no page over another one when the panel's index cannot be read",
  async () => {
    // Arrange
    const { scratch, shown } = await onePageShown()
    scratch.write('explain/index.json', '{"current":1,"pages":[{"n":1,')
    // Act
    const { status, stderr } = await scratch.dw('explain', page(scratch, 'next.md', '# 次のページ\n'))
    // Assert
    expect(status).toBe(1)
    expect(stderr).toContain(
      `dw: nothing changed: the explainer's index (${scratch.at('explain/index.json')}) cannot be read.`,
    )
    expect(scratch.read('explain/pages/001.md')).toBe(shown)
  },
)

// Value: protects=a page that is shown and recorded although a file of dw's own beside it cannot be written or removed
//   fails_when=dw explain ends halfway, with the panel's Markdown replaced and the page in neither place, and so does every
//   page after it
test.each(['note.json', '.recording'])(
  'dw explain shows and records its page when a folder has the place of explain/%s',
  async (name) => {
    // Arrange
    const scratch = makePageScratch()
    drawPages(scratch)
    const record = scratch.record()
    scratch.write(`explain/${name}/file`, '')
    // Act
    const { status, stdout } = await scratch.dw('explain', page(scratch, 'page.md', '# 題\n'))
    // Assert
    expect(status).toBe(0)
    expect(stdout).toContain('explainer: page 1 shown (題;')
    expect(namesIn(path.join(record, 'pages'))).toContain('01-題.md')
  },
)

// Value: protects=no page with replacement characters in the panel, and the page before stays
//   fails_when=a source in another encoding is shown as if it were UTF-8
test('dw explain refuses a source that is not UTF-8 and changes nothing', async () => {
  // Arrange
  const scratch = makePageScratch()
  const source = path.join(scratch.folder, 'sjis.md')
  writeFileSync(source, Buffer.from([0x23, 0x20, 0x92, 0x8d, 0x95, 0xb6, 0x0a]))
  // Act
  const { status, output } = await scratch.dw('explain', source)
  // Assert
  expect(status).toBe(1)
  expect(output).toContain('nothing changed')
  expect(scratch.read('explain/index.json')).toBeUndefined()
})

// Value: protects=a page asked for while the panel is emptied is the first page of the empty panel
//   fails_when=it ends because the folder of the pages has gone; no_claim=the bash dw, which ended there
//   seam=the test holds the explainer's lock and takes the folder away, as dw explain --clear does
test.skipIf(process.env['DW_IMPL'] === 'bash')(
  'a dw explain that waited for a dw explain --clear shows its page',
  async () => {
    // Arrange
    const scratch = makePageScratch()
    drawPages(scratch)
    const release = scratch.hold('explain/.dw-lock')
    const showing = scratch.start(['explain', page(scratch, 'page.md', '# 題\n')])
    await eventually(() => existsSync(scratch.at('explain/pages')))
    // Act
    rmSync(scratch.at('explain/pages'), { recursive: true })
    release()
    const { status, stdout } = await showing.done
    // Assert
    expect(status).toBe(0)
    expect(stdout).toContain('explainer: page 1 shown (題;')
  },
)
