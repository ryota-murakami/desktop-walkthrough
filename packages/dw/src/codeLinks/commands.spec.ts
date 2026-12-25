import { spawnSync } from 'node:child_process'
import { copyFileSync, existsSync, mkdirSync, readFileSync, rmSync, symlinkSync } from 'node:fs'
import path from 'node:path'

import { beforeEach, expect, test } from 'vitest'

import { prepareAssets } from '../hud/assets.ts'
import { eventually, type Outcome } from '../testing/scratch.ts'
import {
  copy,
  git,
  LIB_COMMIT,
  linkPage,
  makeCodeScratch,
  said,
  showsNotes,
  showsPages,
  useCodeWorld,
  type CodeScratch,
} from './testing.ts'

// What dw explain, dw note, dw resume and dw end make of the code links. The commands are started as the agent starts
// them; what the reading itself does is in the other spec files of this folder

const world = useCodeWorld()

let scratch: CodeScratch
/** A copy of acme/app, which has working copies of a dependency: vendor/one/a.ts and vendor/two/a.ts */
let app: string

beforeEach(() => {
  scratch = makeCodeScratch()
  app = copy(world.app, path.join(scratch.folder, 'work/app'))
  copy(world.shop, path.join(scratch.folder, 'work/shop'))
  for (const name of ['one', 'two']) scratch.writeAt(path.join(app, 'vendor', name, 'a.ts'), 'one\ntwo\n')
})

const LIB = 'https://github.com/acme/lib/blob/v2.0'

/** The link to src/a.ts at the clone's commit, and its key. */
const link = (): string => `${world.base}/src/a.ts#L1`
const key = (): string => `acme/shop@${world.commit}:src/a.ts`

/** Runs dw in the folder of acme/app. */
const dw = (...args: string[]): Promise<Outcome> => scratch.start(args, { cwd: app }).done

const vendor = (name: string): string => path.join(app, 'vendor', name, 'a.ts')

/** The one row that a table of explain/code/ has for the link's file. */
const row = (name: string): string => `${key()}\t${vendor(name)}\n`

const pairsOf = (origin: string): string | undefined => scratch.read(`explain/code/local/${origin}.tsv`)
const lastPairs = (): string | undefined => scratch.read('explain/code/local.tsv')

/** The page that explain/index.json calls the current one. */
const currentPage = (): number =>
  (JSON.parse(scratch.read('explain/index.json')!) as { current: number }).current

const noteId = ({ stdout }: Outcome): string => /^note: shown .* id=(\S+)$/m.exec(stdout)?.[1] ?? 'none'

/** Lets gh wait at its next call until the function that this gives is called; a later call answers at once. */
function holdGithub(): { isAsked: () => boolean; release: () => void } {
  const held = path.join(scratch.folder, 'held')
  const released = path.join(scratch.folder, 'released')
  for (const one of [held, released]) rmSync(one, { recursive: true, force: true })
  scratch.gh(`if mkdir '${held}' 2>/dev/null; then until [ -e '${released}' ]; do sleep 0.02; done; fi`)
  return { isAsked: () => existsSync(held), release: () => void scratch.writeAt(released, '') }
}

// Value: protects=issue 79: a Note's code is read once the Note is on the screen, and its report is the last thing said
//   fails_when=a missing preview is silent, or gh holds the Note back; no_claim=the window on the screen
test('dw note publishes the Note before reporting a missing link and keeps the linked code', async () => {
  // Arrange
  showsNotes(scratch, scratch.hud())
  const note = scratch.text(linkPage(link(), `${world.base}/src/missing.ts#L2`))
  // Act
  const outcome = await dw('note', note, '--title', 'Source')
  // Assert
  expect(outcome.status).toBe(0)
  expect(outcome.stdout).toMatch(/^note: shown \(Source\) /)
  expect(outcome.stdout.split('\n').slice(1)).toEqual([
    'note: 1 of 2 code links shows no preview',
    `  - src/missing.ts#L2: the path is not in that commit (${world.short})`,
    '',
  ])
  expect(scratch.statuses(`acme/shop@${world.commit}:`, 'src/a.ts')).toEqual(['src/a.ts=ok'])
  const page = scratch.read('explain/note.html')
  expect(page).toContain('function startCodeLinks(')
  expect(page).toContain('window.dwPointer')
})

