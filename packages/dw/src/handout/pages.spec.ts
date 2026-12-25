import {
  chmodSync,
  copyFileSync,
  readdirSync,
  renameSync,
  rmSync,
  symlinkSync,
  utimesSync,
  writeFileSync,
} from 'node:fs'
import path from 'node:path'

import { expect, test } from 'vitest'

import { twoPageRecord } from '../testing/panel.ts'
import type { Scratch } from '../testing/scratch.ts'
import { handout } from './command.ts'
import {
  dwAfter,
  makeHandoutScratch,
  placeRenderer,
  PUBLISHED,
  seenInput,
  STAND_IN_LIBRARIES,
  whileBuilding,
} from './testing.ts'

/** A whole second: a test gives a file this time back exactly. */
const A_SECOND = 1_800_000_000

/** A Record with one page, dated `A_SECOND`. Gives the path of that page. */
function onePageRecord(scratch: Scratch, name: string, title: string, text: string): string {
  const folder = path.join(scratch.records, name)
  scratch.writeAt(path.join(folder, 'journal.md'), `# 記録：${name}\n`)
  scratch.writeAt(path.join(folder, 'pages/sections.tsv'), '1\t\n')
  const page = scratch.writeAt(path.join(folder, `pages/01-${title}.md`), text)
  utimesSync(page, A_SECOND, A_SECOND)
  return page
}

// Value: protects=a Handout never leaves out a page that is there
//   fails_when=an unreadable page is skipped, or the renderer starts without it
test('a page that cannot be read stops the export (HANDOUT_RECORD) before the renderer starts', async () => {
  // Arrange
  const scratch = makeHandoutScratch()
  const record = twoPageRecord(scratch, 'unreadable')
  chmodSync(path.join(record, 'pages/02-二枚目.md'), 0o000)
  // Act
  const { status, stdout } = await scratch.dw('handout', 'unreadable')
  // Assert
  expect(status).toBe(1)
  expect(stdout).toContain(
    'handout: HANDOUT_RECORD page 2 of unreadable could not be read: check its permissions, then export again\n',
  )
  expect(seenInput(scratch)).toBeUndefined()
})

// Value: protects=the sections and the titles of a Handout
//   fails_when=an index that is there and cannot be read counts as a Record without sections
test('a sections.tsv that cannot be read stops the export (HANDOUT_RECORD) rather than losing every section', async () => {
  // Arrange
  const scratch = makeHandoutScratch()
  const record = twoPageRecord(scratch, 'unreadable-sections')
  chmodSync(path.join(record, 'pages/sections.tsv'), 0o000)
  // Act
  const { status, stdout } = await scratch.dw('handout', 'unreadable-sections')
  // Assert
  expect(status).toBe(1)
  expect(stdout).toContain(
    "HANDOUT_RECORD unreadable-sections's pages/sections.tsv could not be read (check its permissions)",
  )
  expect(seenInput(scratch)).toBeUndefined()
})

// Value: protects=which of two files becomes page 2 is not guessed
//   fails_when=one of the two is exported, or the reader gets page 2 twice
test('two files for one page number stop the export (HANDOUT_RECORD)', async () => {
  // Arrange
  const scratch = makeHandoutScratch()
  const record = twoPageRecord(scratch, 'duplicate')
  scratch.writeAt(path.join(record, 'pages/02-別の二枚目.md'), '# 別の二枚目\n')
  // Act
  const { status, stdout, stderr } = await scratch.dw('handout', 'duplicate')
  // Assert
  expect(status).toBe(1)
  expect(stderr).toContain(
    'handout: two files for page 2 (a page being rewritten?): reading the pages again\n',
  )
  expect(stdout).toContain('HANDOUT_RECORD duplicate has two files for page 2 in pages/: keep one')
  expect(seenInput(scratch)).toBeUndefined()
})

// Value: protects=nothing of a page is printed before the builder has looked for secrets
//   fails_when=the line of a marker error holds the page's file name, which is made from its title
test('a marker error names the page by its number, never by its file name (made from its title)', async () => {
  // Arrange
  const scratch = makeHandoutScratch()
  const record = twoPageRecord(scratch, 'labelled')
  rmSync(path.join(record, 'pages/02-二枚目.md'))
  scratch.writeAt(
    path.join(record, 'pages/02-題に書いた値.md'),
    '# 二枚目\n\n本文 2\n\n<!-- hud-only -->\n閉じ忘れ\n',
  )
  // Act
  const { status, stdout, output } = await scratch.dw('handout', 'labelled')
  // Assert
  expect(status).toBe(1)
  expect(stdout).toContain('handout: HANDOUT_MARKER page 2:5: <!-- hud-only --> is never closed\n')
  expect(output).not.toContain('題に書いた値')
})

