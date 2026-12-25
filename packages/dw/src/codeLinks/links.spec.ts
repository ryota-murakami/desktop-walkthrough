import { readFileSync } from 'node:fs'
import path from 'node:path'

import { expect, test } from 'vitest'

import { localPair } from './index.ts'
import { codeLinks, type CodeLink } from './links.ts'
import { linksReport } from './report.ts'
import { LIB_COMMIT, linkPage, makeCodeScratch, useCodeWorld } from './testing.ts'

const world = useCodeWorld()

/** A link's fields as a row of fixtures/code-links/links.tsv has them, after its url and its kind. */
const fieldsOf = ({ owner, repo, ref, path: file, lines }: CodeLink): string[] =>
  [owner, repo, ref, file, lines?.first ?? '-', lines?.last ?? '-'].map(String)

/** The path and the lines of every link in a text. */
const placesIn = (markdown: string): [string, CodeLink['lines']][] =>
  codeLinks(markdown).map((link) => [link.path, link.lines])

const LINKS = path.join(import.meta.dirname, '../../../../fixtures/code-links/links.tsv')

// Value: protects=dw reads a code link as the fixture says every reader must: the owner and repository in lower case, the
//   path decoded once and judged after that, the lines; every URL that is no code link is left alone
//   fails_when=one row is read otherwise than it says, or a range with line 0 at either end names lines
//   why_new=dw, the HUD and the page agree only if each is run against one list; no_claim=the HUD's and the page's readers
test('dw reads every row of fixtures/code-links/links.tsv as the row says (28 code links, 22 that are not), in a link and between < >', () => {
  // Arrange
  const rows = readFileSync(LINKS, 'utf8')
    .split('\n')
    .filter((line) => line !== '' && !line.startsWith('#'))
    .map((line) => line.split('\t'))
  // Act
  const inLink = rows.map(([url]) => codeLinks(`See [x](${url}).\n`).map(fieldsOf))
  const inBrackets = rows.map(([url]) => codeLinks(`See <${url}>\n`).map(fieldsOf))
  const withLineZero = ['#L0-L5', '#L5-L0', '#L0-L0'].map((lines) =>
    placesIn(`See [x](https://github.com/acme/shop/blob/main/src/a.ts${lines}).\n`),
  )
  // Assert
  const wanted = rows.map(([, kind, ...fields]) => (kind === 'code' ? [fields] : []))
  expect(rows.filter(([, kind]) => kind === 'code')).toHaveLength(28)
  expect(rows.filter(([, kind]) => kind !== 'code')).toHaveLength(22)
  expect(inLink).toEqual(wanted)
  expect(inBrackets).toEqual(wanted)
  expect(withLineZero).toEqual([
    [['src/a.ts', undefined]],
    [['src/a.ts', undefined]],
    [['src/a.ts', undefined]],
  ])
})

// Value: protects=the links of a text are found whole: a path that holds ( ) or [ ], the end of a sentence, angle brackets,
//   a table and a code block (a scan, no Markdown parser)
//   fails_when=a bracket of a path ends the link, a closing mark stays in the path, or a link in a code block is dropped
//   no_claim=a link directly followed by the | of a table cell: its lines are not read
test('links with ( ) or [ ] in the path, at the end of a sentence, in < >, in a table and in a code block are each read with their whole path', async () => {
  // Arrange
  const scratch = makeCodeScratch()
  const { app, base, commit } = world
  const text = [
    '# 文中のリンク',
    `[x](${base}/app/(shop)/page.tsx#L1-L2)`,
    `[x](${base}/pages/[id].tsx#L1)`,
    `文末のリンクは ${base}/README.md.`,
    `括弧の中 (${base}/src/b.ts)`,
    `<${base}/docs/%E8%A8%AD%E8%A8%88.md#L1>`,
    `| 表 | [a](${base}/src/dir/inner.ts#L1) |`,
    `終わり: ${base}/emoji.txt; そして ${base}/linked.txt, 以上 ${base}/exact.txt?`,
    '```',
    `${base}/lib/Parser.php#L1`,
    '```',
  ].join('\n')
  // Act
  const report = await scratch.code(app, text)
  // Assert
  const paths = [
    'app/(shop)/page.tsx',
    'pages/[id].tsx',
    'README.md',
    'src/b.ts',
    'docs/設計.md',
    'src/dir/inner.ts',
    'emoji.txt',
    'linked.txt',
    'exact.txt',
    'lib/Parser.php',
  ]
  expect(report).toBe('')
  expect(Object.keys(scratch.index())).toEqual(paths.map((one) => `acme/shop@${commit}:${one}`))
  expect(Object.values(scratch.index()).every(({ status }) => status === 'ok')).toBe(true)
})