// Value: protects=issue 79: a kept Note keeps its code and its --local file after the pages are cleared, by itself
//   fails_when=the clear takes the kept Note's code or pair, or the private path is written into the Note's page
//   why_new=the Note without --keep links the same file and is closed by its id first (issue 173)
//   no_claim=the HUD's lookup of the file (scripts/hud-preview-check)
test('the kept Note retains its preview and private dependency path after the pages are cleared', async () => {
  // Arrange
  showsNotes(scratch, scratch.hud())
  const note = scratch.text(linkPage(link()))
  const spaced = scratch.writeAt(path.join(app, 'vendor/example/rule file.ts'), 'one\n')
  const other = await dw('note', note)
  const kept = await dw('note', note, '--keep', '--local', link(), 'vendor/example/rule file.ts')
  // Act
  const closed = await dw('note', '--clear', noteId(other))
  const cleared = await dw('explain', '--clear')
  // Assert
  expect([kept.status, closed.status, cleared.status]).toEqual([0, 0, 0])
  expect(scratch.read('explain/note.json')).toBeUndefined()
  const page = scratch.read(`explain/kept/${noteId(kept)}.html`)
  expect(page).toContain('src/a.ts')
  expect(page).not.toContain('rule file.ts')
  expect(scratch.statuses(`acme/shop@${world.commit}:`, 'src/a.ts')).toEqual(['src/a.ts=ok'])
  expect(lastPairs()).toBe(`${key()}\t${spaced}\n`)
})

// Value: protects=a clear that names the cache applies to the Notes' code too; fails_when=an open Note keeps it
test("dw explain --clear-code forgets the Note's paths and files even with a Note open", async () => {
  // Arrange
  showsNotes(scratch, scratch.hud())
  await dw('note', scratch.text(linkPage(link())), '--keep', '--local', link(), 'vendor/one/a.ts')
  const before = lastPairs()
  // Act
  const { status } = await dw('explain', '--clear-code')
  // Assert
  expect(before).toBe(row('one'))
  expect(status).toBe(0)
  expect(existsSync(scratch.at('explain/code'))).toBe(false)
})

// Value: protects=one file for every range of a linked file, and the last pair counts; fails_when=the pair stands under the
//   link's lines, or the first one stays
test('dw explain shares one dependency path across ranges and accepts a later correction', async () => {
  // Arrange
  showsPages(scratch, scratch.hud())
  const page = scratch.text(linkPage(link()))
  // Act
  const { status } = await dw(
    ...['explain', page, '--local', link(), 'vendor/one/a.ts'],
    ...['--local', `${world.base}/src/a.ts#L2`, vendor('two')],
  )
  // Assert
  expect(status).toBe(0)
  expect(lastPairs()).toBe(row('two'))
})

// Value: protects=issue 176: the editor button of a preview opens the file its own Note or page gave, also after another one
//   gave another file; fails_when=one table keeps one file per link for all of them
//   no_claim=the HUD's lookup (U485) and the press (W62 of scripts/hud-preview-check)
test('each kept Note and each page keeps the --local file it gave, and local.tsv the last one', async () => {
  // Arrange
  const hud = scratch.hud()
  showsNotes(scratch, hud)
  showsPages(scratch, hud)
  const text = scratch.text(linkPage(link()))
  // Act
  const first = noteId(await dw('note', text, '--keep', '--local', link(), 'vendor/one/a.ts'))
  const second = noteId(await dw('note', text, '--keep', '--local', link(), 'vendor/two/a.ts'))
  await dw('explain', text, '--local', link(), 'vendor/one/a.ts')
  // Assert
  expect(first).not.toBe(second)
  expect(pairsOf(`note-${first}`)).toBe(row('one'))
  expect(pairsOf(`note-${second}`)).toBe(row('two'))
  expect(pairsOf(`page-${currentPage()}`)).toBe(row('one'))
  expect(lastPairs()).toBe(row('one'))
})