// Value: protects=the scratch folder holds copies of the pages
//   fails_when=an export that the renderer stopped, or that stops before it, leaves the folder
test('a stopped export leaves no scratch folder (with copies of the pages) behind', async () => {
  // Arrange
  const scratch = makeHandoutScratch()
  const record = twoPageRecord(scratch, 'leftovers')
  const left = (): string[] => readdirSync(path.join(scratch.folder, 'tmp'))
  // Act
  const byRenderer = await scratch.dw('handout', 'leftovers')
  const afterRenderer = left()
  scratch.writeAt(path.join(record, 'pages/01-一枚目.md'), '# 一枚目\n\n<!-- hud-only -->\n')
  const byMarker = await scratch.dw('handout', 'leftovers')
  // Assert
  expect([byRenderer.status, byMarker.status]).toEqual([1, 1])
  expect(byRenderer.stdout).toContain('HANDOUT_RENDERER stand-in renderer')
  expect(byMarker.stdout).toContain('HANDOUT_MARKER page 1:3')
  expect([afterRenderer, left()]).toEqual([[], []])
})

// Value: protects=what is checked for secrets is what is shown
//   fails_when=the scan reads the page a second time, and a save in between is checked instead of what was built
test('the secret scan reads the very copy of a page that was built, however the page changes meanwhile', async () => {
  // Arrange: another version of the page, of the same size and time, which the export does not notice
  const scratch = makeHandoutScratch()
  const page = onePageRecord(scratch, 'race', '競合', '# 競合\n\nAAAA\n')
  whileBuilding(scratch, () => {
    writeFileSync(page, '# 競合\n\nBBBB\n')
    utimesSync(page, A_SECOND, A_SECOND)
  })
  // Act
  await scratch.dw('handout', 'race')
  // Assert
  expect(seenInput(scratch)?.pages.map(({ markdown }) => markdown)).toEqual(['# 競合\n\nAAAA\n'])
})

// Value: protects=which of two files becomes page 2 is not guessed, also when the second one comes during the reading
//   fails_when=the list that is taken after the reading is not compared, or its second reading takes one of the two
test('a second file for a page number that appears while the pages are read stops the export on that reading', async () => {
  // Arrange
  const scratch = makeHandoutScratch()
  const record = twoPageRecord(scratch, 'doubled')
  whileBuilding(scratch, () => {
    writeFileSync(path.join(record, 'pages/02-別の二枚目.md'), '# 別の二枚目\n')
  })
  // Act
  const { status, stdout } = await scratch.dw('handout', 'doubled')
  // Assert
  expect(status).toBe(1)
  expect(stdout).toContain('HANDOUT_RECORD doubled has two files for page 2 in pages/')
  expect(seenInput(scratch)).toBeUndefined()
})

// Value: protects=the Handout holds a page as it was saved last
//   fails_when=the listing knows a page by its size and its second alone
test('a page replaced by a same-size save within the same second is read again (the listing knows each file)', async () => {
  // Arrange: dw saves a page so, as a new file under its name
  const scratch = makeHandoutScratch()
  const page = onePageRecord(scratch, 'renamed', '置換', '# 置換\n\nAAAA\n')
  whileBuilding(scratch, (built) => {
    if (built > 0) return
    const saved = path.join(scratch.folder, 'saved.md')
    writeFileSync(saved, '# 置換\n\nBBBB\n')
    utimesSync(saved, A_SECOND, A_SECOND)
    renameSync(saved, page)
  })
  // Act
  const { stderr } = await scratch.dw('handout', 'renamed')
  // Assert
  expect(stderr).toContain('handout: the pages changed while they were read: reading them again\n')
  expect(seenInput(scratch)?.pages.map(({ markdown }) => markdown)).toEqual(['# 置換\n\nBBBB\n'])
})

// Value: protects=an export goes on when a page has two files for a moment only: a dw from before the Record's lock writes so
//   fails_when=the first look at two files ends the export; seam=what dw says before it reads again is the moment
test('two files for a page number seen once (a page being rewritten) are read again, not refused', async () => {
  // Arrange
  const scratch = makeHandoutScratch()
  const record = twoPageRecord(scratch, 'retried')
  const rewritten = scratch.writeAt(path.join(record, 'pages/02-書き換え中.md'), '# 書き換え中\n')
  let said = ''
  const { dw } = scratch.call({
    err: (text) => {
      said += text
      if (text.includes('reading the pages again')) rmSync(rewritten)
    },
  })
  // Act
  await handout(dw, ['retried'], STAND_IN_LIBRARIES).catch(() => {})
  // Assert
  expect(said).toContain('reading the pages again')
  expect(seenInput(scratch)?.pages.map(({ n }) => n)).toEqual([1, 2])
})