// Value: protects=[url](url) and a link alone in square brackets keep their lines, also when the path itself holds [ ]
//   fails_when=the scan runs through the ] that closes the Markdown brackets, or a ] of the path ends the link
test('a link that is its own text and a link alone in square brackets are read with their lines', () => {
  // Arrange
  const link = 'https://github.com/acme/shop/blob/main/pages/[id].tsx#L3-L5'
  // Act
  const places = [
    `[${link}](${link})\n`,
    `See [${link}] there.\n`,
    '[https://github.com/acme/shop/blob/main/src/a.ts#L7]\n',
  ].map(placesIn)
  // Assert: the first text holds its link twice and yields it once
  expect(places).toEqual([
    [['pages/[id].tsx', { first: 3, last: 5 }]],
    [['pages/[id].tsx', { first: 3, last: 5 }]],
    [['src/a.ts', { first: 7, last: 7 }]],
  ])
})

/** A link to a file that no one has: the report lists it. */
const ghostLink = (name: string): string =>
  `[${name}](https://github.com/acme/ghost/blob/${LIB_COMMIT}/${name}.ts#L1)`

// Value: protects=the links dw reads are those of the text the HUD shows, each once
//   fails_when=the scan reads the Markdown as written, or the text of a Handout, or reports a link twice
//   seam=no one has the repository, so the report lists every link; no_claim=markers inside code (filter.spec.ts)
test('the links read are those of the text the HUD shows: the table and the hud-only block, not the handout-only block, each once', async () => {
  // Arrange
  const scratch = makeCodeScratch()
  const text = [
    '# 読者ごとの頁',
    '| リンク | 説明 |',
    '| --- | --- |',
    `| ${ghostLink('a')} | 表 |`,
    `| ${ghostLink('b')} | 表 |`,
    '',
    '<!-- hud-only -->',
    `HUD だけ: ${ghostLink('c')}`,
    '<!-- /hud-only -->',
    '',
    '<!-- handout-only -->',
    `配布物だけ: ${ghostLink('d')}`,
    '<!-- /handout-only -->',
    '',
    `もう一度 ${ghostLink('a')}`,
  ].join('\n')
  // Act
  const report = await scratch.code(world.app, text)
  // Assert
  const lines = report.trimEnd().split('\n')
  expect(lines[0]).toBe('explainer: page 1: 3 of 3 code links show no preview')
  expect(lines.slice(1).map((line) => line.split(':')[0])).toEqual([
    '  - a.ts#L1',
    '  - b.ts#L1',
    '  - c.ts#L1',
  ])
  expect(Object.keys(scratch.index()).map((key) => key.split(':')[1])).toEqual(['a.ts', 'b.ts', 'c.ts'])
})

// Value: protects=the odd ends of a link, and a report that cannot steer the terminal; fails_when=&amp; reaches git, a ] of
//   the path ends a link in ( ), a full-width space joins the next sentence to the path, or a C1 character is printed
test('link scan decodes &amp;, allows ] in (...), stops before Unicode spaces, accepts leading-zero lines, and strips C1 controls', () => {
  // Arrange
  const base = 'https://github.com/acme/shop/blob/main'
  const link = { key: 'k', owner: 'acme', repo: 'shop', ref: 'main', path: 'a\u009Bb.ts' }
  const outcome = { status: 'missing', file: '', lines: 0, reason: 'bad\u009Bcsi' }
  // Act
  const places = [
    `[a](${base}/a&amp;b.ts#L1)`,
    `[a](${base}/foo]bar.ts#L2)`,
    `参照 ${base}/src/a.ts　次の文`,
    `[a](${base}/src/a.ts#L0000000001)`,
  ].flatMap(placesIn)
  const report = linksReport(
    'explainer: page 1',
    [{ ...link, lines: { first: 1, last: 1 } }],
    new Map([['k', outcome]]),
  )
  // Assert
  expect(places).toEqual([
    ['a&b.ts', { first: 1, last: 1 }],
    ['foo]bar.ts', { first: 2, last: 2 }],
    ['src/a.ts', undefined],
    ['src/a.ts', { first: 1, last: 1 }],
  ])
  expect(report).toBe('explainer: page 1: 1 of 1 code link shows no preview\n  - ab.ts#L1: badcsi\n')
})