// Value: protects=issue 176: a page's table follows the page; fails_when=it outlives the page it was given with, so a page
//   that gave none opens the file an earlier page of its number gave; seam=a kept Note keeps explain/code/ over the clear
test("a page's --local table stays through a rebuild and goes with a page written again without a pair, also after a clear", async () => {
  // Arrange
  const hud = scratch.hud()
  showsNotes(scratch, hud)
  showsPages(scratch, hud)
  const text = scratch.text(linkPage(link()))
  await dw('note', text, '--keep')
  await dw('explain', text, '--local', link(), 'vendor/one/a.ts')
  // Act
  await dw('explain', '--rebuild')
  const rebuilt = pairsOf('page-1')
  await dw('explain', text, '--replace')
  const writtenAgain = pairsOf('page-1')
  await dw('explain', text, '--replace', '--local', link(), 'vendor/two/a.ts')
  const givenAgain = pairsOf('page-1')
  await dw('explain', '--clear')
  await dw('explain', text)
  // Assert
  expect([rebuilt, writtenAgain, givenAgain]).toEqual([row('one'), undefined, row('two')])
  expect(currentPage()).toBe(1)
  expect(scratch.statuses(`acme/shop@${world.commit}:`, 'src/a.ts')).toEqual(['src/a.ts=ok'])
  expect(pairsOf('page-1')).toBeUndefined()
})

// Value: protects=issue 176: a page's table is the one its newest build gave; fails_when=the command that reads last writes
//   its pairs whatever build the page holds, or a page written while Code previews are off leaves the table of before
//   why_new=the tests above run each dw explain to its end; seam=gh holds the read of the earlier one until the later ended
test('a page keeps the --local table of its newest build: not a later read of an earlier build, also after a rebuild, nor one from before previews went off', async () => {
  // Arrange
  showsPages(scratch, scratch.hud())
  const page = scratch.text(linkPage(link(), `${LIB}/README.md`))
  await dw('explain', page, '--local', link(), 'vendor/two/a.ts')
  const afterTheEarlierRead = async (...between: string[][]): Promise<(string | undefined)[]> => {
    const github = holdGithub()
    const earlier = scratch.start(['explain', page, '--page', '1', '--local', link(), 'vendor/one/a.ts'], {
      cwd: app,
    })
    await eventually(github.isAsked, 15_000)
    for (const args of between) await dw(...args)
    github.release()
    await earlier.done
    return [pairsOf('page-1'), lastPairs()]
  }
  const later = ['explain', page, '--page', '1', '--local', link(), 'vendor/two/a.ts']
  // Act
  const afterALaterBuild = await afterTheEarlierRead(later)
  const afterARebuild = await afterTheEarlierRead(later, ['explain', '--rebuild'])
  scratch.write('settings.json', '{"explain.codePreview": 0}\n')
  await dw('explain', page, '--page', '1')
  // Assert
  expect(afterALaterBuild).toEqual([row('two'), row('two')])
  expect(afterARebuild).toEqual([row('two'), row('two')])
  expect([pairsOf('page-1'), lastPairs()]).toEqual([undefined, row('two')])
})

// Value: protects=issue 176 (the review of #219): the table is in place before the page is listed, also when dw ends before
//   its code read; fails_when=dw keeps the pairs in its code read: until then a press on the new page opens the file the page
//   before it gave; seam=the test holds the Record's lock, so dw waits right after it listed the page
test('a page written again is listed with its own --local table: none when it gave no pair, its own pair when it gave one', async () => {
  // Arrange
  showsPages(scratch, scratch.hud())
  scratch.record()
  const page = scratch.text(linkPage(link()))
  await dw('explain', page, '--local', link(), 'vendor/one/a.ts')
  const tableAtListing = async (...pair: string[]): Promise<string | undefined> => {
    const before = scratch.stamps('explain/index.json')['explain/index.json']
    const release = scratch.hold('../config/walkthroughs/demo/pages/.dw-lock')
    const explaining = scratch.start(['explain', page, '--page', '1', ...pair], { cwd: app })
    await eventually(() => scratch.stamps('explain/index.json')['explain/index.json'] !== before, 15_000)
    const table = pairsOf('page-1')
    release()
    await explaining.done
    return table
  }
  // Act
  const withoutPair = await tableAtListing()
  const withPair = await tableAtListing('--local', link(), 'vendor/two/a.ts')
  // Assert
  expect([withoutPair, withPair]).toEqual([undefined, row('two')])
})

