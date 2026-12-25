import { cpSync, mkdirSync, readdirSync, readFileSync } from 'node:fs'
import path from 'node:path'

import { expect, test } from 'vitest'

import { ROOT } from './lib/root.ts'
import { type Files, type Outcome, program, runIn, tree, write } from './testing/tree.ts'

/** A copy of scripts/skill-eval.mjs, which reads the questions and the answers beside itself. */
function evaluator(tasks: unknown, answers: unknown = []): string {
  const root = tree({
    'fixtures/skill-evals/tasks.json': JSON.stringify(tasks),
    'fixtures/skill-evals/answers.json': JSON.stringify(answers),
  })
  copy(root, 'scripts/skill-eval.mjs')
  return root
}

function copy(root: string, file: string): void {
  mkdirSync(path.dirname(path.join(root, file)), { recursive: true })
  cpSync(path.join(ROOT, file), path.join(root, file))
}

const evaluate = (root: string, args: string[], env: Record<string, string> = {}): Outcome =>
  runIn(root, process.execPath, ['scripts/skill-eval.mjs', ...args], env)

// Value: protects=issue 84: a question holds a row only when its written answers prove its patterns: the good answer passes
//   and the mistake of the incident fails; an entry with no mistake proves nothing
//   fails_when=an empty list of mistakes is looped over and nothing is checked, or a list with one blank in it is called
//   "no bad answer"; no_claim=what a model answers (scripts/skill-eval.mjs run)
test('skill-eval.mjs answers takes an entry with a good answer and a list of mistakes, and says an entry that has no bad answer or a blank one among its mistakes', () => {
  // Arrange
  const ids = ['whole', 'empty-list', 'empty-text', 'no-bad', 'blank-in-a-list']
  const good = 'dw say hello'
  const root = evaluator(
    ids.map((id) => ({ id, prompt: 'p', must: ['dw say'] })),
    [
      { id: 'whole', good, bad: ['nothing', 'dw front'] },
      { id: 'empty-list', good, bad: [] },
      { id: 'empty-text', good, bad: '' },
      { id: 'no-bad', good },
      { id: 'blank-in-a-list', good, bad: ['nothing', ''] },
    ],
  )
  // Act
  const { status, stdout, stderr } = evaluate(root, ['answers'])
  // Assert
  expect(stderr).toBe(
    [
      'empty-list: it has no bad answer: write the mistake its question is for',
      'empty-text: it has no bad answer: write the mistake its question is for',
      'no-bad: it has no bad answer: write the mistake its question is for',
      'blank-in-a-list: its bad answer 2 is empty: write the mistake or take the entry out',
      '',
    ].join('\n'),
  )
  expect([status, stdout]).toEqual([1, 'skill-eval answers: 5 questions, 4 problem(s)\n'])
})

// Value: protects=issue 101: a question may have several right answers, and its patterns must take each of them; a
//   comparison grades both result files with the patterns as they are now
//   fails_when=only the first good answer is checked; or a result file keeps the verdicts of its own run, so a change of the
//   pattern alone reads as "WORSE" or "same"
test('skill-eval.mjs answers checks every one of several good answers, and compare grades both result files with the patterns as they are now', () => {
  // Arrange: the result of an old run says its right answer failed, that of a new run that a wrong one passed
  const root = evaluator(
    [{ id: 'status', prompt: 'p', must: [String.raw`(?i)\bgit\b[^\n]*\bstatus\b`] }],
    [{ id: 'status', good: ['git status', 'git -C app status', 'git log'], bad: 'ls' }],
  )
  write(root, {
    'before.json': JSON.stringify({
      results: [{ id: 'status', trial: 0, failures: ['missing'], answer: 'git -C app status' }],
    }),
    'after.json': JSON.stringify({
      results: [{ id: 'status', trial: 0, failures: [], answer: 'git diff' }],
    }),
  })
  // Act
  const answers = evaluate(root, ['answers'])
  const compared = evaluate(root, ['compare', 'before.json', 'after.json'])
  // Assert
  expect(answers).toEqual({
    status: 1,
    stdout: 'skill-eval answers: 1 questions, 1 problem(s)\n',
    stderr: 'status: its good answer 3 fails (missing (?i)\\bgit\\b[^\\n]*\\bstatus\\b)\n',
  })
  expect(compared).toEqual({ status: 1, stdout: 'WORSE\t1/1 -> 0/1\tstatus\n', stderr: '' })
})

