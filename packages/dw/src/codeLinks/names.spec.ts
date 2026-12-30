import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'

import { beforeAll, beforeEach, expect, test, vi } from 'vitest'

import { eventually } from '../testing/scratch.ts'
import {
  commit,
  copy,
  git,
  isGone,
  linkPage,
  makeCodeScratch,
  said,
  showsNotes,
  showsPages,
  useCodeWorld,
  type CodeScratch,
} from './testing.ts'

const world = useCodeWorld()

/** What acme/shop declares, by the files of one commit. */
const DECLARATIONS: Record<string, string> = {
  'src/Export/OrderExport.php': `<?php
namespace App\\Export;

final class OrderExport
{
    public function rows(): array
    {
        // class XlsxWriter writes them
        return [];
    }

    public function authorize(): bool
    {
        return true;
    }

    public function rowsが空のとき(): void
    {
    }
}
`,
  'src/Xlsx/XlsxWriter.php': `<?php
namespace App\\Xlsx;

class XlsxWriter
{
    public function write(array $rows): void
    {
    }

    public function authorize(): bool
    {
        return true;
    }
}

enum OrderStatus: string
{
    case Paid = 'paid';
}
`,
  'src/ui/OrderForm.tsx': `export const OrderForm = () => null

export function useOrder() {
  return null
}

export class Cart {
  total(items: Item[]): number {
    return items.length
  }
}
`,
  // A component that is a function, and one with a type of its name
  'src/ui/OrderPage.tsx': `export default function OrderPage({ id }: { id: string }) {
  return null
}
`,
  'src/ui/OrderLine.tsx': `export function OrderLine(line: OrderLine) {
  return null
}

export type OrderLine = { id: string }
`,
  'src/ui/Cart.spec.ts': "describe('the cart', () => {\n})\n",
  // Lines that look like a method, "name(…) {", and are statements; one method has the name of an operator
  'src/drain.ts': `class Queue {
  delete(id: string) {
    return id
  }
}
function drain(queue: string[]) {
  while (queue.length > 9) {
    queue.pop()
  }
  if (queue.length) {
  }
  for (const item of queue) {
  }
  switch (queue.length) {
  }
  try {
  }
  catch (error) {
  }
  queue.forEach(
    function (item) {
    },
    async (item: string): Promise<void> => {
    })
  return (item: string): string => {
    return item
  }
}
`,
  'src/Drain.java': `class Drain {
  void run() {
    synchronized (this) {
    }
    try (Reader in = open()) {
    }
  }
}
`,
  'src/Drain.cs': `class Drain
{
    foreach (var item in queue) {
    }
}
`,
  'src/ui/OrderView.swift': `struct OrderView: View {
    var body: some View {
        OrderRow(order) {
        }
    }
}
`,
  'src/ui/OrderTitle.swift': 'extension OrderView {\n    func title() -> String { "" }\n}\n',
  // A type inside another one; two classes in one file; a language whose methods stand beside their types
  'src/ui/OrderRule.swift': `enum OrderRule {
    struct OrderFailure {
        let id: Int
    }
    static func failures() -> Int { 0 }
}
`,
  'src/Export/OrderDraft.php': `<?php
class OrderDraft
{
}

class OrderPrint
{
    public function publish(): void
    {
    }
}
`,
  'src/queue.go': `type OrderQueue struct {
}

type OrderStack struct {
}

func (q *OrderQueue) Push(id string) {
}
`,
  'src/ui/OrderCard.swift': `private struct Row {
    func label() -> String { "" }
}

struct OrderCard {
}
`,
  // Methods that name their type themselves (Go, Kotlin, Ruby), and one whose body only speaks of such a method
  'src/ui/OrderTag.kt': 'class OrderTag {\n    fun signature() = "fun OrderQueue.Pop()"\n}\n',
  'src/ui/titles.kt': 'internal inline fun OrderTag.title(): String = ""\n',
  'src/box.rb': 'class OrderBox\nend\n\ndef OrderBox.empty\nend\n',
  'src/pop.go': 'package shop\n\nfunc (q *OrderQueue) Pop() string {\n}\n',
  'src/ui/index.ts': 'export {}\n',
  'src/Xlsx/index.ts': 'export {}\n',
  // Built copies of the form and of a file, and a class only a text shows
  'dist/form.js': 'export const OrderForm = () => null\n',
  'dist/XlsxWriter.php': '<?php\nclass XlsxWriter\n{\n}\n',
  'docs/history.md': 'It was:\n\n```php\nclass LegacyExport\n```\n',
}