// Value: protects=a clear of the cache wins over the read of a Note that the HUD has not confirmed yet, which can take 4 s
//   fails_when=the Note takes the generation of the cache once it is confirmed, after the clear
test("a Note's code read keeps nothing when the cache was cleared while the HUD confirmed the Note", async () => {
  // Arrange
  const shown = showsNotes(scratch, scratch.hud())
  shown.confirms = false
  const note = scratch.text(linkPage(link()))
  const noting = scratch.start(['note', note, '--local', link(), 'vendor/one/a.ts'], { cwd: app })
  await eventually(() => scratch.read('explain/note.json') !== undefined, 15_000)
  // Act
  await dw('explain', '--clear-code')
  shown.confirms = true
  const { status, stdout } = await noting.done
  // Assert
  expect(status).toBe(0)
  expect(stdout).toMatch(/^note: shown /)
  expect(existsSync(scratch.at('explain/code'))).toBe(false)
})

// Value: protects=issue 215: a click on a Note's dependency link opens the file it gave from its first moment on; local.tsv
//   takes the pair once the Note is shown, before another Note can show, and never again
//   fails_when=dw keeps the pairs once the HUD confirmed the Note, a Note that never shows changes other links, or the read
//   takes back what a later Note gave; seam=the HUD's report is held, then gh; no_claim=the HUD's lookup (U485)
test("a Note's --local pair is in its own table before the Note is on screen, and the last one given once it is shown, before a later Note's", async () => {
  // Arrange
  const shown = showsNotes(scratch, scratch.hud())
  shown.confirms = false
  const github = holdGithub()
  scratch.write('explain/code/local.tsv', row('one'))
  const note = scratch.text(linkPage(link(), `${LIB}/README.md`))
  // Act: the Note is in place and not confirmed
  const noting = scratch.start(['note', note, '--local', link(), 'vendor/two/a.ts'], { cwd: app })
  const json = await eventually(() => scratch.read('explain/note.json'), 15_000)
  const { id } = JSON.parse(json) as { id: string }
  const inPlace = [pairsOf(`note-${id}`), lastPairs()]
  // Act: it is shown, and its read goes on while a later Note gives its own file
  shown.confirms = true
  await eventually(github.isAsked, 15_000)
  const onScreen = lastPairs()
  scratch.write('explain/code/local.tsv', row('one'))
  github.release()
  const { status, output } = await noting.done
  // Assert
  expect(inPlace).toEqual([row('two'), row('one')])
  expect(onScreen).toBe(row('two'))
  expect(lastPairs()).toBe(row('one'))
  expect(status).toBe(0)
  expect(output).not.toContain('--local ignored')
})

// Value: protects=the setting turns the reading off for Notes too; fails_when=git or gh is asked, or a pair is kept
test('dw note reads no code or dependency when explain.codePreview is off', async () => {
  // Arrange
  showsNotes(scratch, scratch.hud())
  scratch.write('settings.json', '{"explain.codePreview": 0}\n')
  // Act
  const { status } = await dw('note', scratch.text(linkPage(link())), '--local', link(), 'vendor/one/a.ts')
  // Assert
  expect(status).toBe(0)
  expect(existsSync(scratch.at('explain/code'))).toBe(false)
  expect([scratch.calls('git'), scratch.calls('gh')]).toEqual([[], []])
})

// Value: protects=issue 79: a folder given to --local is refused before anything changes; fails_when=the refusal comes after
//   the Note was replaced, or after the pair was written (issue 173)
test('a local editor target must name a regular file, and the Note on screen stays as it was', async () => {
  // Arrange
  showsNotes(scratch, scratch.hud())
  await dw('note', scratch.text('前のメモ\n'))
  const before = scratch.stamps('explain/note.json', 'explain/note.html')
  // Act
  const { status, output } = await dw('note', scratch.text(linkPage(link())), '--local', link(), 'vendor')
  // Assert
  expect([status, output]).toEqual([1, 'dw: --local needs a GitHub blob URL and a readable local file\n'])
  expect(scratch.stamps('explain/note.json', 'explain/note.html')).toEqual(before)
  expect(lastPairs()).toBeUndefined()
})

// Value: protects=a pair without its file; fails_when=the next option or nothing is taken for the file
test('dw explain refuses a dependency link without a local file', async () => {
  // Act
  const { status, output } = await dw('explain', scratch.text(linkPage(link())), '--local', link())
  // Assert
  expect([status, output]).toEqual([1, 'dw: --local needs a GitHub blob URL and a readable local file\n'])
  expect(scratch.read('explain/index.json')).toBeUndefined()
})