// Value: protects=a Handout is of one moment of its Record
//   fails_when=pages that never hold still are exported as the last reading found them
test('pages that change during both readings stop the export (HANDOUT_RECORD) before the renderer starts', async () => {
  // Arrange
  const scratch = makeHandoutScratch()
  const page = onePageRecord(scratch, 'restless', '揺れる', '# 揺れる\n\n本文\n')
  whileBuilding(scratch, (built) => writeFileSync(page, `# 揺れる\n\n本文 ${built}\n`))
  // Act
  const { status, stdout } = await scratch.dw('handout', 'restless')
  // Assert
  expect(status).toBe(1)
  expect(stdout).toContain(
    'HANDOUT_RECORD the pages of restless changed while they were read, twice: export again once no page is being written\n',
  )
  expect(seenInput(scratch)).toBeUndefined()
})

// Value: protects=no page is missing without a word
//   fails_when=the list drops such a file and the export goes on
test('a page file with a line break in its name stops the export (HANDOUT_RECORD): it would split every list', async () => {
  // Arrange
  const scratch = makeHandoutScratch()
  const record = twoPageRecord(scratch, 'broken-name')
  writeFileSync(path.join(record, 'pages/03-改\n行.md'), '# 改行\n')
  // Act
  const { status, stdout } = await scratch.dw('handout', 'broken-name')
  // Assert
  expect(status).toBe(1)
  expect(stdout).toContain('HANDOUT_RECORD a page file of broken-name has a line break in its name')
  expect(seenInput(scratch)).toBeUndefined()
})

// Value: protects=no page is missing without a word: an entry that no list holds is looked for with every list
//   fails_when=dw looks for one at the start of the export alone; seam=curl, which dw runs after that first look
test("an entry that is no page file, put there after the export's first look, stops it when the pages are listed", async () => {
  // Arrange
  const scratch = makeHandoutScratch()
  const record = twoPageRecord(scratch, 'odd-snapshot')
  const fetched = path.join(scratch.folder, 'marked.js')
  copyFileSync(scratch.at('explain/vendor/marked.js'), fetched)
  rmSync(scratch.at('explain/vendor/marked.js'))
  scratch.program(
    'curl',
    `ln -s '${scratch.folder}/no-such-page.md' '${record}/pages/03-後から.md'
while [ "$1" != -o ]; do shift; done
cp '${fetched}' "$2"`,
  )
  let built = 0
  whileBuilding(scratch, () => void built++)
  // Act
  const { status, stdout } = await scratch.dw('handout', 'odd-snapshot')
  // Assert
  expect(built).toBe(0)
  expect(status).toBe(1)
  expect(stdout).toContain('HANDOUT_RECORD page 3 of odd-snapshot is a link whose file is gone')
  expect(seenInput(scratch)).toBeUndefined()
})

// Value: protects=no page is missing without a word, also for an entry that comes while the pages are read
//   fails_when=the list that is taken after the reading leaves it out like the one before
test('an entry that is no page file, put there while the export reads the pages, stops it before the renderer starts', async () => {
  // Arrange
  const scratch = makeHandoutScratch()
  const record = twoPageRecord(scratch, 'odd-reading')
  whileBuilding(scratch, (built) => {
    if (built === 0)
      symlinkSync(path.join(scratch.folder, 'no-such-page.md'), path.join(record, 'pages/03-後から.md'))
  })
  // Act
  const { status, stdout } = await scratch.dw('handout', 'odd-reading')
  // Assert
  expect(status).toBe(1)
  expect(stdout).toContain('HANDOUT_RECORD page 3 of odd-reading is a link whose file is gone')
  expect(seenInput(scratch)).toBeUndefined()
})

// Value: protects=without a scratch folder nothing is staged: an empty name would have dw write under /
//   fails_when=the export goes on without one
test('an export without a scratch folder (mktemp -d fails) stops with HANDOUT_RENDERER: nothing read or written', async () => {
  // Arrange
  const scratch = makeHandoutScratch()
  const record = twoPageRecord(scratch, 'no-scratch')
  scratch.program('mktemp', 'exit 1')
  scratch.env['TMPDIR'] = path.join(scratch.folder, 'no-such-folder')
  // Act
  const { status, stdout } = await scratch.dw('handout', 'no-scratch')
  // Assert
  expect(status).toBe(1)
  expect(stdout).toContain('HANDOUT_RENDERER no scratch folder could be made (mktemp -d failed')
  expect(seenInput(scratch)).toBeUndefined()
  expect(readdirSync(record).toSorted()).toEqual(['journal.md', 'pages'])
})