/** acme/app and a clone of acme/shop beside it that has the declarations, for the whole file. */
const shared = { app: '', shop: '', commit: '', base: '' }

beforeAll(() => {
  shared.app = copy(world.app, path.join(world.folder, 'names/app'))
  shared.shop = copy(world.shop, path.join(world.folder, 'names/shop'))
  shared.commit = commit(shared.shop, DECLARATIONS)
  shared.base = `https://github.com/acme/shop/blob/${shared.commit}`
})

let scratch: CodeScratch

beforeEach(() => {
  scratch = makeCodeScratch()
})

/** The report on the names of a Note that the agent has just written. */
const reportOn = (
  cwd: string,
  text: string,
  more: Parameters<CodeScratch['code']>[2] = {},
): Promise<string> => scratch.code(cwd, text, { text: 'note', mode: 'names', again: 'text again', ...more })

/** The two lines that a Note about XlsxWriter gets. */
const writerReport = (again = 'text again'): string =>
  `note: 2 names of acme/shop are plain inline code, not code links. Show the ${again} with each as a link:
  - [\`XlsxWriter\`](${shared.base}/src/Xlsx/XlsxWriter.php#L4)
  - [\`write()\`](${shared.base}/src/Xlsx/XlsxWriter.php#L6)
`

const ABOUT_WRITER = 'The class `XlsxWriter` takes the rows in `write()`.\n'

const NOT_LOOKED_FOR = (why: string): string =>
  `note: names left as plain inline code were not looked for (${why}): look for them yourself\n`