// Value: protects=a pair that no link of the text uses is said; fails_when=a Note without a link loses it in silence
test('dw note reports an unused --local pair after showing a Note without links', async () => {
  // Arrange
  showsNotes(scratch, scratch.hud())
  // Act
  const { status, stdout, stderr } = await dw(
    ...['note', 'No source link.', '--no-anchor', '--local', link(), 'vendor/one/a.ts'],
  )
  // Assert
  expect(status).toBe(0)
  expect(stdout).toMatch(/^note: shown /)
  expect(said(stderr)).toBe(`dw: --local ignored: no matching link for ${key()}\n`)
  expect(lastPairs()).toBeUndefined()
})

// Value: protects=the same for a page whose GitHub link is no code link; fails_when=code is read for a pair alone
test('dw explain reports an unused --local pair without reading any code', async () => {
  // Arrange
  showsPages(scratch, scratch.hud())
  const page = scratch.text('See [the tree](https://github.com/acme/shop/tree/main).\n')
  // Act
  const { status, stderr } = await dw('explain', page, '--local', link(), 'vendor/one/a.ts')
  // Assert
  expect(status).toBe(0)
  expect(said(stderr)).toBe(`dw: --local ignored: no matching link for ${key()}\n`)
  expect(lastPairs()).toBeUndefined()
  expect([scratch.calls('git'), scratch.calls('gh')]).toEqual([[], []])
})

// Value: protects=a page without a problem says no more than that it is shown; fails_when=a resolved link prints a line
test("a page whose links all resolve adds no line to dw explain's output", async () => {
  // Arrange
  showsPages(scratch, scratch.hud())
  scratch.onGithub('acme/lib', 'v2.0', world.files)
  const page = scratch.text(
    linkPage(`${world.base}/src/a.ts#L3-L5`, `${world.base}/README.md`, `${LIB}/lib/Parser.php#L1`),
  )
  // Act
  const { status, stdout } = await dw('explain', page)
  // Assert
  expect([status, stdout]).toEqual([0, 'explainer: page 1 shown (コードの頁; diagrams: 0)\n'])
  expect(scratch.statuses('acme/lib@v2.0:', 'lib/Parser.php')).toEqual(['lib/Parser.php=ok'])
})

// Value: protects=dw explain ends with the status it had without a report, and the report comes last, on each way out
//   fails_when=a report is lost or stands before the command's own line, or changes the status; why_new=the report is held
//   back over five ways out; no_claim=the ways out before a page is built: nothing is read for them
test('dw explain keeps its exit status and prints the code report last on every way out: shown, problem, unconfirmed, rewritten, unkept record', async () => {
  // Arrange
  const gone = linkPage(`${world.base}/src/Gone.tsx#L1`)
  const report = `explainer: page 1: 1 of 1 code link shows no preview\n  - src/Gone.tsx#L1: the path is not in that commit (${world.short})\n`
  const explain = async (one: CodeScratch, ...args: string[]): Promise<[number, string]> => {
    const { status, stdout } = await one.start(['explain', one.text(gone), ...args], { cwd: app }).done
    return [status, stdout]
  }
  const shown = makeCodeScratch()
  showsPages(shown, shown.hud())
  const problem = makeCodeScratch()
  showsPages(problem, problem.hud()).errors = ['boom']
  const unconfirmed = makeCodeScratch()
  // The reader is on page 2 as page 1 is written again
  const rewritten = makeCodeScratch()
  showsPages(rewritten, rewritten.hud())
  for (const _page of [1, 2]) await explain(rewritten)
  const unkept = makeCodeScratch()
  showsPages(unkept, unkept.hud())
  unkept.record()
  unkept.hold('../config/walkthroughs/demo/pages/.dw-lock')
  unkept.env['DW_LOCK_WAIT'] = '1'
  // Act
  const outcomes = await Promise.all([
    explain(shown),
    explain(problem),
    explain(unconfirmed),
    explain(rewritten, '--page', '1'),
    explain(unkept),
  ])
  // Assert
  const page = unconfirmed.at('explain/pages/001.html')
  expect(outcomes.slice(0, 4)).toEqual([
    [0, `explainer: page 1 shown (コードの頁; diagrams: 0)\n${report}`],
    [
      1,
      `explainer: page 1 shown with 1 problem(s): fix the source, then dw explain <file> --page 1\n  - boom\n${report}`,
    ],
    [
      3,
      `explainer: page 1 written, but the panel did not confirm it rendered (HUD closed?): ${page}\n${report}`,
    ],
    [0, `explainer: page 1 rewritten (コードの頁); the reader sees it when they open it again\n${report}`],
  ])
  const [status, stdout] = outcomes[4]!
  expect(status).toBe(1)
  expect(stdout).toMatch(/^explainer: page 1 is shown, but the record could not keep it /)
  expect(stdout.endsWith(`\n${report}`)).toBe(true)
}, 60_000)

