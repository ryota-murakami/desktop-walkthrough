import { filesIn, lineAt, readIn } from '../lib/files.ts'

/** The suites of hud-tests/. */
export const SUITES = ['unit', 'acting', 'preview', 'preview-pointer', 'mirror-pointer'] as const

export type Suite = (typeof SUITES)[number]

/** A test case of the HUD. */
export interface HudCase {
  suite: Suite
  id: string
  /** Undefined when it is no plain string. */
  title: string | undefined
  file: string
  line: number
  /** Its `// Value:` comment, without the slashes; '' without one. */
  value: string
}

export interface HudCases {
  /** In the order of the suites, the files and the lines. */
  cases: HudCase[]
  /** The places of the calls whose id no reader of plain strings finds: `report.test(#"W5"#, …)`. */
  unread: string[]
}

/**
 * Reads the test cases of the HUD out of hud-tests/.
 *
 * A case is a string id that opens a `report.test` or `report.record` call, also on the line after it, or a tuple that opens
 * a line, as in the table of the captures (`("R0", "…")`). An id-shaped string that opens any other call is none. Called by
 * scripts/hud-cases, and by the check of the Held by cells, which looks ids up here.
 */
export function readHudCases(root: string): HudCases {
  const all: HudCases = { cases: [], unread: [] }
  for (const suite of SUITES) {
    for (const file of filesIn(root, `hud-tests/${suite}`, '.swift')) {
      readSuiteFile(suite, file, readIn(root, file) ?? '', all)
    }
  }
  return all
}

function readSuiteFile(suite: Suite, file: string, code: string, all: HudCases): void {
  const bare = withoutComments(code)
  // A call whose first argument was blanked out: an id in a raw string is none that this can read. A tuple is a case only
  // when an id stands there: a row of other data may open with any raw string
  for (const match of bare.matchAll(/(\breport\.(?:test|record)|^[ \t]*)\(\s*,/gm)) {
    const first = code.slice(match.index + match[1]!.length, match.index + match[0].length)
    if (match[1]!.trim() !== '' || /"[A-Z]\d+"/.test(first))
      all.unread.push(`${file}:${lineAt(code, match.index)}`)
  }
  const named = valuesIn(code).filter((value) => value.id !== undefined)
  let after = 0
  const cases =
    /(?:\breport\.(?:test|record)|^[ \t]*)\(\s*"([A-Z]\d+)"\s*,\s*(?:"((?:[^"\\\n]|\\[\s\S])*)"|([a-z]\w*))?/gm
  for (const match of bare.matchAll(cases)) {
    const id = match[1]!
    const name = match[3]
    // A title that two calls share has a name: let p17Name = "…"
    const shared =
      name && new RegExp(`\\blet\\s+${name}\\s*=\\s*"((?:[^"\\\\\\n]|\\\\[\\s\\S])*)"`).exec(bare)?.[1]
    // Its comment names it, wherever it stands in the file, or is the last one between the case before it and itself
    const near = valuesIn(code.slice(after, match.index)).findLast((value) => value.id === undefined)
    after = match.index + match[0].length
    all.cases.push({
      suite,
      id,
      title: (shared || match[2])?.replaceAll(/\\(["\\])/g, '$1'),
      file,
      line: lineAt(code, match.index + match[0].indexOf(`"${id}"`)),
      value: (named.find((value) => value.id === id) ?? near)?.text ?? '',
    })
  }
}

/** The text of a comment that begins at each `// Value:`, or `// W41. Value:` where the comments of several cases stand in a row. */
function valuesIn(text: string): { id: string | undefined; text: string }[] {
  const comments =
    /^[ \t]*\/\/[ \t]?(?:([A-Z]\d+)[^\n]{0,60}?\.[ \t]+)?(Value\b[^\n]*(?:\n[ \t]*\/\/(?![ \t]?(?:[A-Z]\d+[^\n]{0,60}?\.[ \t]+)?Value\b)[^\n]*)*)/gm
  return [...text.matchAll(comments)].map(([, id, value]) => ({
    id,
    text: value!.replaceAll(/\n[ \t]*\/\/[ \t]?/g, '\n'),
  }))
}

/**
 * Swift code with every comment blanked out, each character at its place, and with it what stands in a string of several
 * lines or a raw one (`#"…"#`), where a quote needs no backslash. Any other string is kept as it is, so a // inside one
 * starts no comment.
 */
function withoutComments(code: string): string {
  const blank = (text: string): string => text.replaceAll(/[^\n]/g, ' ')
  const tokens = /"""(?:[^\\]|\\[\s\S])*?"""|(#+)"[\s\S]*?"\1|"(?:[^"\\\n]|\\[\s\S])*"|\/\/[^\n]*|\/\*/g
  let bare = ''
  let from = 0
  for (let match = tokens.exec(code); match; match = tokens.exec(code)) {
    let end = match.index + match[0].length
    if (match[0] === '/*') end = blockCommentEnd(code, match.index)
    const plain = match[0].startsWith('"') && !match[0].startsWith('"""')
    const token = code.slice(match.index, end)
    bare += code.slice(from, match.index) + (plain ? token : blank(token))
    from = end
    tokens.lastIndex = end
  }
  return bare + code.slice(from)
}

/** Where a block comment ends: it may hold another one. One that nothing closes is none: the place behind its sign. */
function blockCommentEnd(code: string, start: number): number {
  let depth = 0
  for (const { 0: sign, index } of code.slice(start).matchAll(/\/\*|\*\//g)) {
    depth += sign === '/*' ? 1 : -1
    if (depth === 0) return start + index + 2
  }
  return start + 2
}

/**
 * Finds what is wrong with the cases: an id twice in a suite, a case without a title, a suite without a case.
 *
 * Why: two branches gave one number to two tests, and an incident named the wrong one (issues 66 and 266).
 *
 * @param note - Told how many cases there are, and which have no `// Value:` comment: they pass.
 */
export function checkHudCases(root: string, note: (line: string) => void): string[] {
  const { cases, unread } = readHudCases(root)
  const problems = unread.map(
    (place) => `${place}: write the id and the title in plain strings: a raw one is not read`,
  )
  for (const suite of SUITES) {
    const ofSuite = cases.filter((one) => one.suite === suite)
    // A suite with no case read means that this reads nothing there, which is no pass
    if (ofSuite.length === 0) {
      problems.push(`hud-tests/${suite}/: no case read (no string id opens a call or a tuple)`)
    }
    const first = new Map<string, string>()
    for (const { id, title, file, line } of ofSuite) {
      const place = `${file}:${line}`
      if (!title?.trim()) {
        problems.push(`${place}: ${id} has no title: say what a user sees, in the string behind the id`)
      }
      // A step of the set-up (S) is recorded at each place where it can fail
      if (id.startsWith('S')) continue
      if (first.has(id)) {
        problems.push(
          `${place}: ${id} is the id of the case at ${first.get(id)} too: scripts/hud-cases --free gives a new one`,
        )
      } else first.set(id, place)
    }
  }
  const silent = cases.filter((one) => one.value === '' && !one.id.startsWith('S'))
  const names = silent.map((one) => `${one.suite}/${one.id}`).join(' ')
  note(`${cases.length} cases, ${silent.length} without a // Value: comment${names && `: ${names}`}`)
  return problems
}