// Value: protects=issue 203: a name that the linked repository declares and the text leaves plain is said once, as the link
//   to write: a method by its name, with its class or through a variable, a component, a value of a type, a method that an
//   extension adds in another file or that stands beside its type (Go), a file with or without lines. One that several
//   places declare gets the one in its class or in a file the text links, else their number. The report says which linked
//   commits were not asked. Not named: a framework's class, a use, a longer name, a statement, a flag, a value, a command,
//   and what stands in a link, a comment or a code block
//   fails_when=a plain name goes unsaid, the report names what has no declaration to link (it is then ignored), gives a
//   wrong line, takes a file for two because of its built copy, or gives a link as the only one while a commit was not asked
//   no_claim=a signature over several lines, a dependency, and that the agent acts on it (skill-eval names-report-relinks)
test('dw note names what the linked repository declares and the text leaves as plain inline code, each as the link to write, and nothing else', async () => {
  // Arrange
  const { app, shop, base } = shared
  const text = `[\`OrderExport\`](${base}/src/Export/OrderExport.php#L4) builds its rows in \`rows()\` and hands them to \`XlsxWriter::write()\`.
\`OrderExport\` calls \`authorize()\` first and \`$writer->write()\` last; \`OrderExport\` ends at \`OrderStatus::Paid\`.
The page has \`OrderForm()\`, \`total()\`, \`OrderView()\` and \`OrderView.title()\`; \`XlsxWriter::authorize()\` is asked too.
\`OrderPage\` shows each \`OrderLine\` and calls \`delete()\`.
Files: \`XlsxWriter.php\`, \`src/ui/OrderForm.tsx:3-5\`, \`index.ts\`.
\`OrderRule.failures()\` counts each \`OrderFailure\`, \`OrderPrint()\` prints, \`OrderQueue.Push()\` adds, \`OrderStack\` stays empty, \`OrderQueue.Pop()\` takes.
\`OrderTag.signature()\` and \`OrderTag.title()\` name it, \`OrderBox.empty()\` clears it.

None: \`OrderDraft::publish()\`, \`OrderStack.Push()\`, \`Cart.useOrder()\`, \`OrderCard.label()\`, \`OrderQueue.signature()\`, \`OrderCard.title()\`, \`RuntimeException\`, \`Gate::authorize()\`, \`OrderStatus::Gone\`, \`OrderStatus::write()\`, \`OrderRow()\`, \`describe()\`, \`PhpStorm\`, \`LegacyExport\`,
\`--force\`, \`true\`, \`256M\`, \`$total\`, \`git push\`, \`SUM()\`, \`config.json\`,
\`while()\`, \`if()\`, \`for()\`, \`switch()\`, \`catch()\`, \`return()\`, \`function()\`, \`async()\`, \`synchronized()\`, \`try()\`, \`foreach()\`,
<a href="${base}/src/ui/OrderForm.tsx#L3">\`useOrder()\`</a> <!-- \`useOrder()\` -->

- \`\`\`tsx
  useOrder() // \`useOrder()\`
  \`\`\`
`
  const linked = `[\`OrderExport\`](${base}/src/Export/OrderExport.php#L4) builds [the \`rows()\`](${base}/src/Export/OrderExport.php#L6) for [\`XlsxWriter.php\`](${base}/src/Xlsx/XlsxWriter.php).\n`
  const later = git(shop, 'commit-tree', `${shared.commit}^{tree}`, '-p', shared.commit, '-m', 'later')
  // The first commit has none of the names, the other two have both
  const threeCommits = `[before](${world.base}/src/a.ts), [history](${base}/docs/history.md), [later](https://github.com/acme/shop/blob/${later}/docs/history.md): \`authorize()\` is asked, \`rows()\` read.\n`
  // A repository with no clone on this Mac comes first
  const apart = `[lib](https://github.com/acme/lib/blob/v2.0/src/a.ts) calls [a](${base}/src/a.ts), which \`rows()\` reads.\n`
  scratch.onGithub('acme/lib', 'v2.0', world.files)
  // Act
  const reports = [
    await reportOn(app, text),
    await reportOn(app, linked),
    await reportOn(app, threeCommits),
    await reportOn(app, apart),
  ]
  // Assert
  expect(reports[0])
    .toBe(`note: 26 names of acme/shop are plain inline code, not code links. Show the text again with each as a link:
  - [\`rows()\`](${base}/src/Export/OrderExport.php#L6)
  - [\`XlsxWriter::write()\`](${base}/src/Xlsx/XlsxWriter.php#L6)
  - [\`OrderExport\`](${base}/src/Export/OrderExport.php#L4)
  - [\`authorize()\`](${base}/src/Export/OrderExport.php#L12)
  - [\`$writer->write()\`](${base}/src/Xlsx/XlsxWriter.php#L6)
  - [\`OrderStatus::Paid\`](${base}/src/Xlsx/XlsxWriter.php#L18)
  - [\`OrderForm()\`](${base}/src/ui/OrderForm.tsx#L1)
  - [\`total()\`](${base}/src/ui/OrderForm.tsx#L8)
  - [\`OrderView()\`](${base}/src/ui/OrderView.swift#L1)
  - [\`OrderView.title()\`](${base}/src/ui/OrderTitle.swift#L2)
  - [\`XlsxWriter::authorize()\`](${base}/src/Xlsx/XlsxWriter.php#L10)
  - [\`OrderPage\`](${base}/src/ui/OrderPage.tsx#L1)
  - [\`OrderLine\`](${base}/src/ui/OrderLine.tsx#L5)
  - [\`delete()\`](${base}/src/drain.ts#L2)
  - [\`XlsxWriter.php\`](${base}/src/Xlsx/XlsxWriter.php)
  - [\`src/ui/OrderForm.tsx:3-5\`](${base}/src/ui/OrderForm.tsx#L3-L5)
  - \`index.ts\`: 2 files have this name
  - [\`OrderRule.failures()\`](${base}/src/ui/OrderRule.swift#L5)
  - [\`OrderFailure\`](${base}/src/ui/OrderRule.swift#L2)
  - [\`OrderPrint()\`](${base}/src/Export/OrderDraft.php#L6)
  - [\`OrderQueue.Push()\`](${base}/src/queue.go#L7)
  - [\`OrderStack\`](${base}/src/queue.go#L4)
  - [\`OrderQueue.Pop()\`](${base}/src/pop.go#L3)
  - [\`OrderTag.signature()\`](${base}/src/ui/OrderTag.kt#L2)
  - [\`OrderTag.title()\`](${base}/src/ui/titles.kt#L1)
  - [\`OrderBox.empty()\`](${base}/src/box.rb#L4)
`)
  expect(reports[1]).toBe('')
  expect(reports[2])
    .toBe(`note: 2 names of acme/shop are plain inline code, not code links. Show the text again with each as a link (not looked for in acme/shop at ${later.slice(0, 7)}, which the text links too: link the one you mean):
  - \`authorize()\`: declared in 2 places
  - [\`rows()\`](${base}/src/Export/OrderExport.php#L6)
`)
  expect(reports[3])
    .toBe(`note: 1 name of acme/shop is plain inline code, not a code link. Show the text again with it as a link (not looked for in acme/lib at v2.0, which the text links too: link the one you mean):
  - [\`rows()\`](${base}/src/Export/OrderExport.php#L6)
`)
})