/** The text of a page whose marker has no partner: it cannot be built. */
const brokenPage = (): string => `# 三枚目\n\n<!-- hud-only -->\n[x](${world.base}/docs/my%20file.md#L1)\n`

/** Pages 1 to 3 in the Explainer: 1 and 2 with a link that resolves and the one given, 3 that cannot be built. */
function threePages(first: string, second: string): void {
  const pages = ['一枚目', '二枚目', '三枚目'].map((title, at) => ({
    n: at + 1,
    title,
    step: '',
    file: `pages/00${at + 1}.html`,
  }))
  scratch.write('explain/index.json', JSON.stringify({ current: 3, pages }))
  scratch.write('explain/pages/001.md', linkPage(`${world.base}/src/a.ts#L1`, first))
  scratch.write('explain/pages/002.md', linkPage(`${world.base}/src/b.ts`, second))
  scratch.write('explain/pages/003.md', brokenPage())
}

/** The same pages as a Record that dw resume takes up, and what a start needs: a HUD, agent-desktop and the sounds. */
function recordToResume(first: string, second: string): void {
  scratch.program('agent-desktop', `echo '{"ok":true,"data":{}}'`)
  scratch.program('python3', 'mkdir -p "$3" && echo "{}" > "$3/sounds.json"')
  scratch.placeHud()
  scratch.onGithub('acme/lib', 'v2.0', world.files)
  const pages = path.join(scratch.records, 'code-resume/pages')
  scratch.writeAt(path.join(pages, '../journal.md'), '# 記録：code-resume\n')
  scratch.writeAt(path.join(pages, '01-一枚目.md'), linkPage(`${world.base}/src/a.ts#L1`, first))
  scratch.writeAt(path.join(pages, '02-二枚目.md'), linkPage(`${LIB}/lib/Parser.php#L1`, second))
  scratch.writeAt(path.join(pages, '03-三枚目.md'), brokenPage())
  scratch.writeAt(path.join(pages, 'sections.tsv'), '1\t\n2\t\n3\t\n')
}

/** Starts a walkthrough, and ends its HUD with the test. */
async function starts(...args: string[]): Promise<Outcome> {
  const outcome = await dw(...args)
  scratch.write('quit', '')
  await eventually(() => scratch.read('hud.pid') === undefined)
  rmSync(scratch.at('quit'))
  return outcome
}

const goneReport = (page: number, file: string): string =>
  `explainer: page ${page}: 1 of 2 code links shows no preview\n  - src/${file}#L1: the path is not in that commit (${world.short})\n`

const shopKeys = (...files: string[]): string[] =>
  files.map((file) => `acme/shop@${world.commit}:src/${file}`)

// Value: protects=a rebuild fills the cache for every page it built, and reports page by page after its own lines
//   fails_when=a page is skipped, or the code of a page that kept its build is read
test('dw explain --rebuild reads the code of each page it built, not of the page that kept its build, and reports page by page after its own lines', async () => {
  // Arrange
  threePages(`${world.base}/src/Gone.tsx#L1`, `${world.base}/src/Gone2.tsx#L1`)
  // Act
  const { status, stdout } = await dw('explain', '--rebuild')
  // Assert
  expect(status).toBe(0)
  expect(stdout).toBe(
    'explainer: 2 page(s) rebuilt with the current template; the page on screen is loaded again\n' +
      'explainer: 1 page(s) kept their previous build: fix their markers (dw explain <file> --page N)\n' +
      goneReport(1, 'Gone.tsx') +
      goneReport(2, 'Gone2.tsx'),
  )
  expect(Object.keys(scratch.index())).toEqual(shopKeys('a.ts', 'Gone.tsx', 'b.ts', 'Gone2.tsx'))
})

