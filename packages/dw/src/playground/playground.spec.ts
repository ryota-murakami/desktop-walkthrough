import { spawnSync } from 'node:child_process'
import {
  appendFileSync,
  chmodSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  symlinkSync,
  utimesSync,
  writeFileSync,
} from 'node:fs'
import path from 'node:path'

import { expect, test } from 'vitest'

import { explainedCode } from '../note/shown.ts'
import { eventually, makeScratch, type Scratch } from '../testing/scratch.ts'
import { readyToStart } from '../testing/walkthrough.ts'

/** A walkthrough kept in the Record `demo`, beside a project `shop` of the user's, a git checkout with one test. */
class Shop {
  readonly scratch = makeScratch()
  readonly record = this.scratch.record()
  readonly folder = path.join(realpathSync(this.scratch.folder), 'shop')

  constructor() {
    this.scratch.own()
    mkdirSync(this.at('tests'), { recursive: true })
    this.git('init', '-q')
    this.write('tests/Old.php', '<?php\n')
    this.git('add', '.')
    this.git('commit', '-qm', 'first')
  }

  at(name: string): string {
    return path.join(this.folder, name)
  }

  write(name: string, text: string): void {
    writeFileSync(this.at(name), text)
  }

  git(...args: string[]): void {
    const who = ['-c', 'user.name=t', '-c', 'user.email=t@example.com', '-c', 'commit.gpgsign=false']
    const { status, stderr } = spawnSync('git', ['-C', this.folder, ...who, ...args], { encoding: 'utf8' })
    if (status !== 0) throw new Error(stderr)
  }

  /** The agent makes a file for a test runner and writes into it. */
  async test(name: string, text = `test of ${name}\n`): Promise<void> {
    await this.scratch.dw('playground', 'file', this.at(`tests/${name}.php`))
    this.write(`tests/${name}.php`, text)
  }

  tests(): string[] {
    return readdirSync(this.at('tests')).toSorted()
  }

  /** The files that lie in the Record, with their texts. */
  away(): Record<string, string> {
    const folder = path.join(this.record, 'playground/away')
    if (!existsSync(folder)) return {}
    const names = readdirSync(folder).toSorted()
    return Object.fromEntries(names.map((name) => [name, readFileSync(path.join(folder, name), 'utf8')]))
  }

  list(): { path: string; state: string }[] {
    const file = path.join(this.record, 'playground/files.json')
    if (!existsSync(file)) return []
    const files = JSON.parse(readFileSync(file, 'utf8')) as { path: string; state: string }[]
    return files.map((one) => ({ path: path.relative(this.folder, one.path), state: one.state }))
  }

  /** The lines that a command printed of the files, with the folders left out. */
  said(output: string): string[] {
    return output
      .replaceAll(`${this.at('tests')}/`, '')
      .replaceAll(`${this.record}/playground/`, '')
      .split('\n')
      .filter((line) => line.startsWith('playground:'))
      .toSorted()
  }
}

// Value: protects=issue 238: something that runs the code gets a folder of its own in the Record, also for one name twice
//   fails_when=the second call writes into the folder of the first, or a call without a walkthrough makes one somewhere
//   no_claim=what the agent puts into it (the VM)
test('dw playground new makes a folder of its own in the Record each time, and none without a walkthrough', async () => {
  // Arrange
  const { scratch, record } = new Shop()
  // Act
  const first = await scratch.dw('playground', 'new', 'total() を動かす')
  const second = await scratch.dw('playground', 'new', 'total() を動かす')
  rmSync(scratch.at('record_dir'))
  const none = await scratch.dw('playground', 'new', 'どこにも作らない')
  // Assert
  const folder = (n: number): string => path.join(record, `playground/${n}-total()-を動かす`)
  expect([first.status, first.stdout]).toEqual([0, `${folder(1)}\n`])
  expect([second.status, second.stdout]).toEqual([0, `${folder(2)}\n`])
  expect(readdirSync(path.join(record, 'playground')).toSorted()).toEqual([
    '1-total()-を動かす',
    '2-total()-を動かす',
  ])
  expect([none.status, none.stderr]).toEqual([
    1,
    'dw: dw playground: no walkthrough runs. Fix: dw go first\n',
  ])
})

