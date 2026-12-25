// What explainer/page.html reports of the ```values blocks of whole pages, with the marked that dw vendors
// @vitest-environment jsdom
import { afterEach, describe, expect, test } from 'vitest'

import { mountExplainerPage, unmountExplainerPage } from './explainerPage'
import { marked, vendoredMarkedDigest } from './marked'
import { DW_LIBRARIES, VALUES_PAGES_FIXTURE, readText } from './pages'

/** One row of fixtures/values-blocks/pages.json, which the tests of packages/dw ask `dw` too. */
type ValuesPage = {
  name: string
  /** The Markdown the agent writes, line by line. */
  page: string[]
  /** What `dw` hands to the page when that is another text (audience markers, Windows line ends). */
  shown?: string[]
  /** The problems the page reports, in order. */
  problems: string[]
  /** Given where `dw` does not read the page that far and opens the card. */
  dw?: 'lets it pass'
}

const pages = JSON.parse(readText(VALUES_PAGES_FIXTURE)) as ValuesPage[]

afterEach(() => {
  unmountExplainerPage()
})

/** The problems the page reports to the HUD once it has rendered. */
async function problemsOf(markdown: string): Promise<string[]> {
  const page = mountExplainerPage(marked.parse(markdown, { gfm: true }))
  await page.finishDiagrams()
  const report = page.posted.find(
    (message): message is { type: 'rendered'; errors: string[] } =>
      (message as { type?: string }).type === 'rendered',
  )
  if (report === undefined) throw new Error('the page reported nothing')
  return report.errors
}

// Value: protects=issue 80: dw refuses a prepared page for the faults of its values blocks that the page itself would
// report, in the page's words, so the two judge every page of one table alike (packages/dw asks dw the same rows);
// fails_when=page.html counts rows, finds the code block before a values block, or words a problem in another way than
// the table says, so that dw's check (valuesProblems) refuses a right page or lets a wrong one open its card;
// why_new=values.spec.ts builds its blocks by hand, with no Markdown, no list and no fence of another length;
// no_claim=that WebKit builds the elements jsdom builds, and highlight.js (left out: it changes no row)
describe('the problems a page reports of its values blocks', () => {
  test.each(pages)('$name', async ({ page, shown, problems }) => {
    // Arrange
    const markdown = `${(shown ?? page).join('\n')}\n`

    // Act
    const reported = await problemsOf(markdown)

    // Assert
    expect(reported).toEqual(problems)
  })
})

// Value: protects=the rows above are read by the marked that dw vendors, byte for byte; fails_when=dw's pin moves to
// another release and the devDependency stays (or the other way round); no_claim=the copy in a state folder
test('marked is the file dw pins in its LIBRARIES table', () => {
  // Arrange
  const pin =
    /name: 'marked\.js',\s*url: '[^']*\/marked@([0-9.]+)\/lib\/marked\.umd\.js',\s*sha256: '([0-9a-f]{64})'/.exec(
      readText(DW_LIBRARIES),
    )

  // Act
  const digest = vendoredMarkedDigest()

  // Assert
  expect(pin?.[1]).toBe('18.1.3')
  expect(digest).toBe(pin?.[2])
})
