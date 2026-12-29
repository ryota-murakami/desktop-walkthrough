import { existsSync, rmSync } from 'node:fs'
import path from 'node:path'

import { beforeEach, expect, test } from 'vitest'

import { eventually, type Outcome, standWhile } from '../testing/scratch.ts'
import {
  copy,
  linkPage,
  makeCodeScratch,
  said,
  showsNotes,
  showsPages,
  useCodeWorld,
  type CodeScratch,
} from './testing.ts'

// What dw note and dw explain make of --local pairs and of a Note's links. The commands are started as the agent starts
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
  scratch.gh(`if mkdir '${held}' 2>/dev/null; then ${standWhile(`[ ! -e '${released}' ]`)}; fi`)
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
    'explain',
    page,
    '--local',
    link(),
    'vendor/one/a.ts',
    '--local',
    `${world.base}/src/a.ts#L2`,
    vendor('two'),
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
  scratch.write('settings.json', '{"explain.codePreview": 0, "note.on": 1}\n')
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
  scratch.write('settings.json', '{"explain.codePreview": 0, "note.on": 1}\n')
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
    'note',
    'No source link.',
    '--no-anchor',
    '--local',
    link(),
    'vendor/one/a.ts',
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
