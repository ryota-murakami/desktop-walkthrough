import { readFileSync, symlinkSync } from 'node:fs'
import path from 'node:path'

import { expect, test } from 'vitest'

import { filesUnder, readIn } from './lib/files.ts'
import { ROOT } from './lib/root.ts'
import { runIn, tree } from './testing/tree.ts'

// Value: protects=an unknown command prints the usage without touching the walkthrough (issue 165)
//   fails_when=an obsolete call creates state, logs a command or changes a message that waits
test('an unknown dw command prints usage, exits 2 and leaves the walkthrough unchanged', () => {
  // Arrange
  const files = { 'state/bridge/inbox.jsonl': '{"text":"still pending"}\n' }
  const home = tree(files)
  // Act
  const { status, stdout, stderr } = runIn(home, `${ROOT}/scripts/dw`, ['unknown-command'], {
    HOME: home,
    DW_HOME: path.join(home, 'state'),
    DW_CONFIG: path.join(home, 'config'),
    DW_TOOLS: `${ROOT}/scripts/test-tools`,
  })
  // Assert
  expect(status).toBe(2)
  expect(`${stdout}${stderr}`).toMatch(/^Usage: dw <command>/m)
  const left = filesUnder(home, '.', () => true)
  expect(left).toEqual(['./state/bridge/inbox.jsonl'])
  expect(readIn(home, left[0]!)).toBe(files['state/bridge/inbox.jsonl'])
})

const DW = readFileSync(path.join(ROOT, 'scripts/dw'), 'utf8')

/** The verbs as the bash dispatcher routes them: every label of every arm but the last one (*), whatever its characters. */
const VERBS = (/^DW_DISPATCHED=1$([\s\S]*?)^esac$/m.exec(DW)?.[1] ?? '')
  .split('\n')
  .flatMap((line) => /^ {2}([^ #*)][^)]*)\)/.exec(line)?.[1]?.split('|') ?? [])

/** The inner commands as dw names them: each cmd_ function the dispatcher does not route, its _ turned into -. */
const INNER = [
  ...new Set([...DW.matchAll(/^cmd_([a-z_]*)\(\)/gm)].map(([, name]) => name!.replaceAll('_', '-'))),
]
  .filter((name) => name !== 'act' && !VERBS.includes(name))
  .toSorted()

// Value: protects=issue 165: the check dw makes of its first word, before it makes any state, lets through every verb its
//   dispatcher routes (and act, and the debugger's --check-demonstration), and answers no word at all and the names of dw's
//   inner commands with the usage and exit 2 (issue 179: read from scripts/dw, as the verbs are)
//   fails_when=a verb is routed to a function of another name or spelled with a character the check refuses, so that dw
//   <verb> prints the usage and runs nothing; or an inner command's name is taken for a verb and makes the state folder
//   seam=an exported mkdir ends dw at its first state write, right behind the check, and PATH holds awk alone, so no verb
//   runs; no_claim=what a verb does once through, and the commands in TypeScript (the dispatcher of packages/dw)
test.each([[INNER.join(' ')]])(
  "dw lets every verb of its dispatcher through its first check, and gives the usage for no word and for each inner command's name (%s)",
  (inner) => {
    // Arrange
    const home = tree({ 'bin/.kept': '' })
    symlinkSync('/usr/bin/awk', path.join(home, 'bin/awk'))
    const check = (...words: string[]): string => {
      const script = 'mkdir() { echo "through the check"; exit 0; }; export -f mkdir; exec /bin/bash "$@"'
      const env = {
        CLAUDE_PID: undefined,
        CLAUDE_CODE_SESSION_ID: undefined,
        DW_IMPL: 'bash',
        PATH: path.join(home, 'bin'),
        HOME: home,
        DW_SKILL_DIR: ROOT,
        DW_HOME: path.join(home, 'state'),
        DW_CONFIG: path.join(home, 'config'),
      }
      const dw = path.join(ROOT, 'scripts/dw')
      const { status, stdout, stderr } = runIn(ROOT, '/bin/bash', ['-c', script, 'bash', dw, ...words], env)
      if (status === 0 && stdout === 'through the check\n') return 'through'
      return status === 2 && /^Usage: dw <command>/m.test(`${stdout}${stderr}`)
        ? 'usage'
        : `${status} ${stdout}${stderr}`
    }
    // Act
    const refused = ['act', '--check-demonstration', ...VERBS].filter((verb) => check(verb) !== 'through')
    const taken = inner.split(' ').filter((name) => check(name) !== 'usage')
    // Assert
    expect(VERBS).toEqual(expect.arrayContaining(['go', 'step', 'explain', 'end']))
    expect(inner).not.toBe('')
    expect(refused).toEqual([])
    expect(taken).toEqual([])
    expect([check(), check('term-open'), check('term_open'), check('click_xy')]).toEqual([
      'usage',
      'usage',
      'usage',
      'usage',
    ])
    expect(filesUnder(home, 'state', () => true)).toEqual([])
  },
)
