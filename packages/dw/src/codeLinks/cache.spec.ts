import { chmodSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, symlinkSync } from 'node:fs'
import path from 'node:path'

import { expect, onTestFinished, test } from 'vitest'

import { clearCode, codeGeneration, type LocalPair } from './index.ts'
import { LIB_COMMIT, linkPage, makeCodeScratch, modeOf, useCodeWorld } from './testing.ts'

const world = useCodeWorld()

const LIB = 'https://github.com/acme/lib/blob/v2.0'
const PARSER = 'acme/lib@v2.0:lib/Parser.php'

/** The pair of src/a.ts at the clone's commit with a file. */
const pairWith = (file: string): LocalPair => ({ key: `acme/shop@${world.commit}:src/a.ts`, file })

/** The report of a page whose one link, to src/a.ts, could not be kept. */
const notSaved = (): string =>
  `explainer: page 1: 1 of 1 code link shows no preview\n  - src/a.ts#L1: could not be saved (${world.short})\n`

// Value: protects=what was read is its owner's alone; fails_when=a folder or a file of the cache can be read by others under
//   the umask most accounts have; no_claim=access control lists
test('explain/code/ is mode 0700 and its files 0600, whatever the umask', async () => {
  // Arrange
  const scratch = makeCodeScratch()
  scratch.onGithub('acme/lib', 'v2.0', world.files)
  const umask = process.umask(0o022)
  onTestFinished(() => void process.umask(umask))
  const text = linkPage(`${world.base}/src/a.ts#L1`, `${LIB}/lib/Parser.php#L1`)
  // Act
  await scratch.code(world.app, text, { origin: 'page-1', locals: [pairWith('/given.ts')] })
  // Assert
  const modes = ['', 'files', 'local', 'index.json', 'clones.tsv', 'worktrees.tsv', 'local.tsv']
    .concat(['local/page-1.tsv', 'files/0001.txt', 'files/0002.txt'])
    .map((name) => modeOf(scratch.at('explain/code', name)))
  expect(modes).toEqual(['700', '700', '700', '600', '600', '600', '600', '600', '600', '600'])
})

// Value: protects=a result that cannot be kept is a line of the report and stops nothing
//   fails_when=a failed save ends the command or is passed over in silence; no_claim=a full disk
test('a result that cannot be kept is reported as unread, could not be saved, and dw explain ends as usual', async () => {
  // Arrange
  const scratch = makeCodeScratch()
  const folder = scratch.at('explain/code')
  mkdirSync(folder)
  chmodSync(folder, 0o500)
  // Act
  const report = await scratch.code(world.app, linkPage(`${world.base}/src/a.ts#L1`))
  chmodSync(folder, 0o700)
  // Assert
  expect(report).toBe(notSaved())
  expect(scratch.dwCall.printed()).toBe('')
  expect(readdirSync(folder)).toEqual([])
})

// Value: protects=dw writes in its own cache alone; fails_when=the index is written where a link points
test('dw does not write through a link where the index goes: the file is unread, could not be saved', async () => {
  // Arrange
  const scratch = makeCodeScratch()
  const outside = path.join(scratch.folder, 'outside.json')
  mkdirSync(scratch.at('explain/code'))
  symlinkSync(outside, scratch.at('explain/code/index.json'))
  // Act
  const report = await scratch.code(world.app, linkPage(`${world.base}/src/a.ts#L1`))
  // Assert
  expect(report).toBe(notSaved())
  expect(existsSync(outside)).toBe(false)
  expect(existsSync(scratch.at('explain/code/files/0001.txt'))).toBe(false)
})

// Value: protects=a damaged index costs one read; fails_when=it stops every later one
test('an index that is no index is replaced by one with the file just read', async () => {
  // Arrange
  const scratch = makeCodeScratch()
  scratch.write('explain/code/index.json', '[1,2]\n')
  // Act
  const report = await scratch.code(world.app, linkPage(`${world.base}/src/a.ts#L1`))
  // Assert
  expect(report).toBe('')
  expect(JSON.parse(scratch.read('explain/code/index.json')!)).toMatchObject({
    v: 1,
    files: { [`acme/shop@${world.commit}:src/a.ts`]: { status: 'ok' } },
  })
})

