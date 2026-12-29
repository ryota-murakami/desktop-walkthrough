import { readFileSync } from 'node:fs'
import path from 'node:path'

import { expect, test } from 'vitest'

import { filterMarkdown } from '../explain/filter.ts'
import { dialogOf, dialogWalkthrough } from './testing.ts'
import { valuesProblems } from './values.ts'

/** One row of the table that packages/codepreview asks explainer/page.html too. */
interface ValuesPage {
  name: string
  page: string[]
  /** What the HUD reads of it, when an audience marker leaves something out */
  shown?: string[]
  /** What the page reports */
  problems: string[]
  /** Why `dw` lets it pass though the page reports a problem */
  dw?: string
}

const PAGES = JSON.parse(
  readFileSync(path.join(import.meta.dirname, '../../../../fixtures/values-blocks/pages.json'), 'utf8'),
) as ValuesPage[]

// Value: protects=issue 80: dw judges a prepared page as the page itself does, and never refuses one that shows right
//   fails_when=dw counts rows, ends a fence or finds the code block before a values block in another way
//   no_claim=what dw does not read: the page may still report it at 次へ
test("a prepared page is refused before its Dialog for the faults of its values blocks at column 0, in the page's own words, and never without one", () => {
  // Act
  const judged = PAGES.map(({ name, page }) => {
    const shown = filterMarkdown(`${page.join('\n')}\n`, 'hud').text
    return [name, shown, valuesProblems(shown)]
  })
  // Assert
  expect(PAGES).toHaveLength(32)
  expect(judged).toEqual(
    PAGES.map(({ name, page, shown = page, problems, dw }) => [
      name,
      `${shown.join('\n')}\n`,
      dw === undefined ? problems : [],
    ]),
  )
})

const values = (...lines: string[]): string[] => ['```values', ...lines, '```']
const FIVE_HUNDRED = Array.from({ length: 500 }, () => '1: a')
const LINK = '@ https://github.com/acme/shop/blob/main/src/cart/total.ts'

// Value: protects=issue 80: the page takes 500 values, and dw counts them as it does
//   fails_when=dw leaves out those of a code link, or counts those of a block that the page drops
//   no_claim=the page's own count (values.spec.ts of packages/codepreview)
test('a prepared page with more than 500 values is refused before its Dialog, said once, and one with 500 is not', () => {
  // Arrange: the page drops the values of a block that stands after no code block, or that has a wrong link
  const full = [
    ...values('source: run', '1: a'),
    '```ts',
    'one row',
    '```',
    ...values('source: run', ...FIVE_HUNDRED),
  ]
  const tooMany = [...full, ...values('source: run', '1: a', '9: b'), ...values('source: run', '1: a')]
  const links = [
    ...values('@ src/total.ts', 'source: run', '1: a'),
    ...values(LINK, 'source: run', ...FIVE_HUNDRED),
  ]
  const tooManyLinks = [...links, ...values(LINK, 'source: run', '2: b')]
  // Act
  const problems = [full, tooMany, links, tooManyLinks].map((page) => valuesProblems(page.join('\n')))
  // Assert: rows past the end of the code block, in values that are dropped, are not said
  const wrongLink = 'values: "@ src/total.ts" is not a GitHub blob URL'
  expect(problems).toEqual([
    ['values: no code block before it'],
    ['values: no code block before it', 'values: more than 500 entries'],
    [wrongLink],
    [wrongLink, 'values: more than 500 entries'],
  ])
})

const FAULT = `dw wait-user: the page of --then explain would show with 1 problem(s):
  - values: no code block before it
Fix: correct the page, then run the command again. A values block stands right after its code block, and its rows count from 1 in that block; for a code link it starts with "@ <GitHub blob URL>".
`

// Value: protects=issue 80: a page is judged whatever its file is called
//   fails_when=the name goes to a program as a word: the Dialog opens for a wrong page, or dw waits for input
test('a prepared page whose file name reads like a variable of awk or an option of cat is judged before its Dialog', async () => {
  // Arrange
  const { scratch } = dialogWalkthrough()
  for (const name of ['total=2.md', '-n']) {
    scratch.writeAt(path.join(scratch.folder, name), '# 合計\n\n```values\nsource: run\n1: total = 1\n```\n')
  }
  // Act
  const variable = await scratch.dw('wait-user', '--next', '--then', 'explain', 'total=2.md')
  const option = await scratch.dw('wait-user', '--next', '--then', 'explain', '-n')
  // Assert
  expect([variable.status, variable.output]).toEqual([2, FAULT])
  expect([option.status, option.output]).toEqual([2, FAULT])
  expect(dialogOf(scratch)).toBeUndefined()
})

// Value: protects=issue 80: a page that dw explain would refuse at 次へ opens no Dialog
//   fails_when=the check lets it pass, and the user waits before an old page; no_claim=which markers are wrong
test('a prepared page with an audience marker that has no partner is refused before its Dialog', async () => {
  // Arrange
  const { scratch } = dialogWalkthrough()
  const page = scratch.writeAt(
    path.join(scratch.folder, 'page.md'),
    '# 合計\n\n<!-- hud-only -->\n右の画面です。\n',
  )
  // Act
  const { status, output } = await scratch.dw('wait-user', '--next', '--then', 'explain', page)
  // Assert
  expect([status, output]).toEqual([
    2,
    'dw: the page of --then explain:3: <!-- hud-only --> is never closed\nFix: correct the audience markers, then run the command again.\n',
  ])
  expect(dialogOf(scratch)).toBeUndefined()
})
