import { execFileSync } from 'node:child_process'
import {
  chmodSync,
  existsSync,
  lstatSync,
  mkdirSync,
  readFileSync,
  renameSync,
  rmSync,
  symlinkSync,
} from 'node:fs'
import path from 'node:path'

import { expect, test } from 'vitest'

import { twoPageRecord } from '../testing/panel.ts'
import { makeHandoutScratch, placeRenderer, PUBLISHED, seenInput } from './testing.ts'

/*
 * What a Record can hold that dw never wrote, and what an export makes of it. All of them come before the renderer, or after
 * it has published: src/handout/webkit/ has the cases that need WebKit.
 */

// Value: protects=nobody opens a Handout without a page
//   fails_when=the export goes on, or writes a file
test('a Record without pages stops with HANDOUT_EMPTY and writes nothing', async () => {
  // Arrange
  const scratch = makeHandoutScratch()
  const record = path.join(scratch.records, 'empty')
  scratch.writeAt(path.join(record, 'journal.md'), '# 記録：empty\n')
  mkdirSync(path.join(record, 'pages'))
  // Act
  const { status, stdout } = await scratch.dw('handout', 'empty')
  // Assert
  expect(status).toBe(1)
  expect(stdout).toContain(
    'handout: HANDOUT_EMPTY empty has no pages: pages shown with dw explain while it records end up here\n',
  )
  expect(seenInput(scratch)).toBeUndefined()
  expect(existsSync(path.join(record, 'handout.html'))).toBe(false)
})

// Value: protects=the agent finds the marker without its partner: every error is said with its place
//   fails_when=the page is exported to a colleague with the block for the user at the HUD, or the line is another one
test('an unmatched marker stops with HANDOUT_MARKER, its page number and source line', async () => {
  // Arrange
  const scratch = makeHandoutScratch()
  const record = twoPageRecord(scratch, 'marker-error')
  scratch.writeAt(
    path.join(record, 'pages/02-二枚目.md'),
    '# 二枚目\n\n本文 2\n\n<!-- hud-only -->\n閉じ忘れ\n',
  )
  // Act
  const { status, stdout } = await scratch.dw('handout', 'marker-error')
  // Assert
  expect(status).toBe(1)
  expect(stdout).toContain('handout: HANDOUT_MARKER page 2:5: <!-- hud-only --> is never closed\n')
  expect(seenInput(scratch)).toBeUndefined()
})

// Value: protects=the agent hears of words that mean nothing to a colleague, and the export goes on
//   fails_when=they stop the export, or their place is not said
test('HUD wording a Handout shows gives a warning with its page and line, and the export goes on', async () => {
  // Arrange
  const scratch = makeHandoutScratch()
  const record = twoPageRecord(scratch, 'worded')
  const page = '# 二枚目\n\n本文 2\n\nHUD の読んだ ▼ を押してください\n'
  scratch.writeAt(path.join(record, 'pages/02-二枚目.md'), page)
  placeRenderer(scratch, PUBLISHED)
  // Act
  const { status, stdout } = await scratch.dw('handout', 'worded')
  // Assert
  expect(status).toBe(0)
  expect(stdout).toContain(
    `handout: written ${record}/handout.html (2 pages, 0 diagrams, 2 warnings)
  warning: page 2:5: HUD wording in text a Handout shows: 「HUD」
  warning: page 2:5: HUD wording in text a Handout shows: 「読んだ ▼」
`,
  )
})

// Value: protects=a page whose hud-only block is never closed is not exported: here a code block left open inside it takes the
//   closing marker for code. The value in it has no shape that a scan knows (a session's name): only the markers keep it out
//   fails_when=dw reads a block that is never closed as closed, or exports the page with the block's text in it
//   seam=a page written by hand in the shape of a Pause's; no_claim=that dw debug show never writes one: it checks each page
//   with its filter first
test('a page whose HUD form leaves a code fence open stops the export (HANDOUT_MARKER) and no Handout is written', async () => {
  // Arrange
  const scratch = makeHandoutScratch()
  const record = twoPageRecord(scratch, 'open-fence')
  scratch.writeAt(
    path.join(record, 'pages/01-一枚目.md'),
    `# 一枚目

<!-- hud-only -->

- 途中で止めたときの値です。

  ~~~text
  閉じていないフェンス

\`\`\`values
source: run
1: session = "alice-42"
\`\`\`

<!-- /hud-only -->

<!-- handout-only -->

\`\`\`values
source: run
1: session = •••
\`\`\`

<!-- /handout-only -->
`,
  )
  // Act
  const { status, stdout, output } = await scratch.dw('handout', 'open-fence')
  // Assert
  expect(status).toBe(1)
  expect(stdout).toContain('HANDOUT_MARKER page 1')
  expect(output).not.toContain('alice-42')
  expect(seenInput(scratch)).toBeUndefined()
  expect(existsSync(path.join(record, 'handout.html'))).toBe(false)
})

