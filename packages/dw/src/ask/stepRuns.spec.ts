import { constants, copyFileSync, existsSync, rmSync } from 'node:fs'
import path from 'node:path'

import { expect, test } from 'vitest'

import type { Scratch, StartOptions } from '../testing/scratch.ts'
import { arm, cardWalkthrough, press, received, stepIs, YES } from './testing.ts'

/** A GitHub blob URL at a full commit. */
const BLOB = 'https://github.com/acme/shop/blob/0123456789abcdef0123456789abcdef01234567/src/a.ts'

/** Text as a Markdown file, or a file's own words, in the folder of the test. */
const FILES: Record<string, string> = {
  'meaning.md': 'この行で注文を保存します。\n',
  'page.md': '# 次\n\n本文\n',
  'next.md': '# 次\n\n本文\n',
  'My Notes/next.md': '# 次\n\n本文\n',
  'next.txt': '# 次\n\n本文\n',
  'a\nb.txt': '# 次\n',
  'a.ts': 'export const a = 1\n',
}

function withFiles(): { scratch: Scratch; inFolder: (text: string) => string } {
  const { scratch } = cardWalkthrough()
  for (const [name, text] of Object.entries(FILES)) scratch.writeAt(path.join(scratch.folder, name), text)
  return { scratch, inFolder: (text) => text.replaceAll('DIR', scratch.folder) }
}

/** Each step that runs, by its name and its words. DIR stands for the folder of the test. */
const RUNS: [string, 0, string[]][] = [
  ['accepted', 0, ['note', 'one; two']],
  // A word that an option takes as its value is no option of the step
  ['title-option', 0, ['note', 'one; two', '--title', '--show']],
  [
    'pause-title',
    0,
    ['pause', 'cart', '--at', 'src/store.ts:42', '--title', '--show', '--meaning', 'DIR/meaning.md'],
  ],
  // A pair whose file is there: `local-missing` refuses the same words without it
  ['local-valid', 0, ['note', 'one; two', '--local', BLOB, 'DIR/a.ts']],
  // A Note's file is a file whatever its path holds
  ['note-space', 0, ['note', 'DIR/My Notes/next.md', '--title', '次']],
  ['note-txt', 0, ['note', 'DIR/next.txt', '--title', '次']],
  // A text that only ends like an option or like a file
  ['note-colon-text', 0, ['note', 'Options:--show']],
  ['note-text-md', 0, ['note', '## 次\n詳しくは README.md', '--title', '次']],
  ['note-text-md-line', 0, ['note', '# README.md', '--title', '次']],
  ['explain-flags', 0, ['explain', 'DIR/page.md', '--replace', '--back']],
  // What dw note takes together
  ['note-keep', 0, ['note', 'one; two', '--keep']],
  ['note-step-first', 0, ['note', 'one; two', '--step', '二', '--first']],
]

// Value: protects=issues 80 and 172: 次へ runs the one command that was prepared, with its words as they were given
//   fails_when=the check before the card refuses a step that is right, or a word is lost on the way
//   seam=a stand-in runs the step; no_claim=what the step shows
test.each(RUNS)('wait-user --then: %s (exit %i)', async (_name, wanted, words) => {
  // Arrange
  const { scratch, inFolder } = withFiles()
  stepIs(scratch)
  const step = words.map(inFolder)
  // Act
  const { card, done } = await arm(scratch, step)
  press(scratch, card)
  const { status, output } = await done
  // Assert
  expect([status, output]).toEqual([wanted, YES])
  expect(received(scratch)?.join('\n')).toBe(step.join('\n'))
  expect([scratch.read('ask-waiter'), scratch.read('bridge/acting')]).toEqual([undefined, undefined])
})

const PAGE = '# 合計\n\n```ts\nconst total = 1\n```\n```values\nsource: run\n1: total = 1\n```\n'

/** Each step with something on dw's standard input: its words, where that comes from, and what the step reads of it. */
const INPUTS: [string, 0, string[], (scratch: Scratch) => StartOptions, string][] = [
  [
    'note-heredoc',
    0,
    ['note', '-', '--title', 'a Note'],
    (scratch) => heredoc(scratch, 'one; two\n  $three\n'),
    'one; two\n  $three\n',
  ],
  [
    'explain-pipe',
    0,
    ['explain', '--title', 'a page', '-'],
    () => ({ input: '# A page\n\n次へ' }),
    '# A page\n\n次へ',
  ],
  // dw has read this page before its card opened
  ['explain-heredoc', 0, ['explain', '-'], (scratch) => heredoc(scratch, PAGE), PAGE],
  ['explain-title', 0, ['explain', '--title', '--hide', '-'], () => ({ input: '# A page' }), '# A page'],
  // A `-` that is a value asks for no input, and a Pause has none
  ['title-dash', 0, ['note', 'a Note', '--title', '-'], () => ({ input: 'unrelated' }), ''],
  [
    'pause-input',
    0,
    ['pause', 'demo', '--at', 'src/store.ts:42', '--title', '保存', '--meaning', 'DIR/meaning.md'],
    () => ({ input: 'unrelated' }),
    '',
  ],
]

/** Standard input as a heredoc of zsh gives it: a file. */
const heredoc = (scratch: Scratch, text: string): StartOptions => ({
  inputFrom: { file: scratch.writeAt(path.join(scratch.folder, 'heredoc'), text) },
})