// Value: protects=issue 203: a text without a code link is held to the repository of the lines it marks, else to the one dw
//   runs in, at the commit checked out there: the Note of issue 202 had six names, all plain. dw says nothing it cannot
//   know: a formula of a spreadsheet, a repository that is not GitHub's; and a search that git ended with an error, or that
//   had no time, is said in one line, as its first line would pass for the only declaration
//   fails_when=a text without one code link is never looked at, a formula is named, or half an answer gives a wrong link
//   no_claim=marking the lines (dw code)
test('a Note with no code link is held to the repository of its --code file, else of the folder dw runs in; no name comes from a spreadsheet, a half search or another host', async () => {
  // Arrange
  const { app, shop, base } = shared
  const writer = path.join(shop, 'src/Xlsx/XlsxWriter.php')
  const withLink = `[history](${base}/docs/history.md): \`authorize()\` is asked, \`rows()\` read.\n`
  const elsewhere = copy(shop, path.join(scratch.folder, 'gitlab/shop'))
  git(elsewhere, 'remote', 'set-url', 'origin', 'https://gitlab.com/acme/shop.git')
  // Act
  const marked = await reportOn(app, ABOUT_WRITER, { markedFile: writer })
  const fromItsFolder = await reportOn(path.join(shop, 'src'), ABOUT_WRITER)
  const spreadsheet = await reportOn(
    shop,
    'The cell `B7` adds the column up with `SUM()`, as `ROUND()` does in `C7`.\n',
  )
  const ofAnotherHost = await reportOn(elsewhere, ABOUT_WRITER)
  const past = await reportOn(app, withLink, { deadline: 1000 })
  scratch.git(`case "$*" in *" grep "*) '${gitProgram()}' "$@" | head -1; exit 128 ;; esac`)
  const half = await reportOn(app, withLink)
  // Assert
  expect(marked).toBe(writerReport())
  expect(fromItsFolder).toBe(writerReport())
  expect([spreadsheet, ofAnotherHost]).toEqual(['', ''])
  expect(past).toBe(
    `note: 1 code link not read (time budget reached)\n${NOT_LOOKED_FOR('the time for it was over')}`,
  )
  expect(half).toBe(NOT_LOOKED_FOR('git failed'))
})

/** The git that the stand-in runs in the end. */
const gitProgram = (): string =>
  /^exec '([^']+)'/m.exec(readFileSync(path.join(scratch.bin, 'git'), 'utf8'))![1]!

// Value: protects=the same command again would add a second step to a run, or a second kept Note: dw note says the way
//   fails_when=the report asks for the plain command; seam=the HUD's stand-in shows the Notes
test('dw note says how its text is shown again: the step by its number, a kept Note once it is removed', async () => {
  // Arrange
  const { shop } = shared
  showsNotes(scratch, scratch.hud())
  const note = async (...args: string[]): Promise<string> =>
    said((await scratch.start(['note', scratch.text(ABOUT_WRITER), ...args], { cwd: shop }).done).output)
  // Act
  await note('--step', 'One')
  const step = await note('--step', 'Two')
  const kept = await note('--keep')
  // Assert
  const [, id] = /^note: shown .* id=(.+)$/m.exec(kept) ?? []
  expect(step).toContain(writerReport('step again (--replace 2)'))
  expect(kept).toContain(writerReport(`text again (after dw note --clear ${id})`))
})