// Value: protects=a name never leads out of the folder of the Records
//   fails_when=dw looks for ../escape beside it
test('a record name with a slash or a leading dot is refused before anything is read', async () => {
  // Arrange
  const scratch = makeHandoutScratch()
  scratch.writeAt(path.join(scratch.config, 'escape/journal.md'), '# 記録：escape\n')
  scratch.writeAt(path.join(scratch.records, '.hidden/journal.md'), '# 記録：hidden\n')
  // Act
  const above = await scratch.dw('handout', '../escape')
  const hidden = await scratch.dw('handout', '.hidden')
  // Assert
  const refusal = 'dw: a record name is a plain folder name (dw records lists them)\n'
  expect([above.status, above.output]).toEqual([1, refusal])
  expect([hidden.status, hidden.output]).toEqual([1, refusal])
})

// Value: protects=the pages are drawn by the very libraries that dw expects
//   fails_when=a file of another version reaches the renderer; seam=another dw that repairs the libraries for longer than
//   the export waits: the wrong file is still there
test('a library that is not the version dw expects stops the export (HANDOUT_VENDOR) before the renderer starts', async () => {
  // Arrange
  const scratch = makeHandoutScratch()
  twoPageRecord(scratch, 'vendored')
  scratch.write('explain/vendor/mermaid.js', 'changed\n')
  scratch.hold('explain/.vendor-lock')
  scratch.env['DW_LOCK_WAIT'] = '1'
  // Act
  const { status, stdout } = await scratch.dw('handout', 'vendored')
  // Assert
  expect(status).toBe(1)
  expect(stdout).toContain(
    'HANDOUT_VENDOR mermaid.js is missing or not the version dw expects (from https://',
  )
  expect(seenInput(scratch)).toBeUndefined()
})

// Value: protects=a page that is half replaced is not read
//   fails_when=the export reads the pages while another dw holds the Record's lock
test("an export waits for a page being written (the record's lock), then stops before the renderer starts", async () => {
  // Arrange
  const scratch = makeHandoutScratch()
  const record = twoPageRecord(scratch, 'writing')
  scratch.hold(path.relative(scratch.state, path.join(record, 'pages/.dw-lock')))
  scratch.env['DW_LOCK_WAIT'] = '1'
  const began = Date.now()
  // Act
  const { status, stdout } = await scratch.dw('handout', 'writing')
  // Assert
  expect(status).toBe(1)
  expect(stdout).toContain('HANDOUT_RECORD the pages of writing are being written by another dw')
  expect(Date.now() - began).toBeGreaterThan(900)
  expect(seenInput(scratch)).toBeUndefined()
})

// Value: protects=issue 239: a Handout holds the walkthrough's own pages, and the export says which pages it left out
//   fails_when=a stacked page is in the file, a page of its own is missing, or nobody hears of it
//   seam=a renderer that keeps its input and reports success; no_claim=the file itself (src/handout/webkit)
test('dw handout leaves stacked pages out and names them', async () => {
  // Arrange: page 3 lies over page 2 and page 5 over page 3
  const scratch = makeHandoutScratch()
  const record = twoPageRecord(scratch, 'stacked')
  for (const [number, title] of [
    [3, '部分適用とは'],
    [4, '四枚目'],
    [5, '五枚目'],
  ] as const) {
    scratch.writeAt(path.join(record, `pages/0${number}-${title}.md`), `# ${title}\n`)
  }
  const sections = '1\t準備\n2\t準備\n3\t準備\t\t2\t部分適用\n4\t準備\n5\t準備\t\t3\t\n'
  scratch.writeAt(path.join(record, 'pages/sections.tsv'), sections)
  placeRenderer(scratch, PUBLISHED)
  // Act
  const { status, stdout } = await scratch.dw('handout', 'stacked')
  // Assert
  expect(status).toBe(0)
  expect(seenInput(scratch)?.pages.map(({ n }) => n)).toEqual([1, 2, 4])
  expect(stdout).toContain(
    'handout: left out, as each explains a selection of another page: page 3, 5 (dw explain <its Markdown> makes it a page of its own)\n',
  )
})