/** The questions of the tests below: one before dw start, one with the Rule files. */
const TASKS = [
  { id: 'a-claude', prompt: 'QUESTION-ONE', must: ['.'] },
  { id: 'c-before', before_start: true, prompt: 'QUESTION-THREE', must: ['.'] },
]

/** A manual with one Rule file, as a checkout of today holds it. */
function manual(files: Files = {}): string {
  const root = tree({
    'scripts/rules': ['skill SKILL.md', 'for-claude references/claude.md'],
    'SKILL.md': ['# The manual', '`DW` is `${CLAUDE_PLUGIN_ROOT}/scripts/dw`'],
    'references/claude.md': 'RULE-FOR-CLAUDE\n',
    ...files,
  })
  copy(root, 'hooks/rules.ts')
  return root
}

/** A claude first on PATH that writes down its arguments and what it is given, and answers. */
function claude(...lines: string[]): { env: Record<string, string>; calls: () => string[] } {
  const bin = tree()
  program(
    bin,
    'claude',
    lines.length > 0
      ? lines
      : [
          '#!/bin/bash',
          `call=$(mktemp "${bin}/call.XXXXXX")`,
          `{ printf 'ARG:%s\\n' "$@"; echo "STDIN:"; cat; } > "$call"`,
          'echo "an answer"',
        ],
  )
  return {
    env: { HOME: bin, PATH: `${bin}:${process.env['PATH']}` },
    calls: () =>
      readdirSync(bin)
        .filter((name) => name.startsWith('call.'))
        .map((name) => readFileSync(path.join(bin, name), 'utf8')),
  }
}

// Value: protects=issue 101: the evaluation gives its model what a walkthrough's agent has: the rules message that the copy's
//   own hooks/rules.ts builds from its own list, with the copy's folder in it (issue 223), and no tool; for a question about
//   what happens before dw start, SKILL.md alone
//   fails_when=a question misses a Rule file or gets one before the start, the text leaves the variable for the folder, the
//   model has tools, the result file does not say how the manual was given, or a claude that ends without reading its input
//   ends the whole run with nothing saved
//   no_claim=what a model answers, and a manual without scripts/rules
test('skill-eval.mjs run gives its model the Claude Code rules message and no tool, SKILL.md alone for a question about what happens before dw start, and saves its results when a claude ends without reading', () => {
  // Arrange
  const root = evaluator(TASKS)
  const skill = manual()
  const { env, calls } = claude()
  const given = (question: string): string =>
    calls().find((call) => call.includes(`Question: ${question}`)) ?? ''
  // More than a pipe holds, for a claude that reads none of it
  const long = manual({
    'references/claude.md': 'a line of a long rule file, written fifty times a kilobyte\n'.repeat(6000),
  })
  const deaf = claude('#!/bin/bash', 'exit 7')
  const run = (label: string, folder: string, with_: Record<string, string>, ...more: string[]): Outcome =>
    evaluate(root, ['run', label, folder, '--out', 'out', '--trials', '1', '--jobs', '1', ...more], with_)
  // Act
  const handed = run('after', skill, env)
  const unread = run('deaf', long, deaf.env, '--task', 'a-claude')
  // Assert
  expect(handed).toEqual({ status: 0, stdout: '1/1\ta-claude\n1/1\tc-before\n', stderr: '' })
  const [during, before] = [given('QUESTION-ONE'), given('QUESTION-THREE')]
  for (const call of [during, before]) {
    expect(call).toContain('# The manual')
    expect(call).toContain(`\`DW\` is \`${skill}/scripts/dw\``)
    // --tools is followed by an empty argument: no tool
    expect(call).toContain('ARG:--tools\nARG:\n')
  }
  expect(during).toContain('RULE-FOR-CLAUDE')
  expect(during).toMatch(/^===== /m)
  expect(during).toContain(`by the plugin in ${skill}.`)
  expect(before).not.toMatch(/RULE-FOR-CLAUDE|^===== |by the plugin in/m)
  const result = (label: string): { given: string; results: { answer: string }[] } =>
    JSON.parse(readFileSync(path.join(root, `out/${label}.json`), 'utf8'))
  expect(result('after').given).toBe('handed')
  expect([unread.status, unread.stdout]).toEqual([0, '1/1\ta-claude\n'])
  expect(result('deaf').results[0]?.answer).toMatch(/^\[claude exited 7\]/)
})