// Value: protects=dw explain says which links show no preview, each with its path, lines and reason, and apart from them the
//   links past the end of their file; fails_when=a status has no line, a line has no lines or reason, the commit is missing
//   for a full one, or a plural is wrong; no_claim=how the HUD shows an entry that is not ok
test('dw explain lists the links that show no preview with their lines and reasons, and those that point past the end of their file', async () => {
  // Arrange
  const scratch = makeCodeScratch()
  scratch.onGithub('acme/lib', LIB_COMMIT, world.files)
  const { app, base, short } = world
  const text = linkPage(
    `${base}/src/Gone.tsx#L10-L20`,
    `${base}/src/dir`,
    `${base}/big.txt#L1`,
    `${base}/empty.txt`,
    `${base}/bin.dat#L1-L2`,
    `${base}/latin1.txt`,
    `https://github.com/acme/ghost/blob/${LIB_COMMIT}/x.ts#L2-L4`,
    `${base}/src/a.ts#L10-L12`,
    `${base}/src/a.ts#L5-L9`,
    `${base}/src/a.ts#L3-L5`,
    `https://github.com/acme/lib/blob/${LIB_COMMIT}/lib/Parser.php#L1`,
  )
  // Act
  const report = await scratch.code(app, text)
  // Assert
  expect(report).toBe(`explainer: page 1: 7 of 11 code links show no preview
  - src/Gone.tsx#L10-L20: the path is not in that commit (${short})
  - src/dir: the path is not a file (a folder, a submodule or a link) (${short})
  - big.txt#L1: the file is larger than 1 MiB (1,048,576 bytes) (${short})
  - empty.txt: the file is empty (${short})
  - bin.dat#L1-L2: the file is binary (a NUL byte in its first 8,000 bytes) (${short})
  - latin1.txt: the file is not valid UTF-8 text (${short})
  - x.ts#L2-L4: GitHub answered 404: the path or the commit is not there, or the account gh uses cannot read the repository (aaaaaaa)
explainer: page 1: 2 code links point past the end of their files
  - src/a.ts#L10-L12: the file has 5 lines
  - src/a.ts#L5-L9: the file has 5 lines
`)
})

// Value: protects=the words that refuse a --local pair, which dw explain, dw note and the check of a prepared step share
//   fails_when=a pair that no link can use is taken, or a refusal names another reason
test.each([
  ['no URL', undefined, 'a.ts', '--local needs a GitHub blob URL and a local file'],
  [
    'a URL of a folder',
    'https://github.com/acme/shop/tree/main/src',
    'a.ts',
    '--local needs a GitHub blob URL and a local file',
  ],
  [
    'a tab in the file',
    'https://github.com/acme/shop/blob/main/a.ts',
    'a\tb.ts',
    '--local takes one URL and one path without control characters',
  ],
  [
    'a space in the URL',
    'https://github.com/acme/shop/blob/main/a b.ts',
    'a.ts',
    '--local needs a GitHub blob URL with spaces encoded as %20',
  ],
  [
    'a URL that is no code link',
    'https://github.com/acme/shop/blob/main/../a.ts',
    'a.ts',
    '--local needs a GitHub blob URL and a readable local file',
  ],
  [
    'no file',
    'https://github.com/acme/shop/blob/main/a.ts',
    undefined,
    '--local needs a GitHub blob URL and a readable local file',
  ],
  [
    'a file that is not there',
    'https://github.com/acme/shop/blob/main/a.ts',
    '/nonexistent/a.ts',
    '--local needs a GitHub blob URL and a readable local file',
  ],
  [
    'a folder',
    'https://github.com/acme/shop/blob/main/a.ts',
    '/',
    '--local needs a GitHub blob URL and a readable local file',
  ],
])('a --local pair with %s is refused', (_what, url, file, words) => {
  // Arrange
  const { dw } = makeCodeScratch().call()
  // Act
  const pair = (): unknown => localPair(dw, url, file)
  // Assert
  expect(pair).toThrow(`dw: ${words}`)
})