// Value: protects=a colleague never reads a page whose letters were lost
//   fails_when=the bytes that are no text become replacement characters, and the export says nothing
test('a page that is no UTF-8 text stops the export (HANDOUT_RECORD) before the renderer starts', async () => {
  // Arrange: a page as an editor saves it in Shift_JIS
  const scratch = makeHandoutScratch()
  const record = twoPageRecord(scratch, 'shift-jis')
  const text = Buffer.from([0x23, 0x20, 0x93, 0xfa, 0x96, 0x7b, 0x8c, 0xea, 0x0a])
  scratch.writeAt(path.join(record, 'pages/02-二枚目.md'), text)
  // Act
  const { status, stdout } = await scratch.dw('handout', 'shift-jis')
  // Assert
  expect(status).toBe(1)
  expect(stdout).toContain('HANDOUT_RECORD page 2 of shift-jis could not be built for the Handout')
  expect(seenInput(scratch)).toBeUndefined()
})

// Value: protects=a marker inside a code block is an example, also behind a line separator that a page got from a paste
//   fails_when=the line that opens the block is not seen as one, and the export stops for a marker that never closes
test('a code block whose first line holds U+2028, U+2029 or a lone carriage return is a code block: the marker in it stays an example', async () => {
  // Arrange
  const scratch = makeHandoutScratch()
  const record = twoPageRecord(scratch, 'separators')
  const page = (separator: string): string => `# 例\n\n\`\`\`html a${separator}b\n<!-- hud-only -->\n\`\`\`\n`
  scratch.writeAt(path.join(record, 'pages/01-一枚目.md'), page('\u2028'))
  scratch.writeAt(path.join(record, 'pages/02-二枚目.md'), page('\u2029'))
  scratch.writeAt(path.join(record, 'pages/03-三枚目.md'), page('\r'))
  // Act
  const { stdout } = await scratch.dw('handout', 'separators')
  // Assert
  expect(stdout).not.toContain('HANDOUT_MARKER')
  expect(seenInput(scratch)?.pages.map(({ markdown }) => markdown)).toEqual([
    page('\u2028'),
    page('\u2029'),
    page('\r'),
  ])
})

// Value: protects=words for the user at the HUD never reach a colleague, not as the title of a page either
//   fails_when=the title is read as the HUD reads the page
test('a page whose only heading is hud-only has its number for a title in the Handout, never that heading', async () => {
  // Arrange
  const scratch = makeHandoutScratch()
  const record = twoPageRecord(scratch, 'hud-heading')
  scratch.writeAt(
    path.join(record, 'pages/02-二枚目.md'),
    '<!-- hud-only -->\n# 取引先の名前\n<!-- /hud-only -->\n\n本文 2\n',
  )
  // Act
  await scratch.dw('handout', 'hud-heading')
  // Assert
  const input = seenInput(scratch)
  expect(input?.pages.map(({ title }) => title)).toEqual(['一枚目', '解説 2'])
  expect(JSON.stringify(input)).not.toContain('取引先の名前')
})

// Value: protects=references/handout.md: every export that stops has a code, and a line that says what to do
//   fails_when=the user reads "dw: handout could not go on" with a path of the scratch folder
//   seam=a limit on the size of a file (ulimit -f), which stops a write as a full disk does, and a file in a folder's place
test('a state folder that cannot be written, and a disk that is full while the pages are staged, stop the export with HANDOUT_RECORD', async () => {
  // Arrange
  const long = (kib: number): string => `# 題\n\n${'文字 '.repeat((kib * 1024) / 7)}\n`
  const noLocks = makeHandoutScratch()
  twoPageRecord(noLocks, 'demo')
  noLocks.write('locks', 'a file\n')
  const longPage = makeHandoutScratch()
  longPage.writeAt(path.join(twoPageRecord(longPage, 'demo'), 'pages/02-二枚目.md'), long(200))
  // Each page fits, and the three of input.json together do not
  const longPages = makeHandoutScratch()
  for (const name of ['01-一枚目', '02-二枚目', '03-三枚目']) {
    longPages.writeAt(path.join(twoPageRecord(longPages, 'demo'), `pages/${name}.md`), long(60))
  }
  // Act: no file can grow past 160 KiB
  const outcomes = [
    await noLocks.dw('handout', 'demo'),
    dwAfter(longPage, 'ulimit -f 160', ['handout', 'demo']),
    dwAfter(longPages, 'ulimit -f 160', ['handout', 'demo']),
  ]
  // Assert
  for (const { status, stdout, output } of outcomes) {
    expect(status).toBe(1)
    expect(stdout).toMatch(/^handout: HANDOUT_RECORD .*(?:demo|page \d).*$/m)
    expect(output).not.toMatch(/could not go on|EFBIG.*(?:source|input\.json)/)
  }
  expect([noLocks, longPage, longPages].map(seenInput)).toEqual([undefined, undefined, undefined])
})