// Value: protects=issue 179: a checkout from before issue 165 gave a Rule file to one host, which this evaluator does not
//   know: it is refused before any question, and the refusal names that checkout's own evaluator
//   fails_when=the questions are asked, on either sign, or the run stops without naming the evaluator to run
//   no_claim=what that older evaluator answers, and checkouts from before issue 101 (no scripts/rules)
test("skill-eval.mjs run refuses a checkout from before issue 165 before it asks anything, and names that checkout's own evaluator", () => {
  // Arrange: one whose hooks/rules.ts exports rulesFor, and one whose list gives a file to one host
  const root = evaluator(TASKS)
  const { env, calls } = claude()
  const byExport = manual()
  const rules = readFileSync(path.join(ROOT, 'hooks/rules.ts'), 'utf8')
  write(byExport, {
    'hooks/rules.ts': `${rules}\nexport function rulesFor(files: unknown[]): unknown[] { return files }\n`,
  })
  const byHost = manual({
    'scripts/rules': ['skill SKILL.md', 'antigravity references/antigravity.md antigravity'],
    'references/antigravity.md': 'RULE-OF-ONE-HOST\n',
  })
  for (const old of [byExport, byHost]) {
    // Act
    const { status, stderr } = evaluate(root, ['run', 'before', old, '--out', 'out'], env)
    // Assert
    expect(status).toBe(1)
    expect(stderr).toContain(`node ${old}/scripts/skill-eval.mjs run`)
  }
  expect(calls()).toEqual([])
})

// Value: protects=issue 179: the comments of scripts/rules hold many words, as this repository's do, and give no line a third
//   fails_when=the words are counted before the comment is taken off: every checkout of today is refused
test("skill-eval.mjs run accepts a checkout whose scripts/rules holds comments of many words, as this repository's does, and asks its questions", () => {
  // Arrange
  const root = evaluator(TASKS)
  const { env, calls } = claude()
  const comments = readFileSync(path.join(ROOT, 'scripts/rules'), 'utf8')
    .split('\n')
    .filter((line) => line.startsWith('#'))
  const today = manual({
    'scripts/rules': [
      ...comments,
      '# Each line gives a name and its path, and no line gives a file to one host.',
      'skill SKILL.md',
      'for-claude references/claude.md  # handed over after dw start, as a rule file',
    ],
  })
  // Act
  const { status, stdout, stderr } = evaluate(
    root,
    ['run', 'today', today, '--out', 'out', '--trials', '1', '--jobs', '1', '--task', 'a-claude'],
    env,
  )
  // Assert
  expect([status, stdout, stderr]).toEqual([0, '1/1\ta-claude\n', ''])
  expect(calls()).toHaveLength(1)
  expect(calls()[0]).toContain('RULE-FOR-CLAUDE')
  expect(calls()[0]).toContain('ARG:--tools\nARG:\n')
})