// Value: protects=the HUD takes names of four digits alone; fails_when=a 10,000th file is written, or the reason does not
//   say the way out
test('a cache whose highest file is 9999.txt is full: the next file is unread, with the way out in its reason', async () => {
  // Arrange
  const scratch = makeCodeScratch()
  scratch.write('explain/code/files/9999.txt', '')
  // Act
  await scratch.code(world.app, linkPage(`${world.base}/src/a.ts#L1`))
  // Assert
  expect(scratch.index()[`acme/shop@${world.commit}:src/a.ts`]).toEqual({
    status: 'unread',
    reason: 'the cache is full: dw explain --clear-code empties it',
  })
  expect(readdirSync(scratch.at('explain/code/files'))).toEqual(['9999.txt'])
})

// Value: protects=the cache removed while a read goes on stops nothing, and what the read keeps after that is whole
//   fails_when=the folder is taken to be there, or an entry names a file that is gone
//   seam=gh removes the folder before it answers, as a clear without dw's lock would
test('explain/code/ removed during a read: dw explain ends as usual and what the read keeps is a whole entry with its file', async () => {
  // Arrange
  const scratch = makeCodeScratch()
  scratch.onGithub('acme/lib', 'v2.0', world.files)
  await scratch.code(world.app, linkPage(`${world.base}/README.md`))
  scratch.gh('rm -rf "$DW_HOME/explain/code"')
  // Act
  const report = await scratch.code(world.app, linkPage(`${LIB}/lib/Parser.php#L1`, `${world.base}/src/b.ts`))
  // Assert
  expect(report).toBe('')
  expect(Object.keys(scratch.index())).toEqual([PARSER, `acme/shop@${world.commit}:src/b.ts`])
  expect(scratch.kept(PARSER)?.toString()).toBe('<?php\nclass Parser {}\n')
  expect(scratch.kept(`acme/shop@${world.commit}:src/b.ts`)?.toString()).toBe('const s = `first\nsecond`;\n')
  expect(readdirSync(scratch.at('explain/code/files'))).toEqual(['0001.txt', '0002.txt'])
})

// Value: protects=the clear takes the code lock, so it never removes the folder under a dw that keeps a file; a read does
//   not wait for ever for a lock that another dw holds; fails_when=the clear goes ahead or hangs, or the read ends dw
//   seam=the test holds the lock file as another dw would, DW_LOCK_WAIT=1; no_claim=two real dw at the same moment
test('the clear waits for the code lock and leaves the folder while another dw holds it; a held lock leaves a read unread, could not be saved', async () => {
  // Arrange
  const scratch = makeCodeScratch()
  scratch.env['DW_LOCK_WAIT'] = '1'
  const folder = scratch.at('explain/code')
  const text = linkPage(`${world.base}/src/a.ts#L1`)
  await scratch.code(world.app, text)
  // Act: the clear while the lock is held, and once it is free
  const release = scratch.hold('explain/.dw-code-lock')
  await clearCode(scratch.dwCall.dw)
  const whileHeld = [existsSync(folder), scratch.dwCall.printed()]
  release()
  await clearCode(scratch.dwCall.dw)
  const onceFree = existsSync(folder)
  // Act: a read while it is held
  scratch.hold('explain/.dw-code-lock')
  const report = await scratch.code(world.app, text)
  // Assert
  expect(whileHeld).toEqual([
    true,
    `dw: note: ${folder} (the code read for the pages' links) could not be removed: remove it by hand\n`,
  ])
  expect(onceFree).toBe(false)
  expect(report).toBe(notSaved())
})

// Value: protects=a clear in another terminal wins over a read under way, and a read that fails for a moment never takes a
//   file away that another command kept; fails_when=the read brings its entry back into the cleared cache, or an ok entry
//   becomes unread; seam=gh clears the cache and moves its generation before it answers
test('a clear during an in-flight read is never undone, and a failed read never replaces an ok entry', async () => {
  // Arrange
  const scratch = makeCodeScratch()
  scratch.onGithub('acme/lib', 'v2.0', world.files)
  const text = linkPage(`${LIB}/lib/Parser.php#L1`)
  // Act
  scratch.gh('rm -rf "$DW_HOME/explain/code"; echo cleared > "$DW_HOME/explain/.dw-code-gen"')
  const clearedMeanwhile = await scratch.code(world.empty, text)
  const undone = existsSync(scratch.at('explain/code'))
  scratch.gh()
  await scratch.code(world.empty, text)
  const kept = scratch.index()[PARSER]
  scratch.gh('exit 1')
  const report = await scratch.code(world.empty, text)
  // Assert
  expect([clearedMeanwhile, undone]).toEqual(['', false])
  expect(kept?.status).toBe('ok')
  expect(scratch.index()[PARSER]).toEqual(kept)
  expect(report).toBe('')
})