// Value: protects=issue 203 (its QA): a Note shown again with the links dw gave for it gets their code from the clone of its
//   marked file, also when dw runs far from it, remembers another clone that lacks the commit, or has the code from GitHub
//   already; dw remembers that clone, which the HUD's editors need
//   fails_when=dw looks for the clone from its folder and in its memory alone, or only when it reads code: the links show no
//   preview, or a click opens GitHub though the file is on this Mac; no_claim=a Note with no marked file
test("a Note about marked lines gets the code of its links from the clone those lines are in, in whatever folder dw runs, and that clone's file when the code is kept already", async () => {
  // Arrange
  const { shop, base } = shared
  const file = 'src/Xlsx/XlsxWriter.php'
  const markedFile = path.join(shop, file)
  const text = `The class [\`XlsxWriter\`](${base}/${file}#L4) takes the rows in [\`write()\`](${base}/${file}#L6).\n`
  const source = (): string | undefined => scratch.index()[`acme/shop@${shared.commit}:${file}`]?.source
  const clones = (): string | undefined => scratch.read('explain/code/clones.tsv')
  // Act: no clone is remembered, then one that lacks the commit
  const reports = [await reportOn(world.empty, text, { markedFile })]
  const noneRemembered = [source(), clones()]
  await scratch.dw('explain', '--clear-code')
  scratch.write('explain/code/clones.tsv', `acme/shop\t${world.shop}\n`)
  reports.push(await reportOn(world.empty, text, { markedFile }))
  const anotherRemembered = [source(), clones()]
  // Act: the code is kept already, from GitHub, for a Note that marked no lines
  await scratch.dw('explain', '--clear-code')
  scratch.onGithub('acme/shop', shared.commit, shop)
  await reportOn(world.empty, text)
  const fromGithub = [source(), clones()]
  await reportOn(world.empty, text, { markedFile })
  // Assert
  expect(reports).toEqual(['', ''])
  expect(noneRemembered).toEqual(['clone', `acme/shop\t${shop}\n`])
  expect(anotherRemembered).toEqual(noneRemembered)
  expect(fromGithub).toEqual(['gh', undefined])
  expect(clones()).toBe(`acme/shop\t${shop}\n`)
  expect(scratch.read('explain/code/worktrees.tsv')).toBe(
    `acme/shop@${shared.commit}\t${shop}\trefs/heads/main\n`,
  )
})

// Value: protects=issue 203: the report is about the text the agent has just written: a page built again and a Note dw wrote
//   itself (dw debug show) are not; a part for the Handout alone has no link to hover
//   fails_when=a rebuild repeats every page's names, or the text of the Handout is read
//   seam=dw explain is the command; `byDw` is what dw debug show gives; no_claim=the text of a Pause (packages/debug)
test('dw explain names what its page leaves plain; a rebuild, a Note of dw debug show and Code previews switched off name nothing', async () => {
  // Arrange
  const { app, base } = shared
  showsPages(scratch, scratch.hud())
  const text = `# Names\n\n[history](${base}/docs/history.md) and \`OrderForm\`.\n\n<!-- handout-only -->\n\nAlso \`XlsxWriter\`.\n\n<!-- /handout-only -->\n`
  const explain = async (...args: string[]): Promise<string> =>
    said((await scratch.start(['explain', ...args], { cwd: app }).done).output)
  const names = `explainer: page 1: 1 name of acme/shop is plain inline code, not a code link. Show the page again (--page 1) with it as a link:
  - [\`OrderForm\`](${base}/src/ui/OrderForm.tsx#L1)
`
  // Act
  const page = await explain(scratch.text(text))
  const rebuilt = await explain('--rebuild')
  const read = [
    await scratch.code(app, text, { mode: 'names', again: 'page again (--page 1)' }),
    await scratch.code(app, text),
    await scratch.code(app, text, { text: 'note', mode: 'names', byDw: true }),
  ]
  scratch.write('settings.json', '{"explain.codePreview": 0}\n')
  scratch.forgetCalls()
  const previewsOff = await explain(scratch.text(text))
  // Assert
  expect(page).toBe(`explainer: page 1 shown (Names; diagrams: 0)\n${names}`)
  expect(rebuilt).not.toContain('plain inline code')
  expect(read).toEqual([names, '', ''])
  expect(previewsOff).toBe('explainer: page 2 shown (Names; diagrams: 0)\n')
  expect(scratch.gitCalls()).toEqual([])
})

/** One of the classes that each declare id() and save(). */
const row = (_: unknown, at: number): string =>
  `class Row${at + 1}\n{\n    public function id()\n    {\n    }\n    public function save()\n    {\n    }\n}\n`