// Value: protects=the pages of another folder never go out under this Record's name
//   fails_when=the link is followed
test('a pages/ folder that is a symbolic link stops the export with HANDOUT_RECORD', async () => {
  // Arrange
  const scratch = makeHandoutScratch()
  const record = twoPageRecord(scratch, 'linked-pages')
  const other = path.join(scratch.folder, 'other-pages')
  renameSync(path.join(record, 'pages'), other)
  symlinkSync(other, path.join(record, 'pages'))
  // Act
  const { status, stdout } = await scratch.dw('handout', 'linked-pages')
  // Assert
  expect(status).toBe(1)
  expect(stdout).toBe(
    "handout: HANDOUT_RECORD linked-pages's pages/ is a symbolic link: put the Record's own pages folder in its place, then export again\n",
  )
})

// Value: protects=a file from outside the Record is never published
//   fails_when=the link is followed
test('a page that is a symbolic link stops the export with HANDOUT_RECORD', async () => {
  // Arrange
  const scratch = makeHandoutScratch()
  const record = twoPageRecord(scratch, 'linked-page')
  const outside = scratch.writeAt(path.join(scratch.folder, 'outside.md'), '# 外の文書\n')
  rmSync(path.join(record, 'pages/02-二枚目.md'))
  symlinkSync(outside, path.join(record, 'pages/02-外.md'))
  // Act
  const { status, stdout } = await scratch.dw('handout', 'linked-page')
  // Assert
  expect(status).toBe(1)
  expect(stdout).toContain('HANDOUT_RECORD page 2 of linked-page is a symbolic link')
  expect(seenInput(scratch)).toBeUndefined()
})

// Value: protects=the Record is not published a page short: such an entry is in no list. Its name is made from the title of a
//   page, which nobody has looked at for secrets
//   fails_when=the export goes on without it, or says its name
test('a page that is a link whose file is gone stops the export with HANDOUT_RECORD by its number, nothing published', async () => {
  // Arrange
  const scratch = makeHandoutScratch()
  const record = twoPageRecord(scratch, 'dangling-page')
  symlinkSync(path.join(scratch.folder, 'no-such-page.md'), path.join(record, 'pages/09-消えた.md'))
  // Act
  const { status, stdout, output } = await scratch.dw('handout', 'dangling-page')
  // Assert
  expect(status).toBe(1)
  expect(stdout).toContain('HANDOUT_RECORD page 9 of dangling-page is a link whose file is gone')
  expect(output).not.toContain('消えた')
  expect(seenInput(scratch)).toBeUndefined()
})

// Value: protects=the agent looks for the page, not for a walkthrough that showed none
//   fails_when=the Record counts as empty
test('a Record whose only page entry is a link whose file is gone stops with HANDOUT_RECORD, not HANDOUT_EMPTY', async () => {
  // Arrange
  const scratch = makeHandoutScratch()
  const record = path.join(scratch.records, 'only-dangling')
  scratch.writeAt(path.join(record, 'journal.md'), '# 記録：only-dangling\n')
  mkdirSync(path.join(record, 'pages'))
  symlinkSync(path.join(scratch.folder, 'no-such-page.md'), path.join(record, 'pages/01-消えた.md'))
  // Act
  const { status, stdout } = await scratch.dw('handout', 'only-dangling')
  // Assert
  expect(status).toBe(1)
  expect(stdout).toContain('HANDOUT_RECORD page 1 of only-dangling is a link whose file is gone')
  expect(stdout).not.toContain('HANDOUT_EMPTY')
})

// Value: protects=a pipe holds whoever reads it, and with the export the Record's lock
//   fails_when=dw waits for a writer
test('a sections.tsv that is a pipe stops the export at once with HANDOUT_RECORD', async () => {
  // Arrange
  const scratch = makeHandoutScratch()
  const record = twoPageRecord(scratch, 'piped-sections')
  rmSync(path.join(record, 'pages/sections.tsv'))
  execFileSync('/usr/bin/mkfifo', [path.join(record, 'pages/sections.tsv')])
  // Act
  const { status, stdout } = await scratch.dw('handout', 'piped-sections')
  // Assert
  expect(status).toBe(1)
  expect(stdout).toContain("HANDOUT_RECORD piped-sections's pages/sections.tsv is not a plain file")
  expect(seenInput(scratch)).toBeUndefined()
})

