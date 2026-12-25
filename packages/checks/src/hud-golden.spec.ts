import { cpSync, existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'

import { expect, test } from 'vitest'

import { ROOT } from './lib/root.ts'
import { type Outcome, runIn, tree } from './testing/tree.ts'

const FIXTURES = path.join(ROOT, 'fixtures/hud-golden')

/** A copy of the fixtures to capture into. */
function goldenCopy(): string {
  const golden = path.join(tree(), 'golden')
  cpSync(FIXTURES, golden, { recursive: true })
  return golden
}

const capture = (golden: string, env: Record<string, string> = {}): Outcome =>
  runIn(ROOT, path.join(ROOT, 'scripts/hud-golden'), ['capture'], { DW_GOLDEN_DIR: golden, ...env })

/** The pages of a baseline by their names. */
const pagesOf = (golden: string): Record<string, string> =>
  Object.fromEntries(
    readdirSync(path.join(golden, 'baseline/pages'))
      .toSorted()
      .map((name) => [name, readFileSync(path.join(golden, 'baseline/pages', name), 'utf8')]),
  )

/** The line of data in each page: its number, title, section and Markdown. */
const dataOf = (golden: string): Record<string, string | undefined> =>
  Object.fromEntries(
    Object.entries(pagesOf(golden)).map(([name, html]) => [name, /^\{"n":.*$/m.exec(html)?.[0]]),
  )

// Value: protects=the baseline holds the pages as dw builds them. The committed one was built before the Handout work: its
//   template differs on purpose, the data of each page does not
//   fails_when=a page is missing or stale, or its number, title, section or Markdown differ
test('capture rebuilds every fixture page, each with the data the committed baseline carries', () => {
  // Arrange: only a capture that writes every page brings the data back
  const golden = goldenCopy()
  for (const name of Object.keys(pagesOf(golden))) {
    writeFileSync(path.join(golden, 'baseline/pages', name), 'stale\n')
  }
  // Act
  const { status, stdout } = capture(golden)
  // Assert
  expect(status).toBe(0)
  expect(stdout).toBe(`hud-golden: 3 page(s) built into ${golden}/baseline/pages\n`)
  expect(dataOf(golden)).toEqual(dataOf(FIXTURES))
  expect(Object.keys(dataOf(golden))).toEqual(['001.html', '002.html', '003.html'])
})

// Value: protects=the walkthrough of whoever captures
//   fails_when=the build of a page makes the folders of dw as a command of dw does
test('capture makes no folder in the state or config folder of whoever runs it', () => {
  // Arrange: two that do not exist yet
  const golden = goldenCopy()
  const [state, config] = [path.join(golden, '../state'), path.join(golden, '../config')]
  // Act
  const { status } = capture(golden, { DW_HOME: state, DW_CONFIG: config })
  // Assert
  expect(status).toBe(0)
  expect([existsSync(state), existsSync(config)]).toEqual([false, false])
})

// Value: protects=the baseline is of this checkout: a shell of a walkthrough or of a test names another plugin folder
//   fails_when=its template is taken from there
test("capture takes this tree's page.html, whatever plugin folder the environment names", () => {
  // Arrange
  const golden = goldenCopy()
  const plugin = tree({ 'explainer/page.html': 'another template\n<!--DW_DATA-->\n' })
  // Act
  const outcomes = ['SKILL_DIR', 'DW_SKILL_DIR'].map((name) => {
    const { status } = capture(golden, { [name]: plugin })
    return [status, Object.values(pagesOf(golden)).some((html) => html.includes('another template'))]
  })
  // Assert
  expect(outcomes).toEqual([
    [0, false],
    [0, false],
  ])
})

// Value: protects=the baseline is of one capture
//   fails_when=the pages that could be built take the place of the earlier ones
test('a fixture page that cannot be built fails capture and leaves the baseline as it was', () => {
  // Arrange
  const golden = goldenCopy()
  const page = path.join(golden, 'record/pages/01-書き出しの流れ.md')
  writeFileSync(page, `${readFileSync(page, 'utf8')}\n<!-- hud-only -->\n閉じ忘れ\n`)
  // Act
  const { status, stderr } = capture(golden)
  // Assert
  expect(status).toBe(1)
  expect(stderr).toContain('01-書き出しの流れ.md:16: <!-- hud-only --> is never closed')
  expect(pagesOf(golden)).toEqual(pagesOf(FIXTURES))
})

// Value: protects=a volume that fills up while the baseline is written
//   fails_when=pages that were cut short take the baseline's place, or a folder stays beside it
//   seam=a limit on the size of a file (ulimit -f), which cuts a write short as a full volume does
test('a baseline copied short fails capture, leaves the earlier one as it was and nothing staged beside it', () => {
  // Arrange
  const golden = goldenCopy()
  // Act
  const { status, stderr } = runIn(
    ROOT,
    '/bin/bash',
    ['-c', 'ulimit -f 8; exec scripts/hud-golden capture'],
    {
      DW_GOLDEN_DIR: golden,
    },
  )
  // Assert
  expect(status).toBe(1)
  expect(stderr).toContain(`hud-golden: no baseline was written: ${golden}/baseline is as it was\n`)
  expect(pagesOf(golden)).toEqual(pagesOf(FIXTURES))
  expect(readdirSync(golden).filter((name) => name.startsWith('baseline'))).toEqual(['baseline'])
})

// Value: protects=a mistyped word never writes the baseline
//   fails_when=anything but capture captures; no_claim=the text of -h
test('scripts/hud-golden prints its usage on -h (exit 0) and on an unknown argument (exit 2) when called by a relative path from another folder', () => {
  // Arrange
  const golden = goldenCopy()
  const program = path.relative(golden, path.join(ROOT, 'scripts/hud-golden'))
  const env = { DW_GOLDEN_DIR: golden }
  // Act
  const wrong = runIn(golden, program, ['captrue'], env)
  const none = runIn(golden, program, [], env)
  const help = runIn(golden, program, ['-h'], env)
  // Assert
  expect([wrong.status, none.status, help.status]).toEqual([2, 2, 0])
  expect(wrong.stderr).toMatch(/^hud-golden: unknown argument: captrue \(it takes capture and -h\)\n/)
  expect([wrong.stdout, help.stderr]).toEqual(['', ''])
  expect(wrong.stderr).toContain('\nUsage: scripts/hud-golden capture')
  expect(help.stdout).toMatch(/^hud-golden — the HUD Explainer's regression baseline/)
  expect(pagesOf(golden)).toEqual(pagesOf(FIXTURES))
})