// Value: protects=a Note takes the generation of the cache as its command begins: a clear before its read wins
//   fails_when=the read takes the generation when it starts, so a cleared Note's code and --local path enter the emptied
//   cache; why_new=the clears above come during a read; seam=clearCode between the two; no_claim=when dw note takes it
test("a Note's code read keeps nothing when the cache was cleared before the read began", async () => {
  // Arrange
  const scratch = makeCodeScratch()
  const { dw } = scratch.dwCall
  const generation = codeGeneration(dw)
  await clearCode(dw)
  const note = { text: 'note', origin: 'note-1-2-3', generation, locals: [pairWith('/given.ts')] } as const
  // Act
  const reports = [
    await scratch.code(world.app, linkPage(`${world.base}/src/a.ts#L1`), { ...note, mode: 'pairs' }),
    await scratch.code(world.app, linkPage(`${world.base}/src/a.ts#L1`), { ...note, mode: 'names' }),
  ]
  // Assert
  expect(codeGeneration(dw)).not.toBe(generation)
  expect(reports).toEqual(['', ''])
  expect(existsSync(scratch.at('explain/code'))).toBe(false)
})

// Value: protects=issue 176: dw writes and removes its --local tables in its own cache alone; fails_when=a page that gave no
//   pair removes the file of its table's name where a link points, or a pair is written there
//   no_claim=a link made while dw writes
test('dw removes and writes no --local table through a link in the place of explain/code/local', async () => {
  // Arrange
  const scratch = makeCodeScratch()
  const outside = path.join(scratch.folder, 'outside')
  scratch.writeAt(path.join(outside, 'page-1.tsv'), 'kept\n')
  mkdirSync(scratch.at('explain/code'))
  symlinkSync(outside, scratch.at('explain/code/local'))
  const text = linkPage(`${world.base}/src/a.ts#L1`)
  // Act
  await scratch.code(world.app, text, { origin: 'page-1', mode: 'pairs' })
  await scratch.code(world.app, text, { origin: 'page-2', mode: 'pairs', locals: [pairWith('/given.ts')] })
  // Assert
  expect(readdirSync(outside)).toEqual(['page-1.tsv'])
  expect(readFileSync(path.join(outside, 'page-1.tsv'), 'utf8')).toBe('kept\n')
})

// Value: protects=issue 176 where the reading decides it: the last pair of a file counts, whatever lines its links name; a
//   text's own table takes the place of the one before, stays when no origin is given (a rebuild), and goes with a text that
//   gives none, or while Code previews are off
//   fails_when=a page opens the file that an earlier page of its number gave; why_new=the tests through dw explain and dw
//   note run dw as it is called today, this one the reading itself
test('the --local pairs of a page stand in its own table until it is written again without them', async () => {
  // Arrange
  const scratch = makeCodeScratch()
  const key = `acme/shop@${world.commit}:src/a.ts`
  const text = linkPage(`${world.base}/src/a.ts#L1`, `${world.base}/src/a.ts#L2`)
  const own = (): string | undefined => scratch.read('explain/code/local/page-1.tsv')
  const pairs = {
    origin: 'page-1',
    mode: 'pairs',
    locals: [pairWith('/one.ts'), pairWith('/two.ts')],
  } as const
  // Act
  await scratch.code(world.app, text, pairs)
  const given = [own(), scratch.read('explain/code/local.tsv'), scratch.calls('git')]
  await scratch.code(world.app, text)
  const rebuilt = own()
  await scratch.code(world.app, text, { origin: 'page-1', mode: 'pairs' })
  const writtenAgain = [own(), scratch.read('explain/code/local.tsv')]
  await scratch.code(world.app, text, pairs)
  scratch.write('settings.json', '{"explain.codePreview": 0}\n')
  await scratch.code(world.app, text, { origin: 'page-1', mode: 'pairs' })
  const withPreviewsOff = own()
  // Assert
  expect(given).toEqual([`${key}\t/two.ts\n`, `${key}\t/two.ts\n`, []])
  expect(rebuilt).toBe(`${key}\t/two.ts\n`)
  expect(writtenAgain).toEqual([undefined, `${key}\t/two.ts\n`])
  expect(withPreviewsOff).toBeUndefined()
})