// Value: protects=the Record is not published a page short: a save moves a page aside under a hidden name that no list reads
//   fails_when=the export goes on without that page
test('a page left moved aside by a stopped dw stops the export instead of publishing the Record a page short', async () => {
  // Arrange
  const scratch = makeHandoutScratch()
  const pages = path.join(twoPageRecord(scratch, 'aside-left'), 'pages')
  renameSync(path.join(pages, '02-二枚目.md'), path.join(pages, '.02.aside.99999.0'))
  // Act
  const { status, stdout } = await scratch.dw('handout', 'aside-left')
  // Assert
  expect(status).toBe(1)
  expect(stdout).toContain(
    'HANDOUT_RECORD a page of aside-left was being replaced or cleared when a dw stopped (pages/.02.aside.99999.0): rename it back to pages/NN-title.md or delete it',
  )
  expect(seenInput(scratch)).toBeUndefined()
})

// Value: protects=a save that a stopped clear left under its hidden name is not lost without a word
//   fails_when=the export goes on without it
test("a page left under a clear's hidden name stops the export instead of dropping that save", async () => {
  // Arrange
  const scratch = makeHandoutScratch()
  const pages = path.join(twoPageRecord(scratch, 'clearing-left'), 'pages')
  renameSync(path.join(pages, '02-二枚目.md'), path.join(pages, '.2.clearing.99999'))
  // Act
  const { status, stdout } = await scratch.dw('handout', 'clearing-left')
  // Assert
  expect(status).toBe(1)
  expect(stdout).toContain(
    'HANDOUT_RECORD a page of clearing-left was being replaced or cleared when a dw stopped (pages/.2.clearing.99999)',
  )
  expect(seenInput(scratch)).toBeUndefined()
})

// Value: protects=the Handout is there by then: its journal's line is no reason to call the export failed
//   fails_when=the export ends with a failure, or nobody hears that the line is missing
test('a journal that cannot be written is a warning: the Handout is still published', async () => {
  // Arrange
  const scratch = makeHandoutScratch()
  const record = twoPageRecord(scratch, 'readonly-journal')
  chmodSync(path.join(record, 'journal.md'), 0o444)
  placeRenderer(scratch, PUBLISHED)
  // Act
  const { status, stdout } = await scratch.dw('handout', 'readonly-journal')
  // Assert
  expect(status).toBe(0)
  expect(stdout).toContain(
    `(2 pages, 0 diagrams, 1 warnings)\n  warning: ${record}/journal.md could not be written: the export is not in the journal\n`,
  )
})

// Value: protects=the line never lands in another file
//   fails_when=the link is written through
test('a journal that is a symbolic link is not written through: a warning, and its target unchanged', async () => {
  // Arrange
  const scratch = makeHandoutScratch()
  const record = twoPageRecord(scratch, 'linked-journal')
  const target = scratch.writeAt(path.join(scratch.folder, 'linked-journal.json'), '{"kept": true}\n')
  rmSync(path.join(record, 'journal.md'))
  symlinkSync(target, path.join(record, 'journal.md'))
  placeRenderer(scratch, PUBLISHED)
  // Act
  const { status, stdout } = await scratch.dw('handout', 'linked-journal')
  // Assert
  expect(status).toBe(0)
  expect(stdout).toContain('journal.md could not be written: the export is not in the journal')
  expect(readFileSync(target, 'utf8')).toBe('{"kept": true}\n')
})

// Value: protects=dw never empties a file that a link under one of its names leads to
//   fails_when=the log is copied through the link
test('a handout.log that is a link is replaced by a fresh log, its target unchanged', async () => {
  // Arrange
  const scratch = makeHandoutScratch()
  twoPageRecord(scratch, 'linked-log')
  const target = scratch.writeAt(path.join(scratch.folder, 'log-target.txt'), 'keep me\n')
  symlinkSync(target, scratch.at('handout.log'))
  placeRenderer(scratch, `echo "the log of this export" >&2\n${PUBLISHED}`)
  // Act
  const { status } = await scratch.dw('handout', 'linked-log')
  // Assert
  expect(status).toBe(0)
  expect(readFileSync(target, 'utf8')).toBe('keep me\n')
  expect(lstatSync(scratch.at('handout.log')).isFile()).toBe(true)
  expect(scratch.read('handout.log')).toBe('the log of this export\n')
})
