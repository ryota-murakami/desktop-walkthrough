import { chmodSync } from 'node:fs'
import path from 'node:path'

import { expect, test } from 'vitest'

import { ROOT } from '../lib/root.ts'
import { stepOfCheck, tree } from '../testing/tree.ts'
import { pitfallsHeldBy } from './heldBy.ts'

const HINT =
  'name in the Held by cell of each row the check that fails when its incident comes back, or none: and why no check can'

/** A table whose rows are each a name and its Held by cell. */
function table(heading: string, rows: readonly (readonly [name: string, cell: string])[]): string[] {
  return [
    `## ${heading}`,
    '',
    '| What happened | Cause | Rule | Held by |',
    '| --- | --- | --- | --- |',
    ...rows.map(([name, cell]) => `| ${name} | c | r | ${cell} |`),
  ]
}

/** A tree with a check of each kind. */
const CHECKS = {
  'hud-tests/unit/A.swift': 'report.test("U318", "a rule") { _ in }\n',
  'hud-tests/preview-pointer/A.swift': 'report.record("P14", "a click", expectation)\n',
  'scripts/dw-check': [
    'pass "dw front brings a window on this desktop to the front"',
    'if true; then pass "dw say keeps $length characters (exit ${code})"; fi',
  ],
  'scripts/handout-check': ['pass "the run ends $seconds s after dw"'],
  'hooks/a.test.ts': ["test('a tool call leaves status.txt', () => {})"],
  'packages/dw/src/say.spec.ts': ["it('dw say puts the line on the status bar', () => {})"],
  'fixtures/skill-evals/tasks.json': '[{"id": "long-wait"}]\n',
}

/** The Held by check over the tree with these tables. */
const heldBy = (files: Record<string, string | readonly string[]>, ...tables: string[][]): string[] =>
  pitfallsHeldBy(tree({ ...files, 'references/p.md': tables.flat() }), 'references/p.md')

// Value: protects=issue 84: a row that does not name what holds it fails, with its row: an empty Held by cell, one still
//   pending, a name that is no check. A row that names real checks of each kind (a sentence with a variable among them), or
//   says why none can, passes
//   fails_when=an empty or pending cell passes, a name is looked up nowhere, or a "\|" ends the cell
//   no_claim=that a check named for a row fails when its incident comes back (shown once for each when it was written)
test("scripts/check's Held by check passes rows that name real checks and fails an empty cell, a pending one and a name no check has, each with its row", () => {
  // Arrange
  const held = table('Held', [
    ['A modifier stayed set', 'U318; P14; dw-check: "dw say keeps 71 characters (exit 0)"'],
    [
      '`git show \\| cmp`',
      'dw-check: "dw front brings a window on this desktop to the front"; skill-eval: long-wait; handout-check: "the run ends 6 s after dw"',
    ],
    ['The bar', 'spec: "a tool call leaves status.txt"; spec: "dw say puts the line on the status bar"'],
    ['A label was cut', 'none: dw writes no label, so no check of dw can see it'],
  ])
  const unknown = table('Unknown', [
    [
      'A row with a lost name',
      'U318; W99999; dw-check: "no case passes with this"; handout-check: "dw front brings a window on this desktop to the front"; spec: "no test has this title"; skill-eval: no-such-question; nonsense',
    ],
  ])
  const row = 'references/p.md, "Unknown", the row "A row with a lost name"'
  // Act and assert
  expect(heldBy(CHECKS, held)).toEqual([])
  expect(heldBy(CHECKS, table('Empty', [['A row that names nothing', '']]))).toEqual([
    'references/p.md, "Empty", the row "A row that names nothing": its Held by cell is empty',
    HINT,
  ])
  expect(heldBy(CHECKS, unknown)).toEqual([
    `${row}: no case of hud-tests/ has the id W99999`,
    `${row}: no pass line of scripts/dw-check prints "no case passes with this"`,
    `${row}: no pass line of scripts/handout-check prints "dw front brings a window on this desktop to the front"`,
    `${row}: no test of hooks/ or packages/ has the title "no test has this title"`,
    `${row}: fixtures/skill-evals/tasks.json has no question no-such-question`,
    `${row}: "nonsense" names no check: a test id, dw-check: or handout-check: "<pass sentence>", spec: "<test title>", skill-eval: <id>, or none: <why>`,
    HINT,
  ])
  expect(heldBy(CHECKS, table('Pending', [['A row still waiting', 'pending: (a)']]))).toEqual([
    'references/p.md, "Pending", the row "A row still waiting": its Held by cell is still pending: (a)',
    HINT,
  ])
})