// Value: protects=issue 215 where the reading decides it: a Note's pair goes into its own table alone before the Note is on
//   the screen (`pairs`), into local.tsv once it is (`shown`), and never there again in the read after that
//   fails_when=a Note that never shows changes the file of other links, or the read takes back what a later Note gave
test('a Note gives local.tsv its --local pair when it is shown, and at no other time', async () => {
  // Arrange
  const scratch = makeCodeScratch()
  const key = `acme/shop@${world.commit}:src/a.ts`
  const text = linkPage(`${world.base}/src/a.ts#L1`)
  const note = { text: 'note', origin: 'note-1-2-3', locals: [pairWith('/of-the-note.ts')] } as const
  const last = (): string | undefined => scratch.read('explain/code/local.tsv')
  // Act
  await scratch.code(world.app, text, { ...note, mode: 'pairs' })
  const before = [scratch.read('explain/code/local/note-1-2-3.tsv'), last()]
  await scratch.code(world.app, text, { ...note, mode: 'shown' })
  const shown = last()
  scratch.write('explain/code/local.tsv', `${key}\t/of-a-later-note.ts\n`)
  await scratch.code(world.app, text, { ...note, mode: 'names' })
  // Assert
  expect(before).toEqual([`${key}\t/of-the-note.ts\n`, undefined])
  expect(shown).toBe(`${key}\t/of-the-note.ts\n`)
  expect(last()).toBe(`${key}\t/of-a-later-note.ts\n`)
})

// Value: protects=a pair that no link uses is said once, and is kept nowhere; fails_when=it is lost in silence, a Note says
//   it at each of its three calls, or code is read for it
test('a --local pair without a link in the text is said once and kept nowhere', async () => {
  // Arrange
  const page = makeCodeScratch()
  const note = makeCodeScratch()
  const locals = [pairWith('/given.ts')]
  const text = 'See [the tree](https://github.com/acme/shop/tree/main).\n'
  // Act
  await page.code(world.app, text, { origin: 'page-1', mode: 'pairs', locals })
  for (const mode of ['pairs', 'shown', 'names'] as const) {
    await note.code(world.app, text, { text: 'note', origin: 'note-1-2-3', mode, locals })
  }
  // Assert
  const line = `dw: --local ignored: no matching link for acme/shop@${world.commit}:src/a.ts\n`
  expect([page.dwCall.printed(), note.dwCall.printed()]).toEqual([line, line])
  expect([page, note].map((one) => existsSync(one.at('explain/code')))).toEqual([false, false])
  expect([...page.calls('git'), ...note.calls('git'), ...note.calls('gh')]).toEqual([])
})

// Value: protects=with Code previews off nothing is read, kept or searched; fails_when=the setting is looked at only by the
//   HUD, or a settings.json that cannot be read turns them off
test.each([
  ['0 reads nothing', '{"explain.codePreview": 0}', false],
  ['false reads nothing', '{"explain.codePreview": false}', false],
  ['1 reads the code', '{"explain.codePreview": 1}', true],
  ['nothing in a broken settings.json reads the code', '{', true],
])('explain.codePreview: %s', async (_what, settings, reads) => {
  // Arrange
  const scratch = makeCodeScratch()
  scratch.write('settings.json', settings)
  // Act
  const text = `${linkPage(`${world.base}/src/a.ts#L1`)}\`inner.ts\`\n`
  const report = await scratch.code(world.app, text, {
    mode: 'names',
    origin: 'page-1',
    locals: [pairWith('/given.ts')],
  })
  // Assert
  expect(report === '').toBe(!reads)
  expect(existsSync(scratch.at('explain/code'))).toBe(reads)
  expect(scratch.calls('git').length > 0).toBe(reads)
})