// Value: protects=a resumed walkthrough has the code of its pages; fails_when=the old cache is removed after the read, or
//   the code of the stand-in for a page that cannot be built is read; no_claim=a real HUD that loads the pages
test('dw resume reads the code of each page it restored, not of the stand-in, though it starts by removing the old cache', async () => {
  // Arrange
  recordToResume(`${world.base}/src/Gone.tsx#L1`, `${world.base}/src/Gone2.tsx#L1`)
  scratch.write(
    'explain/code/index.json',
    '{"v":1,"files":{"acme/old@main:a.ts":{"status":"missing","reason":""}}}',
  )
  // Act
  const { status, output } = await starts('resume', 'code-resume')
  // Assert
  expect(status).toBe(0)
  expect(output).toContain(goneReport(1, 'Gone.tsx'))
  expect(output).toContain(goneReport(2, 'Gone2.tsx'))
  expect(output).toContain('page 3 shows a stand-in')
  expect(Object.keys(scratch.index())).toEqual([
    ...shopKeys('a.ts', 'Gone.tsx'),
    'acme/lib@v2.0:lib/Parser.php',
    ...shopKeys('Gone2.tsx'),
  ])
})

// Value: protects=the reports of a rebuild and a resume change no status, and links that resolve print nothing
//   fails_when=a failed read ends the command with another status
test('dw explain --rebuild and dw resume keep their exit status with and without links that show no preview', async () => {
  // Arrange
  const resolved = [`${world.base}/README.md`, `${world.base}/src/b.ts`] as const
  const unresolved = [`${world.base}/src/Gone.tsx#L1`, `${world.base}/src/Gone2.tsx#L1`] as const
  const counted = ({ status, output }: Outcome): [number, number] => [
    status,
    output.split('\n').filter((line) => line.includes('code link')).length,
  ]
  // Act
  threePages(...resolved)
  const outcomes = [counted(await dw('explain', '--rebuild'))]
  threePages(...unresolved)
  outcomes.push(counted(await dw('explain', '--rebuild')))
  recordToResume(...resolved)
  outcomes.push(counted(await starts('resume', 'code-resume')))
  rmSync(path.join(scratch.folder, 'github'), { recursive: true })
  recordToResume(...unresolved)
  outcomes.push(counted(await starts('resume', 'code-resume')))
  // Assert: one line of the two pages each
  expect(outcomes).toEqual([
    [0, 0],
    [0, 2],
    [0, 0],
    [0, 2],
  ])
})

// Value: protects=the code of pages that are gone goes with them; fails_when=the clear or the start leaves it
test('dw explain --clear and the start of a new walkthrough remove explain/code/', async () => {
  // Arrange
  recordToResume(link(), link())
  const code = scratch.at('explain/code/index.json')
  // Act
  await scratch.code(app, linkPage(link()))
  const read = existsSync(code)
  const cleared = await dw('explain', '--clear')
  const afterTheClear = existsSync(scratch.at('explain/code'))
  await scratch.code(app, linkPage(link()))
  const readAgain = existsSync(code)
  const started = await starts('start', '--name', 'code-fresh')
  // Assert
  expect([read, readAgain]).toEqual([true, true])
  expect([cleared.status, afterTheClear]).toEqual([0, false])
  expect([started.status, existsSync(scratch.at('explain/code'))]).toEqual([0, false])
})

// Value: protects=a gh that hangs holds a rebuild once, not once for each page; fails_when=the next page asks it again
test("after one gh call timed out a rebuild makes no further call: the next page's file is unread, GitHub did not answer", async () => {
  // Arrange
  threePages(
    `https://github.com/acme/ghost/blob/${LIB_COMMIT}/README.md`,
    `https://github.com/acme/other/blob/${LIB_COMMIT}/README.md`,
  )
  scratch.gh('exec sleep 60')
  scratch.env['DW_CODE_WAIT'] = '1'
  // Act
  const { status, stdout } = await dw('explain', '--rebuild')
  // Assert
  const line = '  - README.md: GitHub did not answer (aaaaaaa)'
  expect(status).toBe(0)
  expect(stdout.split('\n').filter((one) => one === line)).toHaveLength(2)
  expect(scratch.calls('gh')).toHaveLength(1)
  expect(scratch.index()[`acme/other@${LIB_COMMIT}:README.md`]?.reason).toBe('GitHub did not answer')
})