// Value: protects=pull request 312's review: tables that nobody could read are no pass
//   fails_when=references/incidents.md loses its rights, or its tables, and the step ends green with no row looked at
//   why_new=the step took a file it could not read for an empty one
test('scripts/check names tables of incidents that it cannot read, and a file without a row', () => {
  // Arrange
  const root = tree({ ...CHECKS, 'references/p.md': table('Held', [['The bar', 'U318']]) })
  chmodSync(path.join(root, 'references/p.md'), 0o000)
  // Act and assert
  expect(() => pitfallsHeldBy(root, 'references/p.md')).toThrow('references/p.md: cannot be read')
  expect(() => pitfallsHeldBy(root, 'references/q.md')).toThrow('references/q.md is missing')
  expect(heldBy(CHECKS, ['# Incidents', '', 'None yet.'])).toEqual([
    'references/p.md: no table with a Held by column: no row was read',
  ])
})

// Value: protects=issue 84: only a test that runs holds a row, and no table is passed over
//   fails_when=a test is switched off and the row it held goes on passing, a sentence is taken from a fixture's text, or the
//   rows of a table without outer pipes or without the column are never looked at
//   no_claim=a test switched off in another way (an early return, a describe.skip)
test("scripts/check's Held by check takes no skipped or commented-out test and no fixture or heredoc line of dw-check for a check, and says a table it cannot read", () => {
  // Arrange
  const checks = {
    // A pass in command position is a case; one inside quotes, in the body of a here-document or in a comment is not
    'scripts/handout-check': [
      'if true; then pass "a case of the Handout"; fi',
      '  # then pass "a retired case"',
    ],
    'scripts/dw-check': [
      'pass "a real case"',
      `printf 'pass "a fixture line"\\n' > elsewhere`,
      "cat > elsewhere <<'INNER'",
      'pass "a line of a heredoc"',
      'INNER',
    ],
    'hooks/a.test.ts': [
      "test('a test that runs', () => {})",
      "test.skip('a test that is skipped', () => {})",
      "// test('a test that is commented out', () => {})",
      "test('a title with // in it', () => {})",
      "write('sample.ts', `",
      "test('a test in a text', () => {})`)",
    ],
  }
  const rows = table('With pipes', [
    ['runs', 'spec: "a test that runs"'],
    ['slashes', 'spec: "a title with // in it"'],
    ['skipped', 'spec: "a test that is skipped"'],
    ['commented', 'spec: "a test that is commented out"'],
    ['text', 'spec: "a test in a text"'],
    ['real', 'dw-check: "a real case"'],
    ['fixture', 'dw-check: "a fixture line"'],
    ['heredoc', 'dw-check: "a line of a heredoc"'],
    ['handout', 'handout-check: "a case of the Handout"'],
    ['retired', 'handout-check: "a retired case"'],
  ])
  const bare = [
    '',
    '## Without outer pipes',
    '',
    'What happened | Cause | Rule | Held by',
    '--- | --- | --- | ---',
    'bare | c | r | spec: "a test that does not exist"',
  ]
  const without = ['', '## Without the column', '', '| What happened |', '| --- |', '| a row |']
  // Act and assert
  expect(heldBy(checks, rows, bare, without)).toEqual([
    'references/p.md, "With pipes", the row "skipped": no test of hooks/ or packages/ has the title "a test that is skipped"',
    'references/p.md, "With pipes", the row "commented": no test of hooks/ or packages/ has the title "a test that is commented out"',
    'references/p.md, "With pipes", the row "text": no test of hooks/ or packages/ has the title "a test in a text"',
    'references/p.md, "With pipes", the row "fixture": no pass line of scripts/dw-check prints "a fixture line"',
    'references/p.md, "With pipes", the row "heredoc": no pass line of scripts/dw-check prints "a line of a heredoc"',
    'references/p.md, "With pipes", the row "retired": no pass line of scripts/handout-check prints "a retired case"',
    'references/p.md, "Without outer pipes": a table without | at both ends of its rows is not read: write its rows with them',
    'references/p.md, "Without the column": the table has no Held by column',
    HINT,
  ])
})