// Value: protects=the time for code reads, shared by the pages of a rebuild: past it nothing is read and the report says how
//   many; fails_when=the budget is looked at once at the start, or a link it skipped counts as one without a preview
test('when the per-run code budget is reached, explain_code stops reading and prints how many links were skipped', async () => {
  // Arrange
  const scratch = makeCodeScratch()
  const text = linkPage(`${world.base}/src/a.ts#L1`, `${world.base}/src/b.ts#L1`)
  // Act
  const report = await scratch.code(world.app, text, { deadline: 0 })
  // Assert
  expect(report).toBe('explainer: page 1: 2 code links not read (time budget reached)\n')
  expect([scratch.gitCalls(), scratch.endpoints()]).toEqual([[], []])
})

// Value: protects=the budget is looked at before each file; fails_when=one slow file holds all the others
test('a slow file spends the budget of the links after it', async () => {
  // Arrange
  const scratch = makeCodeScratch()
  let now = 1_000_000
  scratch.onGithub('acme/lib', 'v2.0', world.files)
  scratch.dwCall.dw.now = () => now
  const { run } = scratch.dwCall.dw
  scratch.dwCall.dw.run = async (program, ...rest) => {
    if (program.endsWith('/gh')) now += 60_000
    return run(program, ...rest)
  }
  // Act
  const report = await scratch.code(world.app, linkPage(`${LIB}/lib/Parser.php`, `${world.base}/src/b.ts#L1`))
  // Assert
  expect(report).toBe('explainer: page 1: 1 code link not read (time budget reached)\n')
  expect(Object.keys(scratch.index())).toEqual([PARSER])
})

// Value: protects=readCode never ends the command it runs for; fails_when=an error of its own reaches dw explain once the
//   page is on the screen; seam=a run that fails as no program does
test('an error of the reading itself is said on standard error and ends nothing', async () => {
  // Arrange
  const scratch = makeCodeScratch()
  scratch.dwCall.dw.run = () => Promise.reject(new Error('boom'))
  // Act
  const report = await scratch.code(world.app, linkPage(`${world.base}/src/a.ts#L1`))
  // Assert
  expect(report).toBe('')
  expect(scratch.dwCall.printed()).toBe("dw: note: the code of page 1's links was not read (boom)\n")
})

// Value: protects=a tag's file that was read again takes a new name, so no reader sees half of it, and the old one goes; the
//   clear keeps the pages, and the end of a walkthrough empties the cache
//   fails_when=the files of a tag pile up, the clear takes a page, or dw end leaves the code of the pages it removed
//   seam=readCode fills the cache; dw explain, --clear-code and dw end are the commands
test('re-reading a tag drops its superseded file, --clear-code clears cache without removing pages, and dw end removes explain/code/', async () => {
  // Arrange
  const scratch = makeCodeScratch()
  const text = linkPage('https://github.com/acme/shop/blob/v1.0/src/b.ts')
  const files = (): string[] => readdirSync(scratch.at('explain/code/files'))
  // Act
  await scratch.code(world.app, text)
  const first = files()
  await scratch.code(world.app, text)
  const second = files()
  scratch.write('explain/pages/001.html', 'a page')
  await scratch.dw('explain', '--clear-code')
  const cleared = [existsSync(scratch.at('explain/code')), scratch.read('explain/pages/001.html')]
  await scratch.code(world.app, text)
  const readAgain = files()
  const ended = await scratch.dw('end')
  // Assert
  expect([first, second]).toEqual([['0001.txt'], ['0002.txt']])
  expect(cleared).toEqual([false, 'a page'])
  expect(readAgain).toEqual(['0001.txt'])
  expect([ended.status, existsSync(scratch.at('explain/code'))]).toEqual([0, false])
})

// Value: protects=an ok entry counts as long as its file is there; fails_when=the report says nothing and the preview is
//   empty for the rest of the walkthrough
test('a kept file that is gone is read again', async () => {
  // Arrange
  const scratch = makeCodeScratch()
  scratch.onGithub('acme/lib', LIB_COMMIT, world.files)
  const text = linkPage(`https://github.com/acme/lib/blob/${LIB_COMMIT}/README.md`)
  await scratch.code(world.empty, text)
  rmSync(scratch.at('explain/code/files/0001.txt'))
  // Act
  await scratch.code(world.empty, text)
  // Assert
  expect(scratch.kept(`acme/lib@${LIB_COMMIT}:README.md`)?.toString()).toBe('# shop\n')
})