/** acme/app and a clone whose rows.php declares id() and save() a hundred times, and whose uses.php uses them. */
function manyRows(): { app: string; shop: string; text: string } {
  const app = copy(world.app, path.join(scratch.folder, 'rows/app'))
  const shop = copy(world.shop, path.join(scratch.folder, 'rows/shop'))
  const use = '        $order->save($order->id(), $request->user()->name(), $orders->get()); // create\n'
  const head = commit(shop, {
    'src/rows.php': `<?php\n${Array.from({ length: 100 }, row).join('')}`,
    'src/uses.php': `<?php\n${use.repeat(400)}`,
    // A call with a long body, a built file of one line, and a long line of types and equals signs
    'src/body.js': `id(\n${'  a(b) + c,\n'.repeat(60_000)})\n`,
    'src/built.js': `save(${'a'.repeat(1_000_000)}${'(b)'.repeat(100_000)});\n`,
    'src/generated.ts': `const create: ${'A<B>='.repeat(120_000)}1\n`,
    // Lists whose lines are one word that can stand before a declaration
    'src/owners.list': '@name\n'.repeat(3000),
    'src/states.csv': 'open\n'.repeat(6000),
  })
  const text = `[\`uses.php\`](https://github.com/acme/shop/blob/${head}/src/uses.php) asks \`$request->user()\`, reads \`$order->id()\` and \`$order->name()\`, calls \`$orders->get()\`, \`create()\` and \`$order->save()\`.\n`
  return { app, shop, text }
}

// Value: protects=issue 203: the search costs what the repository declares and not what it uses: git gives the lines that
//   declare a name, and dw compiles no pattern again at each of them. It held dw note for 14 s in a repository of 6,000
//   files. And git ends no search with an error at a long body, a long line or a long list of one word (JIT stack limit)
//   fails_when=every line with one of the words comes back, or each row compiles its patterns anew
//   seam=git keeps what git grep gave, and every RegExp that is made is counted; no clock is read
test('the search for plain names reads the lines that declare one, not the 400 that use one, and compiles no pattern for each of them', async () => {
  // Arrange
  const { app, text } = manyRows()
  const found = path.join(scratch.folder, 'found')
  scratch.git(
    `case "$*" in *" grep "*) '${gitProgram()}' "$@" | tee '${found}'; exit "\${PIPESTATUS[0]}" ;; esac`,
  )
  let compiled = 0
  class CountedRegExp extends RegExp {
    constructor(pattern: RegExp | string, flags?: string) {
      super(pattern, flags)
      compiled++
    }
  }
  vi.stubGlobal('RegExp', CountedRegExp)
  // Act
  const report = await reportOn(app, text).finally(() => vi.unstubAllGlobals())
  // Assert
  expect(report)
    .toBe(`note: 2 names of acme/shop are plain inline code, not code links. Show the text again with each as a link:
  - \`$order->id()\`: declared in 100 places
  - \`$order->save()\`: declared in 100 places
`)
  const lines = readFileSync(found, 'utf8').trimEnd().split('\n').length
  expect(lines).toBeGreaterThanOrEqual(200)
  expect(lines).toBeLessThan(300)
  expect(compiled).toBeGreaterThan(0)
  expect(compiled).toBeLessThan(200)
})

// Value: protects=issue 203: the search ends at its own limit, and with the time for code reads when that comes first,
//   whatever part of it is slow; the report goes on, says so in one line, and nothing of the search runs on
//   fails_when=a slow git, or a slow look for the clone, holds the command: the Note is on the screen and the agent waits
//   seam=git answers after 20 s and keeps its process id; the link's code is kept already, so the search alone asks git
test('a search for plain names that takes too long is ended whole, dw note goes on and says that the names were not looked for', async () => {
  // Arrange
  const { app, base } = shared
  const text = `[history](${base}/docs/history.md): \`rows()\` is read.\n`
  const running = path.join(scratch.folder, 'running')
  await reportOn(app, text)
  const heldAt = async (call: string, namesWait: string, budget: string): Promise<unknown[]> => {
    writeFileSync(running, '')
    scratch.git(`case "$*" in *" ${call} "*) echo $$ > '${running}'; exec sleep 20 ;; esac`)
    Object.assign(scratch.env, {
      DW_CODE_NAMES_WAIT: namesWait,
      DW_CODE_BUDGET: budget,
      DW_CODE_GIT_WAIT: '60',
    })
    const report = await reportOn(app, text)
    return [report, await isGone(Number(readFileSync(running, 'utf8')))]
  }
  // Act
  const outcomes = [
    await heldAt('grep', '1', '60'),
    await heldAt('config', '1', '60'),
    await heldAt('grep', '60', '1'),
  ]
  // Assert
  const ended = [NOT_LOOKED_FOR('the time for it was over'), true]
  expect(outcomes).toEqual([ended, ended, ended])
})