// Value: protects=issue 238: a file inside a project is made by dw where nothing was, so clearing up can never take one of the
//   user's
//   fails_when=something that is there is written over or noted (a pipe would hang), a file git tracks and the user deleted is
//   made again, a name comes back from the list as another one, or one outside a checkout is made
test('dw playground file makes one empty file where nothing is, and refuses a file, a link, a pipe, a folder, a deleted file git tracks, a name it cannot keep, a place outside a checkout and a missing folder', async () => {
  // Arrange
  const shop = new Shop()
  const { scratch } = shop
  symlinkSync('/nowhere', shop.at('tests/Link.php'))
  spawnSync('mkfifo', [shop.at('tests/Pipe.php')])
  shop.write('tests/:(bad).php', 'x\n')
  shop.git('--literal-pathspecs', 'add', 'tests/:(bad).php')
  rmSync(shop.at('tests/:(bad).php'))
  const refused = [
    'tests/Old.php',
    'tests/Link.php',
    'none/New.php',
    'tests',
    'tests/Pipe.php',
    'tests/:(bad).php',
    'tests/a\tb.php',
    'tests/a\\tb.php',
    'tests/New.php\n',
  ].map((name) => shop.at(name))
  // Act
  const said: [number, boolean][] = []
  for (const file of [...refused, path.join(shop.record, 'Outside.php')]) {
    const { status, stderr } = await scratch.dw('playground', 'file', file)
    said.push([status, stderr.endsWith('Nothing was written\n')])
  }
  const listBefore = shop.list()
  const testsBefore = shop.tests()
  const made = await scratch.dw('playground', 'file', shop.at('tests/New.php'))
  // Assert
  expect(said).toEqual([...refused, ''].map(() => [1, true]))
  expect([listBefore, testsBefore]).toEqual([[], ['Link.php', 'Old.php', 'Pipe.php']])
  expect(readFileSync(shop.at('tests/Old.php'), 'utf8')).toBe('<?php\n')
  expect(existsSync(path.join(shop.record, 'Outside.php'))).toBe(false)
  expect(made.status).toBe(0)
  expect(readFileSync(shop.at('tests/New.php'), 'utf8')).toBe('')
  expect(shop.list()).toEqual([{ path: 'tests/New.php', state: 'made' }])
})