// Value: protects=the setting holds for every command that reads code; fails_when=a rebuild or a resume asks git or gh
test('with explain.codePreview off, dw explain, --rebuild and dw resume skip reading code links', async () => {
  // Arrange
  const hud = scratch.hud()
  showsPages(scratch, hud)
  scratch.write('settings.json', '{"explain.codePreview": 0}\n')
  const wasRead = (): boolean =>
    scratch.calls('git').length + scratch.calls('gh').length > 0 || existsSync(scratch.at('explain/code'))
  // Act
  const explained = await dw('explain', scratch.text(linkPage(link(), `${LIB}/lib/Parser.php#L1`)))
  const read = [wasRead()]
  threePages(link(), link())
  const rebuilt = await dw('explain', '--rebuild')
  read.push(wasRead())
  // A resume ends the HUD before it, and this one is the test's own process
  hud.stop()
  recordToResume(link(), link())
  const resumed = await starts('resume', 'code-resume')
  read.push(wasRead())
  // Assert
  expect([explained.status, rebuilt.status, resumed.status]).toEqual([0, 0, 0])
  expect(read).toEqual([false, false, false])
})

// Value: protects=the reader has the HUD and its pages while gh takes its time; fails_when=the code is read first
//   seam=git notes at each call whether the HUD's process has written hud.pid
test("dw resume launches the HUD before reading restored pages' code links", async () => {
  // Arrange
  recordToResume(`${world.base}/README.md`, `${world.base}/src/b.ts`)
  const order = path.join(scratch.folder, 'order')
  scratch.git(`[ -s "$DW_HOME/hud.pid" ] && echo 'HUD up' >> '${order}' || echo 'no HUD' >> '${order}'`)
  // Act
  const { status } = await starts('resume', 'code-resume')
  // Assert
  expect(status).toBe(0)
  expect(new Set(readFileSync(order, 'utf8').trimEnd().split('\n'))).toEqual(new Set(['HUD up']))
  expect(scratch.statuses(`acme/shop@${world.commit}:`, 'src/a.ts')).toEqual(['src/a.ts=ok'])
})

/** Marks the sounds as rendered from this plugin's script: prepareAssets then copies the pages alone. */
function soundsAreThere(): void {
  scratch.program('python3', 'mkdir -p "$3" && echo "{}" > "$3/sounds.json"')
}

// Value: protects=the page the Code preview draws a file in is this version's; fails_when=the copy is dropped, and a HUD
//   opens an empty page; no_claim=the page's contents (packages/codepreview)
test("prepare_assets copies explainer/code.html to the explainer's folder", async () => {
  // Arrange
  soundsAreThere()
  // Act
  await prepareAssets(scratch.dwCall.dw)
  // Assert
  expect(scratch.read('explain/code.html')).toBe(
    readFileSync(path.join(scratch.plugin, 'explainer/code.html'), 'utf8'),
  )
})

// Value: protects=dw writes no page through a link, and the check of the committed builds is this repository's alone: a copy
//   of the plugin inside another repository has no history of its own
//   fails_when=the file that a link points at is written, or the check compares with the outer repository
test('prepare_assets never writes through a symlink at code.html, and scripts/check skips committed_builds in an outer git repo', async () => {
  // Arrange
  soundsAreThere()
  const outside = path.join(scratch.folder, 'outside.html')
  symlinkSync(outside, scratch.at('explain/code.html'))
  const inner = path.join(scratch.folder, 'outer/vendor/my-copy')
  mkdirSync(path.join(inner, 'packages/mirror/dist'), { recursive: true })
  git(path.join(scratch.folder, 'outer'), 'init', '-q', '.')
  copyFileSync(path.join(scratch.plugin, 'scripts/check'), path.join(inner, 'check'))
  // Act
  await prepareAssets(scratch.dwCall.dw)
  const { stdout } = spawnSync(
    '/bin/bash',
    ['-c', `sed -n '/^committed_builds() {$/,/^}$/p' check > part.sh; source part.sh; committed_builds 2>&1`],
    { cwd: inner, encoding: 'utf8' },
  )
  // Assert
  expect(existsSync(outside)).toBe(false)
  expect(stdout).toContain('skipped')
})
