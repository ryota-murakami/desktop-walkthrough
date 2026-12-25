import { expect, test } from 'vitest'

import { ROOT } from './lib/root.ts'
import { checkHudCases, SUITES } from './static/hudCases.ts'
import { copyOfScripts, type Files, runIn, stepOfCheck, tree, write } from './testing/tree.ts'

/** The five suites with one case each. */
const FIRST: Files = Object.fromEntries(
  SUITES.map((suite) => [
    `hud-tests/${suite}/A.swift`,
    ['// Value: protects=the first case', 'report.test("W1", "the first case of the suite") { _ in }'],
  ]),
)

// Value: protects=issue 266: scripts/hud-cases knows the cases of the HUD's suites as the program reports them: a call of
//   report.test or report.record, with its id on the next line too, and an entry of a table of ids (the captures); no id in
//   a comment, in a string of any kind, or of another call; and of each its title, its line and what it protects, also when
//   the comments of several cases stand in a row and name them (// W13. Value:)
//   fails_when=an agent that looks for a test of a behavior does not find it, or --free gives an id that is taken
//   no_claim=that the program runs the case
test("scripts/hud-cases reads the ids, titles, lines and comments of the HUD's cases, finds one by its id or its words, and gives a free id", () => {
  // Arrange
  const root = copyOfScripts({
    ...FIRST,
    'hud-tests/acting/B.swift': `private let pixelTests: [(id: String, name: String)] = [
    ("R0", "a capture of the check's own window"),
]
// report.test("W7", "a case that is commented out") { _ in }
/* report.test("W8", "in a block /* in a block */ too") { _ in } */
let url = "https://example.invalid"; report.test("W2", "behind a string with two slashes") { _ in }
// Value: protects=issue 66: the liquid GLASS stays
//   where it was;
//   no_claim=none
report.test(
    "W12", "an id on the line after its call"
) { expect in
    expect.equal("L12", "L13", "ids of no case")
}
let samples = [#"report.test("W21", "in a raw string")"#, """
report.test("W22", "in a string of several lines")
"""]
// W13. Value: protects=a comment that names its case;
//   no_claim=none
// W2. Value: protects=another one that does
let late = "a title that says \\"two calls share it\\""
if gone { report.notChecked("W13", late) }
report.record("W13", late, expectation)
`,
  })
  const cases = (...args: string[]): string => {
    const { status, stdout, stderr } = runIn('/', `${root}/scripts/hud-cases`, args)
    return `${stdout}${stderr.split('\n')[0]}exit ${status}`
  }
  // Act and assert
  expect(cases()).toBe(
    [
      'unit/W1\tthe first case of the suite\thud-tests/unit/A.swift:2',
      'acting/W1\tthe first case of the suite\thud-tests/acting/A.swift:2',
      "acting/R0\ta capture of the check's own window\thud-tests/acting/B.swift:2",
      'acting/W2\tbehind a string with two slashes\thud-tests/acting/B.swift:6',
      'acting/W12\tan id on the line after its call\thud-tests/acting/B.swift:11',
      'acting/W13\ta title that says "two calls share it"\thud-tests/acting/B.swift:23',
      'preview/W1\tthe first case of the suite\thud-tests/preview/A.swift:2',
      'preview-pointer/W1\tthe first case of the suite\thud-tests/preview-pointer/A.swift:2',
      'mirror-pointer/W1\tthe first case of the suite\thud-tests/mirror-pointer/A.swift:2',
      'exit 0',
    ].join('\n'),
  )
  expect(cases('W12')).toBe(
    'acting/W12  an id on the line after its call\nhud-tests/acting/B.swift:11\nValue: protects=issue 66: the liquid GLASS stays\n  where it was;\n  no_claim=none\nexit 0',
  )
  expect(cases('W1').match(/^Value: protects=the first case$/gm)).toHaveLength(5)
  expect(cases('preview/W1')).toBe(
    'preview/W1  the first case of the suite\nhud-tests/preview/A.swift:2\nValue: protects=the first case\nexit 0',
  )
  expect(cases('--grep', 'liquid', 'glass')).toMatch(/^acting\/W12\t[^\n]*\nexit 0$/)
  expect(cases('--grep', 'says "two')).toMatch(/^acting\/W13\t[^\n]*\nexit 0$/)
  expect(cases('W13')).toMatch(/\nValue: protects=a comment that names its case;\n {2}no_claim=none\nexit 0$/)
  expect(cases('W2')).toMatch(/\nValue: protects=another one that does\nexit 0$/)
  expect(cases('--free', 'W', 'acting')).toBe('W14\nexit 0')
  expect(cases('--free', 'R', 'acting')).toBe('R1\nexit 0')
  expect(cases('--free', 'V', 'unit')).toBe('V1\nexit 0')
  expect(cases('W99')).toBe('hud-cases: no case W99exit 1')
  expect(cases('--grep', 'nowhere')).toBe('exit 1')
  expect(cases('nonsense')).toBe('hud-cases: unknown argument: nonsenseexit 2')
})

/** The problems and the notes of the check. */
function said(root: string): [string[], string[]] {
  const notes: string[] = []
  return [checkHudCases(root, (line) => notes.push(line)), notes]
}

// Value: protects=issue 66 and issue 266: an id that stands twice in a suite, in another file too, a case without a title and
//   a suite in which no case is read fail, each with its place; one id in two suites, a step of the set-up at each place
//   where it can fail, and a case without a comment pass
//   fails_when=two branches give one number to two tests, and an incident names the wrong one; or a renamed folder passes
//   because nothing is read there; no_claim=what a title says
test('scripts/check names an id that stands twice in a suite, a case without a title and a suite without a case, and passes the tests as they are', () => {
  // Arrange
  const files: Files = {
    ...FIRST,
    'hud-tests/acting/B.swift': [
      'report.record("W1", "another case", expectation)',
      'report.test("W3", "") { _ in }',
      'report.test("W4", title(of: 4)) { _ in }',
      'report.record("S1", "a step", a)',
      'report.record("S1", "a step", b)',
      'report.test(#"W5"#, "a raw id") { _ in }',
      '    (#"R8"#, "a capture"),',
      '    (#"https://example.invalid"#, true),',
    ],
    'hud-tests/preview/A.swift': '',
  }
  const fine = tree(FIRST)
  write(fine, { 'hud-tests/acting/B.swift': ['    ("R0", "a capture"),'] })
  // Act and assert
  expect(said(tree(files))).toEqual([
    [
      'hud-tests/acting/B.swift:6: write the id and the title in plain strings: a raw one is not read',
      'hud-tests/acting/B.swift:7: write the id and the title in plain strings: a raw one is not read',
      'hud-tests/acting/B.swift:1: W1 is the id of the case at hud-tests/acting/A.swift:2 too: scripts/hud-cases --free gives a new one',
      'hud-tests/acting/B.swift:2: W3 has no title: say what a user sees, in the string behind the id',
      'hud-tests/acting/B.swift:3: W4 has no title: say what a user sees, in the string behind the id',
      'hud-tests/preview/: no case read (no string id opens a call or a tuple)',
    ],
    ['9 cases, 3 without a // Value: comment: acting/W1 acting/W3 acting/W4'],
  ])
  expect(said(fine)).toEqual([[], ['6 cases, 1 without a // Value: comment: acting/R0']])
  expect(said(ROOT)).toEqual([[], [expect.stringMatching(/^\d+ cases, /)]])
  expect(stepOfCheck('HUD test cases: no id twice in a suite, and a title for each')).toBe(checkHudCases)
})