// Value: protects=issue 238: 次へ before a Playground is ready takes away what the agent had begun, and nothing the user was
//   shown; at the end of the walkthrough the projects are as they were, but for what the user made their own, and no content is
//   lost
//   fails_when=clear takes a ready file, a second ready takes the user's edit for the agent's, or dw end leaves an untouched
//   file, or takes one the user changed, one git tracks by now or a link in its place; no_claim=what else dw end closes
test('dw playground clear moves what is not ready into the Record, dw end moves the untouched rest, and what the user changed, git tracks or a link replaced stays and is named once; the journal names each move', async () => {
  // Arrange: five files that are ready, four of which are no longer as the agent left them, and one that is begun
  const shop = new Shop()
  const { scratch } = shop
  await scratch.dw('playground', 'new', '一つ目')
  for (const name of ['New', 'Changed', 'Tracked', 'Linked', 'Gone']) await shop.test(name)
  const ready = await scratch.dw('playground', 'ready')
  appendFileSync(shop.at('tests/Changed.php'), 'mine\n')
  shop.git('add', 'tests/Tracked.php')
  for (const name of ['Linked', 'Gone']) rmSync(shop.at(`tests/${name}.php`))
  symlinkSync('Old.php', shop.at('tests/Linked.php'))
  await shop.test('Begun', 'half a test\n')
  // Act
  const cleared = await scratch.dw('playground', 'clear')
  await shop.test('Later', 'later\n')
  await scratch.dw('playground', 'ready')
  const listed = await scratch.dw('playground', 'list')
  const ended = await scratch.dw('end')
  // The Record is taken up again, and the file is as it was at the first ready
  scratch.write('record_dir', shop.record)
  scratch.own()
  shop.write('tests/Changed.php', 'test of Changed\n')
  const again = await scratch.dw('end')
  // Assert
  expect(ready.stdout.match(/^ready\t/gm)).toHaveLength(5)
  expect(shop.said(cleared.output)).toEqual(['playground: moved Begun.php to away/1-Begun.php'])
  expect(listed.stdout.split('\n')[0]).toBe(path.join(shop.record, 'playground/1-一つ目'))
  expect([ended.status, shop.said(ended.output)]).toEqual([
    0,
    [
      'playground: left Changed.php (it was changed since)',
      'playground: left Linked.php (it is no plain file any more)',
      'playground: left Tracked.php (git tracks it now)',
      'playground: moved Later.php to away/1-Later.php',
      'playground: moved New.php to away/1-New.php',
    ],
  ])
  expect(shop.said(again.output)).toEqual([])
  expect(shop.tests()).toEqual(['Changed.php', 'Linked.php', 'Old.php', 'Tracked.php'])
  expect(shop.away()).toEqual({
    '1-Begun.php': 'half a test\n',
    '1-Later.php': 'later\n',
    '1-New.php': 'test of New\n',
  })
  expect(
    scratch.journal().match(/Playground のファイルを記録へ移しました：.* → playground\/away\/1-/g),
  ).toHaveLength(3)
})

// Value: protects=issue 238: a file that could not be moved this time is tried again, and the caller hears of it
//   fails_when=one failed move makes it the user's for good, and dw end says that all went well
test('a Playground file that cannot be moved is said with status 1 and moved at the next try', async () => {
  // Arrange
  const shop = new Shop()
  await shop.test('Stuck', 'stuck\n')
  chmodSync(shop.at('tests'), 0o555)
  // Act
  const stuck = await shop.scratch.dw('playground', 'clear')
  chmodSync(shop.at('tests'), 0o755)
  const moved = await shop.scratch.dw('playground', 'clear')
  // Assert
  expect(stuck.status).toBe(1)
  expect(shop.said(stuck.output)).toEqual(['playground: left Stuck.php (it could not be moved)'])
  expect(moved.status).toBe(0)
  expect(shop.said(moved.output)).toEqual(['playground: moved Stuck.php to away/1-Stuck.php'])
  expect(shop.tests()).toEqual(['Old.php'])
})

// Value: protects=issue 238: a dw go that takes over a walkthrough takes its Playground out of the user's projects too, and one
//   that takes the same Record up again leaves it for the user who goes on with it
//   fails_when=only dw end puts the files away: they stay in the project for good, and nobody names them
//   no_claim=a dw go whose HUD does not start
test("a dw go that takes over moves the earlier walkthrough's Playground files into its Record, and one that takes the same Record up leaves them", async () => {
  // Arrange
  const shop = new Shop()
  const { scratch } = shop
  readyToStart(scratch)
  await shop.test('Taken')
  await scratch.dw('playground', 'ready')
  // Act
  const same = await scratch.dw('resume', 'demo')
  const testsOfSame = shop.tests()
  const other = await scratch.dw('start', '--name', '次のもの')
  // Assert
  expect([same.status, testsOfSame]).toEqual([0, ['Old.php', 'Taken.php']])
  expect([other.status, shop.tests()]).toEqual([0, ['Old.php']])
  expect(shop.said(other.output)).toEqual(['playground: moved Taken.php to away/1-Taken.php'])
  expect(Object.keys(shop.away())).toEqual(['1-Taken.php'])
})