// Value: protects=issues 193 and 203: the search ends with the dw that started it: with a prepared step that Stop or a
//   message ends (TERM to its process group, KILL 100 ms later), and with a dw that a TERM to its group ends
//   fails_when=neither signal reaches git, which has a group of its own, and it runs on with nothing that waits for it
//   seam=dw note in a process group of its own; git answers after 20 s; no_claim=the end of the step itself
test('the search for plain names ends with the prepared step or the dw that started it', async () => {
  // Arrange
  const { app, base } = shared
  const running = path.join(scratch.folder, 'running')
  const text = `[history](${base}/docs/history.md): \`rows()\` is read.\n`
  await reportOn(app, text)
  showsNotes(scratch, scratch.hud())
  scratch.git(`case "$*" in *" grep "*) echo $$ > '${running}'; exec sleep 20 ;; esac`)
  // What a waiter hands its prepared step, and the files in which the step looks whether the wait goes on
  const step = { DW_WAIT_OWNER: `${process.pid} dialog-1`, DW_WAIT_GENERATION: 'g1', DW_INBOX_BASE: '0' }
  scratch.write('ask-waiter', `${process.pid} dialog-1\n`)
  scratch.write('bridge/watch.gen', 'g1\n')
  const endedWith = async (env: Record<string, string>, killAfterMs?: number): Promise<boolean> => {
    writeFileSync(running, '')
    const note = scratch.start(['note', scratch.text(text)], {
      ownGroup: true,
      cwd: app,
      env: { ...env, DW_CODE_BUDGET: '60', DW_CODE_GIT_WAIT: '60' },
    })
    const pid = await eventually(() => Number(readFileSync(running, 'utf8')) || undefined, 15_000)
    process.kill(-note.pid, 'SIGTERM')
    if (killAfterMs !== undefined) {
      await new Promise((resolve) => setTimeout(resolve, killAfterMs))
      try {
        process.kill(-note.pid, 'SIGKILL')
      } catch {
        // The group is gone already
      }
    }
    await note.done
    return isGone(pid)
  }
  // Act
  const ended = [await endedWith(step, 100), await endedWith({})]
  // Assert
  expect(ended).toEqual([true, true])
})