// Value: protects=issue 80: the text on dw's standard input reaches the step whole, also the page that dw read before
//   fails_when=次へ shows an empty page, or a step that asked for no input takes some
//   no_claim=what the step shows
test.each(INPUTS)('wait-user --then: %s (exit %i)', async (_name, wanted, words, from, read) => {
  // Arrange
  const { scratch, inFolder } = withFiles()
  stepIs(scratch, 'cat > "$DW_HOME/input"')
  const step = words.map(inFolder)
  // Act
  const { card, done } = await arm(scratch, step, from(scratch))
  press(scratch, card)
  const { status, output } = await done
  // Assert
  expect([status, output, scratch.read('input')]).toEqual([wanted, YES, read])
  expect(received(scratch)).toEqual(step)
})

const PAUSE = ['pause', 'cart', '--at', 'src/store.ts:42', '--title', '保存', '--meaning', 'DIR/meaning.md']
const noFile = (kind: string, file: string): string =>
  `dw wait-user: --then ${kind} cannot run as given: no such file: DIR/${file}.\n`

/** Each step whose file goes while the user reads, and the line that says so. */
const GONE: [string, 2, string[], string, string][] = [
  ['note-gone', 2, ['note', 'DIR/next.md', '--title', '次'], 'next.md', noFile('note', 'next.md')],
  [
    'note-space-gone',
    2,
    ['note', 'DIR/My Notes/next.md', '--title', '次'],
    'My Notes/next.md',
    noFile('note', 'My Notes/next.md'),
  ],
  // A file whose name does not say so
  ['note-txt-gone', 2, ['note', 'DIR/next.txt', '--title', '次'], 'next.txt', noFile('note', 'next.txt')],
  ['note-nl-gone', 2, ['note', 'DIR/a\nb.txt'], 'a\nb.txt', noFile('note', 'a\nb.txt')],
  ['explain-gone', 2, ['explain', 'DIR/page.md'], 'page.md', noFile('explain', 'page.md')],
  [
    'pause-gone',
    2,
    PAUSE,
    'meaning.md',
    'dw pause: invalid place (src/store.ts:42) or empty meaning file (DIR/meaning.md). Fix: check --at <file>:<line> and --meaning <file>.\n',
  ],
]

// Value: protects=issues 172 and 197: a file that was there when the card opened and is gone at the press becomes no Note
//   that shows its name; 次へ answered the card, so the agent is told to run the step itself
//   fails_when=only the check before the card runs, or its Fix line sends the agent to arm the step again on a card that is
//   gone; no_claim=a file removed after the step started
test.each(GONE)('wait-user --then: %s (exit %i)', async (_name, wanted, words, file, said) => {
  // Arrange
  const { scratch, inFolder } = withFiles()
  stepIs(scratch)
  const { card, done } = await arm(scratch, words.map(inFolder))
  // Act
  rmSync(path.join(scratch.folder, file))
  press(scratch, card)
  const { status, stdout, stderr } = await done
  // Assert
  expect([status, stdout]).toEqual([wanted, YES])
  expect(stderr).toBe(
    `${inFolder(said)}✗ it cannot run as given (above): the --then step did not run, and 次へ closed its card.\nFix: correct the step, then run it yourself now (dw ${words[0]} …).\n`,
  )
  expect(received(scratch)).toBeUndefined()
})

// Value: protects=a step that fails by itself, or that a signal ends, is said by name
//   fails_when=the wait ends with the step's status alone, which reads as the card's second answer, or a step that KILL ended
//   reads as 0; no_claim=what the real commands print
test.each([
  ['failed', 1, 'echo "dw: no such file" >&2; exit 1'],
  ['step-killed', 137, 'kill -KILL "$$"'],
])('wait-user --then: %s (exit %i)', async (_name, wanted, body) => {
  // Arrange
  const { scratch } = cardWalkthrough()
  stepIs(scratch, body)
  // Act
  const { card, done } = await arm(scratch, ['note', 'one; two'])
  press(scratch, card)
  const { status, stdout, stderr } = await done
  // Assert
  expect([status, stdout]).toEqual([wanted, YES])
  expect(stderr).toContain(
    `✗ the --then step ended with ${wanted} after 次へ: read its lines above, then check what the HUD shows.\n`,
  )
  expect(stderr).not.toContain('did not run')
  expect(received(scratch)).toEqual(['note', 'one; two'])
  expect(existsSync(scratch.at('bridge/acting'))).toBe(false)
})

// Value: protects=the step of a card that waited for hours: the version manager removes old versions of Node meanwhile
//   fails_when=the step is started with the Node that the wait runs on, which is gone, and ends with 126 and no reason
//   seam=NODE_BIN runs a copy of Node while there is one, as Vite+'s node runs the version it has; no_claim=the bash dw,
//   which has no Node of its own
test.skipIf(process.env['DW_IMPL'] === 'bash')(
  'a prepared step runs when the Node of its wait was removed meanwhile',
  async () => {
    // Arrange
    const { scratch } = cardWalkthrough()
    stepIs(scratch)
    const copy = path.join(scratch.folder, 'old-node')
    copyFileSync(process.execPath, copy, constants.COPYFILE_FICLONE)
    scratch.program('node', `[ ! -x '${copy}' ] || exec '${copy}' "$@"; exec '${process.execPath}' "$@"`)
    const { card, done } = await arm(scratch, ['note', '次の説明'])
    // Act
    rmSync(copy)
    press(scratch, card)
    // Assert
    expect((await done).status).toBe(0)
    expect(received(scratch)).toEqual(['note', '次の説明'])
  },
)