// Value: protects=issue 238: a damaged list is never written over: the files it names stand in the user's projects, and two
//   commands at once lose none
//   fails_when=file, ready or clear starts a new list over one it cannot read, or the second of two files made at the same time
//   is not noted
test('a list of Playground files that cannot be read is left as it is and said, and files made at the same time are all noted', async () => {
  // Arrange
  const shop = new Shop()
  const { scratch } = shop
  const list = path.join(shop.record, 'playground/files.json')
  scratch.writeAt(list, '[{"path": "/x')
  // Act
  const said: [number, boolean][] = []
  for (const args of [['file', shop.at('tests/Broken.php')], ['ready'], ['list'], ['clear']]) {
    const { status, output } = await scratch.dw('playground', ...args)
    said.push([status, output.includes('cannot be read')])
  }
  const kept = readFileSync(list, 'utf8')
  rmSync(list)
  const names = [1, 2, 3, 4, 5, 6].map((n) => `tests/At${n}.php`)
  await Promise.all(names.map((name) => scratch.dw('playground', 'file', shop.at(name))))
  // Assert
  expect(said).toEqual([1, 2, 3, 4].map(() => [1, true]))
  expect(kept).toBe('[{"path": "/x')
  expect(existsSync(shop.at('tests/Broken.php'))).toBe(false)
  expect(
    shop
      .list()
      .map((one) => one.path)
      .toSorted(),
  ).toEqual(names)
})

/** What dw and the HUD left of a Note: its .json, and the HUD's report while it is on screen. */
function writeNote(
  scratch: Scratch,
  name: string,
  note: { id: string; seq: number; code?: string },
  isOpen = true,
): void {
  scratch.write(`explain/${name}.json`, JSON.stringify(note))
  if (isOpen)
    scratch.write(`explain/${name}-shown.json`, JSON.stringify({ id: note.id, frame: [0, 0, 1, 1] }))
}

/** A reading card of a walkthrough whose Explainer has two pages: one with code, and this one after it. */
async function cardBeside(
  page: string,
  arrange: (scratch: Scratch) => void = () => {},
  ...options: string[]
): Promise<{ buttons: string[]; code: string | null; explained: string | undefined }> {
  const scratch = makeScratch()
  scratch.own()
  scratch.hud()
  scratch.write('explain/pages/001.md', '```php\necho 1;\n```\n')
  scratch.write('explain/pages/002.md', page)
  arrange(scratch)
  const explained = explainedCode(scratch.call().dw)
  const reading = scratch.start(['wait-user', '--read', '読んでください', ...options])
  const card = JSON.parse(await eventually(() => scratch.read('ask.json'))) as {
    buttons: string[]
    code?: string
  }
  process.kill(reading.pid, 'SIGTERM')
  await reading.done
  return { buttons: card.buttons.filter((one) => one !== ''), code: card.code ?? null, explained }
}

const CODE = '```php\necho 1;\n```\n'
const MARKED = 'src/Cart.php:7-13'
/** Dates two files of the Explainer: the kept Note and the newest page. */
const date = (scratch: Scratch, name: string, year: number): void =>
  utimesSync(scratch.at('explain', name), new Date(`${year}-01-01`), new Date(`${year}-01-01`))

