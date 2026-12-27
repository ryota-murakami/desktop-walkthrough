import { expect, test } from 'vitest'

import { actsOnAnApp, waitsForUser, waitsWhileTyping } from '../../../hooks/commands.ts'
import { actArguments } from './act/arguments.ts'
import { Exit } from './exit.ts'
import { noteAsk, opensCode } from './note/options.ts'
import { makeScratch } from './testing/scratch.ts'

// The Bridge reads a call of dw before dw runs (hooks/commands.ts): both have to understand the same words (issue 300)

/** A call as the agent writes it: each word in single quotes. */
const line = (...words: string[]): string => ['dw', ...words.map((word) => `'${word}'`)].join(' ')

/** Whether reading the words gives a value, and no refusal. */
function isTaken(read: () => unknown): boolean {
  try {
    read()
    return true
  } catch (error) {
    if (error instanceof Exit) return false
    throw error
  }
}

const ACT_CALLS: string[][] = [
  ['Orders', '--full', 'w-42'],
  ['Orders', '--full', '42'],
  ['Orders', '--full', 'Finder'],
  ['Orders', '--full', ''],
  ['Orders', '--full'],
  ['Orders', '--full', '1', '--full', 'w-42'],
  ['Orders', '--full=w-42'],
  ['Orders', '--left', 'w-1', '--right', 'w-2'],
  ['Orders', '--left', 'w-1', '--right', 'w-1'],
  ['Orders', '--left', 'w-1', '--right', 'explainer'],
  ['Orders', '--left', 'w-1', '--right', 'explainer:25'],
  ['Orders', '--left', 'w-1', '--right', 'explainer:5'],
  ['Orders', '--left', 'w-1', '--right', 'explainer:100'],
  ['Orders', '--left', 'explainer', '--right', 'w-1'],
  ['Orders', '--left', 'explainer', '--right', 'explainer'],
  ['Orders', '--left', 'w-1'],
  ['Orders', '--right', 'w-1'],
  ['Orders', '--left', 'w-1', '--right', 'w-2', '--full', 'w-3'],
  ['Orders', '--as-is', 'nothing to arrange'],
  ['Orders', '--as-is', '--end'],
  ['Orders', '--as-is', 'both', '--full', 'w-42'],
  ['Orders', '--window', 'w-42'],
  ['Orders', 'again', '--full', 'w-42'],
  ['', '--full', 'w-42'],
  ['--full', 'w-42'],
  ['Orders'],
  [],
]

// Value: protects=issues 300 and 346: every dw act that may move a window has the rules before it, and none counts as a wait
//   for the user
//   fails_when=the Bridge reads a call that dw takes as one without a window, or the Status bar says 待機中 during it
//   no_claim=words the shell makes at run time (hooks/rules.test.ts)
test.each(ACT_CALLS.map((args) => [args.join(' '), args] as const))(
  'the Bridge has the rules before dw act %s when dw takes it and it names a window, and never expects a Prompt card from it',
  (_name, args) => {
    // Act
    const isStarted = isTaken(() => actArguments(args))
    // Assert
    expect(waitsForUser(line('act', ...args))).toBe(false)
    // One that dw refuses may ask for the rules too
    if (isStarted) expect(actsOnAnApp(line('act', ...args))).toBe(!args.includes('--as-is'))
  },
)

const NOTE_CALLS: string[][] = [
  ['a.md'],
  ['a.md', '--code', 'a.ts:3'],
  ['a.md', '--code=a.ts:3'],
  ['--title', '--code', 'a.md'],
  ['a.md', '--local', 'https://github.com/acme/shop/blob/main/a.ts', '--code'],
  ...['--anchor', '--width', '--in', '--match', '--step', '--replace', '--place', '--planned'].map(
    (option) => ['a.md', option, '--code'],
  ),
  ...['--step-key', '--step-expect'].map((option) => ['a.md', option, '--code']),
  ['a.md', '--keep', '--code', 'a.ts:3'],
  ['a.md', '--first', '--code', 'a.ts:3'],
  ['a.md', '--no-anchor', '--code', 'a.ts:3'],
  ['--clear', '--code', 'a.ts:3'],
]

// Value: protects=issue 300: a Note waits for the user's typing exactly when it marks lines in the IDE
//   fails_when=an option takes a value on one side alone, so that a file named --code holds a Note back or a Note that sends
//   keys does not wait; no_claim=an option new in dw note and in no row here, and a call that dw refuses for another of its
//   words, which waits for nothing
test.each(NOTE_CALLS.map((args) => [args.join(' '), args] as const))(
  'the Bridge holds dw note %s back only when dw opens code for it',
  (_name, args) => {
    // Act
    const opens = opensCode(args)
    // Assert
    expect(waitsWhileTyping(line('note', ...args))).toBe(opens)
  },
)

// Value: protects=issue 300: a mistyped option is said, and the Note that was meant is not lost
//   fails_when=the word becomes the Note's text in place of the file named before it, or a text that begins with dashes is
//   refused; no_claim=the Note on screen
test('dw note refuses a word that is an option it does not know, and takes a text that only begins with dashes', () => {
  // Arrange
  const { dw } = makeScratch().call()
  const reads = (...args: string[]) => noteAsk(dw, args).source
  // Act and assert
  expect(() => reads('a.md', '--code=a.ts:3')).toThrow(
    'dw note: no such option: --code=a.ts:3 (--code takes its value as the next word)',
  )
  expect(() => reads('a.md', '--kept')).toThrow('dw note: no such option: --kept')
  expect(reads('--- a rule\ntext')).toBe('--- a rule\ntext')
  expect(reads('--keep をつけると残ります')).toBe('--keep をつけると残ります')
  expect(reads('--color=always は色を残します')).toBe('--color=always は色を残します')
  expect(() => reads('a.md', '--title=合計の 計算')).toThrow('(--title takes its value as the next word)')
})
