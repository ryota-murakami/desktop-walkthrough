import { existsSync } from 'node:fs'
import path from 'node:path'

import { filesUnder, isTest, linesOf, readIn, textOf } from '../lib/files.ts'
import { readHudCases } from './hudCases.ts'
import { testTitles } from './testTitles.ts'

/** The two scripts whose cases a cell names by the sentence they pass with, as long as they are there. */
const SCRIPTS = ['dw-check', 'handout-check'] as const

type Script = (typeof SCRIPTS)[number]

/** What a Held by cell may name. */
interface Checks {
  /** The ids of the cases of hud-tests/. */
  ids: Set<string>
  /** The sentences a script passes with. */
  sentences: Record<Script, RegExp[]>
  /** The titles of the tests of hooks/ and packages/. */
  titles: RegExp[]
  /** The ids of the questions of fixtures/skill-evals/tasks.json. */
  questions: Set<string>
}

/** One reference of a cell. */
type Reference =
  | { kind: 'case'; script: Script; sentence: string }
  | { kind: 'spec'; title: string }
  | { kind: 'question'; id: string }
  | { kind: 'id'; id: string }
  /** What is left of a cell from the first place that names no check */
  | { kind: 'unknown'; text: string }

/**
 * Finds a row of the tables of a file whose Held by cell does not name a check that exists.
 *
 * Why: references/pitfalls.md and references/incidents.md say what went wrong in real runs, and each row names the check
 * that fails when it comes back, or why no check can (issue 84). A cell holds checks separated by "; ": a test id of
 * hud-tests/ (`U318`); a case of scripts/dw-check or scripts/handout-check by the sentence it passes with
 * (`dw-check: "…"`), in which a variable stands for any text; a test of hooks/ or packages/ by its title (`spec: "…"`); a
 * question by its id (`skill-eval: <id>`). Or the cell is `none: <why>`. `\|` is a pipe inside a cell, and `\"` a quote
 * inside a sentence or a title.
 *
 * @param file - The path of the tables, from the root.
 */
export function pitfallsHeldBy(root: string, file: string): string[] {
  const checks = readChecks(root)
  const problems: string[] = []
  let heading = ''
  let column = -1
  let inTable = false
  let rows = 0
  for (const line of linesOf(textOf(root, file))) {
    const title = /^#+\s+(.*?)\s*$/.exec(line)?.[1]
    if (title !== undefined) {
      heading = title
      continue
    }
    // A table without its outer pipes is not read here: said, so that its rows are not passed over
    if (/^\s*:?-{3,}:?\s*(?:\|\s*:?-{3,}:?\s*)+$/.test(line)) {
      problems.push(
        `${file}, "${heading}": a table without | at both ends of its rows is not read: write its rows with them`,
      )
    }
    if (!/^\s*\|/.test(line)) {
      inTable = false
      continue
    }
    const row = line.replace(/^\s*\|/, '').replace(/(?<!\\)\|\s*$/, '')
    const cells = row.split(/(?<!\\)\|/).map((cell) => cell.trim())
    // The first row of a table is its header: where the column is
    if (!inTable) {
      inTable = true
      column = cells.indexOf('Held by')
      if (column === -1) problems.push(`${file}, "${heading}": the table has no Held by column`)
      continue
    }
    // The row under the header, and the rows of a table without the column
    if (column === -1 || /^\s*\|(?:\s*:?-+:?\s*\|)+\s*$/.test(line)) continue
    rows++
    const what = `${file}, "${heading}", the row "${cells[0]}"`
    problems.push(...problemsOfCell(cells[column] ?? '', checks).map((problem) => `${what}: ${problem}`))
  }
  if (rows === 0 && problems.length === 0) return [`${file}: no table with a Held by column: no row was read`]
  if (problems.length === 0) return []
  return [
    ...problems,
    'name in the Held by cell of each row the check that fails when its incident comes back, or none: and why no check can',
  ]
}

function problemsOfCell(cell: string, checks: Checks): string[] {
  if (cell === '') return ['its Held by cell is empty']
  if (cell.startsWith('pending:')) return [`its Held by cell is still ${cell}`]
  const none = /^none:\s*(.*)$/.exec(cell)
  if (none) return none[1] === '' ? ['none: says no why'] : []
  return references(cell.replaceAll('\\|', '|')).flatMap((reference) => problemOf(reference, checks) ?? [])
}