// Value: protects=issue 238: Playground shows only while code is explained: a Note about marked lines (named to the agent), a
//   text with code or a code link; not for sentences, a diagram, values or a command's output
//   fails_when=the text is not read, the page speaks although a Note is on screen, or a closed Note speaks
test('a reading card is about code beside a Note or a page with code, a code link or a Diff, and not beside sentences, diagrams, values or output', async () => {
  // Arrange
  const keptNote = (scratch: Scratch): void =>
    writeNote(scratch, 'kept/1-1-1', { id: '1-1-1', seq: 8, code: MARKED })
  const cards: [string, string, ((scratch: Scratch) => void)?][] = [
    ['none', 'ただの文です。`total()` を呼びます。\n'],
    ['none', '```mermaid\nflowchart LR\n```\n\n```values\na = 1\n```\n\n```\n$ ls\n```\n\n```text\nx\n```\n'],
    ['-', '- 手順\n\n  ```php\n  echo 1;\n  ```\n'],
    ['-', '[`total()`](https://github.com/acme/shop/blob/main/src/Cart.php#L7)\n'],
    ['-', '```diff-page\n{}\n```\n'],
    // A word inside a diagram, code for the readers of a Handout alone, a link in an output
    ['none', '```mermaid\nA-->B\n```php\n```\n'],
    ['none', `文です。\n\n<!-- handout-only -->\n${CODE}<!-- /handout-only -->\n`],
    [
      'none',
      '```output\nhttps://github.com/acme/shop/blob/main/a.php\n```\n\n```text\r\nx\r\n```\r\n\n```record\nGET /\n```\n',
    ],
    // Notes over a page with code: about marked lines, about sentences, and one that the user has closed
    [MARKED, CODE, (scratch) => writeNote(scratch, 'note', { id: 'n1', seq: 5, code: MARKED })],
    ['none', CODE, (scratch) => writeNote(scratch, 'note', { id: 'n2', seq: 6 })],
    ['-', CODE, (scratch) => writeNote(scratch, 'note', { id: 'n3', seq: 7, code: MARKED }, false)],
    // An answer that stays, older than the page of sentences and then newer
    [
      'none',
      '文です。\n',
      (scratch) => {
        keptNote(scratch)
        date(scratch, 'pages/002.md', 2035)
      },
    ],
    [
      MARKED,
      '文です。\n',
      (scratch) => {
        keptNote(scratch)
        date(scratch, 'kept/1-1-1.json', 2035)
      },
    ],
  ]
  // Act
  const seen = await Promise.all(cards.map(([, page, arrange]) => cardBeside(page, arrange)))
  // Assert: what the card says, and what the module it asks says
  expect(seen.map(({ buttons, code }) => (buttons.includes('Playground') ? (code ?? '-') : 'none'))).toEqual(
    cards.map(([about]) => about),
  )
  expect(seen.map(({ explained }) => explained ?? 'none')).toEqual(cards.map(([about]) => about))
})

/** A Note on screen that is about the code, or about none. */
const about = (code?: string) => (scratch: Scratch) =>
  writeNote(scratch, 'note', { id: 'n1', seq: 5, ...(code === undefined ? {} : { code }) })

// Value: protects=issue 238: the card carries Playground and the place of the code only then; --playground and --no-playground
//   decide otherwise
//   fails_when=every reading card has the button, or the HUD is not told which code; no_claim=the message of a press (U284)
test('Playground is on the reading card while code is explained, with the file and lines when dw knows them, and --playground and --no-playground decide otherwise', async () => {
  // Arrange
  const { scratch } = new Shop()
  scratch.hud()
  // Act
  const [marked, without, plain, forced, dash] = await Promise.all([
    cardBeside(CODE, about(MARKED)),
    cardBeside(CODE, about(MARKED), '--no-playground'),
    cardBeside(CODE, about()),
    cardBeside(CODE, about(), '--playground', '--button', 'あとで'),
    // A name that begins with a dash
    cardBeside(CODE, about('-Cart.php:7')),
  ])
  const asked = await scratch.dw('ask', 'x', '--playground')
  const own = await scratch.dw('wait-user', '--read', 'x', '--button', 'Playground')
  // Assert
  expect([marked.buttons, marked.code]).toEqual([['読んでいます', 'Playground'], MARKED])
  expect([without.buttons, without.code]).toEqual([['読んでいます'], null])
  expect([plain.buttons, plain.code]).toEqual([['読んでいます'], null])
  expect([forced.buttons, forced.code]).toEqual([['読んでいます', 'Playground', 'あとで'], null])
  expect([dash.buttons, dash.code]).toEqual([['読んでいます', 'Playground'], '-Cart.php:7'])
  expect(asked.status).toBe(1)
  expect(asked.stderr).toContain('go with --read')
  expect(own.status).toBe(1)
  expect(own.stderr).toContain('button of the reading card itself')
})