// Value: protects=issue 203: each form of a declaration is found, in git's pattern and in JavaScript's: the words before it,
//   a type parameter, a receiver, a method by its access word, a getter, a private and a generator method, a function that
//   is a constant or a property, a method of an extension or an impl block, a constant and a property
//   fails_when=a change of one form, or of a part they share, loses the declarations of a language, or a constant that holds
//   a value counts as a function and gives a wrong link; no_claim=a form not in the table
test('dw note finds a declaration in each of 34 forms, in ten languages', async () => {
  // Arrange: a file for each form, with the name declared on its last line
  const forms: [file: string, written: string, text: string][] = [
    ['abstract.ts', 'OrderShelf', 'export default abstract class OrderShelf {'],
    ['decorated.ts', 'OrderPanel', '@Component({ selector: "panel" }) export class OrderPanel {'],
    ['alias.ts', 'OrderKey', 'export declare type OrderKey = string'],
    ['data.kt', 'OrderRecord', 'internal data class OrderRecord('],
    ['enum.kt', 'OrderPhase', 'enum class OrderPhase {'],
    ['generator.ts', 'fetchAll()', 'export async function* fetchAll('],
    ['parameter.kt', 'firstOf()', 'private inline fun <T : Any> firstOf('],
    ['receiver.go', 'listen()', 'func (s *Server) listen(address string) error {'],
    ['receiver.kt', 'slugify()', 'fun String.slugify(): String'],
    ['crate.rs', 'parse_line()', 'pub(crate) async fn parse_line(text: &str) {'],
    ['self.rb', 'build_all()', '  def self.build_all'],
    ['nested.py', 'load_rows()', '    async def load_rows(self):'],
    ['reference.php', 'cells()', '    protected static function &cells(array $rows)'],
    ['constant.ts', 'debounce()', 'export const debounce = (run: () => void, wait = 1) => run'],
    ['typed.ts', 'compare()', 'const compare: (a: string, b: string) => number = (a, b) => 0'],
    ['wrapped.ts', 'onSave()', '  const onSave = useCallback(() => 1, [])'],
    ['broken.ts', 'onClose()', 'export const onClose = React.useCallback<() => void>('],
    ['store.ts', 'useCart()', 'export const useCart = create<Cart>()((set) => ({'],
    ['props.tsx', 'drawRow()', 'export const drawRow = ({'],
    ['single.ts', 'double()', 'let double = value => value + value'],
    [
      'property.ts',
      'onPress()',
      'class OrderButton {\n  private onPress = async (event: Event): Promise<void> => {',
    ],
    ['access.java', 'readLines()', '  public static List<String> readLines(Path path) {'],
    ['array.cs', 'toRows()', '    protected override string[] toRows(int count)'],
    ['method.ts', 'total()', '  async total<T>(items: T[], pick: (item: T) => number): Promise<number> {'],
    ['getter.ts', 'height()', '  get height(): number {'],
    ['setter.ts', 'width()', '  @Input("width") set width(value: number) {'],
    ['private.ts', 'refresh()', '  #refresh() {'],
    ['walk.ts', 'walk()', '  * walk(tree: Tree) {'],
    ['extension.swift', 'OrderShelf.reset()', 'extension OrderShelf {\n    mutating func reset() {'],
    ['impl.rs', 'OrderShelf::area()', 'impl<T> Shape for OrderShelf {\n    fn area(&self) -> f64 {'],
    ['constant.php', 'OrderCarton::LIMIT', 'class OrderCarton {\n    final public const LIMIT = 5;'],
    ['typed.php', 'OrderCrate::SIZE', 'class OrderCrate {\n    const int SIZE = 5;'],
    ['property.php', 'OrderCase::$label', 'class OrderCase {\n    private readonly ?string $label;'],
    ['static.php', 'OrderTray::$open', 'class OrderTray {\n    public static $open = 1;'],
  ]
  // Values of the same names, which declare no function: a call gives what it gives, also one that takes a function
  const values = `const debounce = getDebounce()
let double = (one + two) * 2
const compare = <Row />
const onSave = useMemo(() => handlers, [handlers])
const onPress = presses.map(press => press.id)
const onClose = store.cache()
const onSave = memo()
const onClose = useSelector(state => state.onClose)
const onSave = startLinks(message => post(message))
const double = getRows<Item>().map<Row>(item => item.id)
const onPress = (() => {
})()
const drawRow = (
  one + two
)
const useCart = jest.spyOn(cart, "useCart")
`
  const app = copy(world.app, path.join(scratch.folder, 'forms/app'))
  const shop = copy(world.shop, path.join(scratch.folder, 'forms/shop'))
  mkdirSync(path.join(shop, 'forms'))
  const files = forms.map(([file, , text]): [string, string] => [`forms/${file}`, `${text}\n`])
  const head = commit(shop, { ...Object.fromEntries(files), 'forms/values.tsx': values })
  const base = `https://github.com/acme/shop/blob/${head}`
  const text = `${forms.map(([, written]) => `\`${written}\``).join(' ')}\n\n[a](${base}/src/a.ts)\n`
  // Act
  const report = await reportOn(app, text)
  // Assert
  const lines = forms.map(
    ([file, written, body]) => `  - [\`${written}\`](${base}/forms/${file}#L${body.split('\n').length})\n`,
  )
  expect(forms).toHaveLength(34)
  expect(report).toBe(
    `note: 34 names of acme/shop are plain inline code, not code links. Show the text again with each as a link:\n${lines.join('')}`,
  )
})

// Value: protects=a page whose names are all links or no names costs no search; fails_when=git is asked for an empty list
test('a text without a plain name asks git for no declaration', async () => {
  // Arrange
  const text = linkPage(`${shared.base}/src/a.ts#L1`)
  // Act
  const report = await reportOn(shared.app, `${text}\`--force\` and \`true\`\n`)
  // Assert
  expect(report).toBe('')
  expect(scratch.gitCalls('grep')).toEqual([])
})