function problemOf(reference: Reference, checks: Checks): string | undefined {
  switch (reference.kind) {
    case 'case': {
      const { script, sentence } = reference
      if (checks.sentences[script].some((pattern) => pattern.test(sentence))) return undefined
      return `no pass line of scripts/${script} prints "${sentence}"`
    }
    case 'spec':
      if (checks.titles.some((pattern) => pattern.test(reference.title))) return undefined
      return `no test of hooks/ or packages/ has the title "${reference.title}"`
    case 'question':
      if (checks.questions.has(reference.id)) return undefined
      return `fixtures/skill-evals/tasks.json has no question ${reference.id}`
    case 'id':
      return checks.ids.has(reference.id) ? undefined : `no case of hud-tests/ has the id ${reference.id}`
    case 'unknown':
      return `"${reference.text}" names no check: a test id, dw-check: or handout-check: "<pass sentence>", spec: "<test title>", skill-eval: <id>, or none: <why>`
    default:
      return reference satisfies never
  }
}

/** The references of a cell, from its start. */
function references(cell: string): Reference[] {
  const one =
    /(?:(dw-check|handout-check|spec): "((?:[^"\\]|\\.)*)"|skill-eval: ([A-Za-z0-9_-]+)|([A-Z]\d+))\s*(?:;\s*|$)/y
  const found: Reference[] = []
  while (one.lastIndex < cell.length) {
    const from = one.lastIndex
    const match = one.exec(cell)
    if (!match) return [...found, { kind: 'unknown', text: cell.slice(from) }]
    const [, kind, written = '', question, id] = match
    // A quote or a backslash inside the reference has a backslash before it: read as the check prints the sentence
    const text = written.replaceAll(/\\(.)/g, '$1')
    if (kind === 'dw-check' || kind === 'handout-check')
      found.push({ kind: 'case', script: kind, sentence: text })
    else if (kind === 'spec') found.push({ kind: 'spec', title: text })
    else if (question !== undefined) found.push({ kind: 'question', id: question })
    else if (id !== undefined) found.push({ kind: 'id', id })
  }
  return found
}

function readChecks(root: string): Checks {
  const tests = ['hooks', 'packages'].flatMap((folder) => filesUnder(root, folder, isTest))
  const questions: unknown = JSON.parse(readIn(root, 'fixtures/skill-evals/tasks.json') ?? '[]')
  return {
    ids: new Set(readHudCases(root).cases.map(({ id }) => id)),
    sentences: {
      'dw-check': passSentences(root, 'dw-check'),
      'handout-check': passSentences(root, 'handout-check'),
    },
    titles: tests.flatMap((file) => testTitles(textOf(root, file))),
    questions: new Set(Array.isArray(questions) ? questions.map((one: { id: string }) => one.id) : []),
  }
}

/**
 * The sentences a bash check passes with, each as a pattern: a variable or a command in it stands for any text.
 *
 * A `pass` in command position only: one inside quotes, in a comment or in the body of a here-document is text that a case
 * writes. None once the script is gone or is no bash any more.
 */
function passSentences(root: string, script: Script): RegExp[] {
  const file = `scripts/${script}`
  if (!existsSync(path.join(root, file))) return []
  const cases = textOf(root, file)
    .replaceAll(/(?<!<)<<(?!<)-?[ \t]*(["']?)(\w+)\1[^\n]*\n[\s\S]*?^[ \t]*\2[ \t]*$/gm, '')
    .replaceAll(/^[ \t]*#[^\n]*$/gm, '')
  const passes = /(?:^|[;&|)]|\bthen|\belse|\bdo)[ \t]*pass "((?:[^"\\\n]|\\.)*)"/gm
  return [...cases.matchAll(passes)].map(([, sentence]) => {
    const parts = sentence!.split(/(\$\{[^}]*\}|\$\([^)]*\)|\$[A-Za-z_][A-Za-z0-9_]*)/)
    const pattern = parts.map((part, at) =>
      at % 2 === 1
        ? '.+'
        : part.replaceAll(/\\(["\\$`])/g, '$1').replaceAll(/[.*+?^${}()|[\]\\/-]/g, String.raw`\$&`),
    )
    return new RegExp(`^${pattern.join('')}$`)
  })
}