// Value: protects=issue 84: a row can name a test whose title, or a case whose sentence, has a quote in it: the cell writes
//   the quote as \" and the check reads it as the title and the sentence are printed
//   fails_when=the backslash stays in the name the check looks up; or the name loses its first letter, as under perl 5.34
//   (issue 117); no_claim=a backslash before a character other than a quote or a backslash
test("scripts/check's Held by check reads a quote written with a backslash in a cell as the quote of a test's title and of a pass sentence", () => {
  // Arrange
  const checks = {
    'scripts/dw-check': [String.raw`pass "a case that says \"no\""`],
    'hooks/a.test.ts': [`test('a title that says "no"', () => {})`],
  }
  const rows = table('Quotes', [
    ['a quoted title', String.raw`spec: "a title that says \"no\""`],
    ['a quoted sentence', String.raw`dw-check: "a case that says \"no\""`],
    ['another title', String.raw`spec: "a title that says \"yes\""`],
  ])
  // Act and assert
  expect(heldBy(checks, rows)).toEqual([
    'references/p.md, "Quotes", the row "another title": no test of hooks/ or packages/ has the title "a title that says "yes""',
    HINT,
  ])
})

// Value: protects=issue 309: the cases of scripts/dw-check are tests now, and a sentence with a variable is the title of a
//   test.each: %s and the like, $name and ${…} stand for any text, as a variable in a pass line does
//   fails_when=a row that names one of the printed titles fails; or a title that is a variable and nothing else holds every
//   row, whatever it names
//   why_new=no test had such a title while the cases were bash
test("scripts/check's Held by check reads the titles of test.each, takes a variable in one for any text, and takes no title that is a variable alone", () => {
  // Arrange
  const checks = {
    'packages/dw/src/say.spec.ts': [
      "test.each(['1,2,3', '1,2,bad'])(",
      "  'dw say --near refuses %s before changing the line',",
      '  async (rectangle) => {},',
      ')',
      'it.each<[number, string]>([',
      "  [70, ')'],",
      "])('dw say keeps %i characters of 100%%', () => {})",
      "test.each([{ name: 'a' }])('$name: the file $file.path is read', () => {})",
      'test.each`a | b',
      "${1} | ${')'}`('a table of $a', () => {})",
      "for (const word of ['x']) test(`dw refuses ${word} here`, () => {})",
      "test.each(cases)('%s', () => {})",
      "test.each(cases)('$name', () => {})",
      "test.each(cases)('%s: %s', () => {})",
      "test.skip.each(cases)('a skipped %s', () => {})",
      "test('costs $total', () => {})",
    ],
  }
  const rows = table('Each', [
    ['a printed title', 'spec: "dw say --near refuses 1,2,3 before changing the line"'],
    ['a number', 'spec: "dw say keeps 71 characters of 100%"'],
    ['a name', 'spec: "a last line: the file src/a.ts is read"'],
    ['a table', 'spec: "a table of 1"'],
    ['a template', 'spec: "dw refuses -5 here"'],
    ['no each', 'spec: "costs $total"'],
    ['another sentence', 'spec: "dw say --near takes 1,2,3 before changing the line"'],
    ['nothing named', 'spec: "no test has this: title"'],
    ['switched off', 'spec: "a skipped case"'],
    ['no variable', 'spec: "costs 5"'],
  ])
  // Act and assert
  expect(heldBy(checks, rows)).toEqual([
    'references/p.md, "Each", the row "another sentence": no test of hooks/ or packages/ has the title "dw say --near takes 1,2,3 before changing the line"',
    'references/p.md, "Each", the row "nothing named": no test of hooks/ or packages/ has the title "no test has this: title"',
    'references/p.md, "Each", the row "switched off": no test of hooks/ or packages/ has the title "a skipped case"',
    'references/p.md, "Each", the row "no variable": no test of hooks/ or packages/ has the title "costs 5"',
    HINT,
  ])
})

// Value: protects=issue 101: the rows the plugin holds by itself stand in references/incidents.md, and every row of both
//   files names a check that exists
//   fails_when=scripts/check runs the step on one of the two files only
//   no_claim=that a row stands in the right one of the two files
test('every row of references/pitfalls.md and of references/incidents.md names a check that exists, and scripts/check runs the step on both', () => {
  // Act and assert
  for (const file of ['references/pitfalls.md', 'references/incidents.md']) {
    const step = stepOfCheck(`${file}: every row names the check that holds it`)
    expect(step?.(ROOT, () => {})).toEqual([])
    // The step reads this file, and not the other one
    const broken = tree({ [file]: table('Empty', [['A row', '']]) })
    expect(step?.(broken, () => {})).toHaveLength(2)
  }
})
