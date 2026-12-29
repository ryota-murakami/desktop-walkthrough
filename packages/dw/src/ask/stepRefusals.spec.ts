import path from 'node:path'

import { expect, test } from 'vitest'

import { dialogOf, dialogWalkthrough, received, stepIs } from './testing.ts'

/** A GitHub blob URL at a full commit. */
const BLOB = 'https://github.com/acme/shop/blob/0123456789abcdef0123456789abcdef01234567/src/a.ts'

const FORM = 'Fix: dw pause <session> --at <file>:<line> --title "<name>" --meaning <file>.\n'

const notAStep = (words: string): string =>
  `dw wait-user: --then takes pause, note or explain, not "${words}".\nFix: run it after the answer yourself.\n`
const cannotRun = (kind: string, why: string): string =>
  `dw wait-user: --then ${kind} cannot run as given: ${why}.\n`
/** A refusal of the step's words. */
const wrongWords = (kind: string, why: string): string => `${cannotRun(kind, why)}Fix: correct the step.\n`
/** A refusal of its source, which can come inline instead. */
const wrongSource = (kind: string, why: string): string =>
  `${cannotRun(kind, why)}Fix: correct the step, or give its text inline: --then ${kind} - <<'MD'.\n`

const NO_SOURCE = 'no source: neither its text, a file nor -'
const GO_WITH_STEP = `--first, --replace, --place and --planned go with --step "<the step's name>"`

const WRONG_PAGE = `# 合計

\`\`\`ts
const total = 1
const paid = 2
\`\`\`
\`\`\`values
source: run
3: paid = 2
\`\`\`

支払いの合計です。

\`\`\`values
source: run
1: total = 1
\`\`\`
`
const WRONG_VALUES = `dw wait-user: the page of --then explain would show with 2 problem(s):
  - values: row 3 is past the block's 2 rows
  - values: no code block before it
Fix: correct the page, then run the command again. A values block stands right after its code block, and its rows count from 1 in that block; for a code link it starts with "@ <GitHub blob URL>".
`

/** Each step that cannot run, by its name, its words and what is said. DIR stands for the folder of the test. */
const REFUSED: [string, 2, string[], string][] = [
  ['front', 2, ['front', 'Safari'], notAStep('front Safari')],
  ['clear', 2, ['explain', '--clear'], notAStep('explain --clear')],
  [
    'code',
    2,
    ['note', 'read.md', '--code', 'a.ts:3', '--in', 'w-9'],
    'dw wait-user: --then note cannot open code. Fix: after the wait, run dw act before dw note --code.\n',
  ],
  // Files that are not there, a source that is missing
  [
    'explain-missing',
    2,
    ['explain', 'DIR/missing.md'],
    wrongSource('explain', 'no such file: DIR/missing.md'),
  ],
  [
    'note-missing',
    2,
    ['note', 'DIR/missing.md', '--title', '次'],
    wrongSource('note', 'no such file: DIR/missing.md'),
  ],
  // Drafts are kept in a Record's folder, whose name has spaces
  [
    'note-space-missing',
    2,
    ['note', 'DIR/My Notes/next.md', '--title', '次'],
    wrongSource('note', 'no such file: DIR/My Notes/next.md'),
  ],
  [
    'note-relative-missing',
    2,
    ['note', 'missing-note.md', '--title', '次'],
    wrongSource('note', 'no such file: missing-note.md'),
  ],
  // Neither the step's name nor --first is the source
  [
    'note-step-missing',
    2,
    ['note', 'DIR/missing.md', '--step', '二', '--first'],
    wrongSource('note', 'no such file: DIR/missing.md'),
  ],
  ['explain-none', 2, ['explain', '--title', '次'], wrongSource('explain', NO_SOURCE)],
  ['note-none', 2, ['note', '--title', '次'], wrongSource('note', NO_SOURCE)],
  // What dw pause refuses
  [
    'pause-place',
    2,
    ['pause', 'cart', '--at', 'bad', '--title', '保存', '--meaning', 'DIR/meaning.md'],
    'dw pause: invalid place (bad) or empty meaning file (DIR/meaning.md). Fix: check --at <file>:<line> and --meaning <file>.\n',
  ],
  [
    'pause-meaning',
    2,
    ['pause', 'cart', '--at', 'src/store.ts:42', '--title', '保存', '--meaning', 'DIR/missing.md'],
    'dw pause: invalid place (src/store.ts:42) or empty meaning file (DIR/missing.md). Fix: check --at <file>:<line> and --meaning <file>.\n',
  ],
  [
    'pause-option-name',
    2,
    ['pause', '--first', '--at', 'src/store.ts:42', '--title', '保存', '--meaning', 'DIR/meaning.md'],
    `dw pause: "--first" is no session's name: the session comes first.\n${FORM}`,
  ],
  // Options that show no page and no Note
  ['progress', 2, ['explain', '--progress'], notAStep('explain --progress')],
  ['note-progress', 2, ['note', 'one; two', '--progress'], notAStep('note one; two --progress')],
  // Values
  ['title-value', 2, ['note', 'one; two', '--title'], wrongWords('note', '--title needs a value')],
  // Taken for the Note's text, the word would replace the text before it (issue 300)
  ['unknown-option', 2, ['note', 'one; two', '--kept'], wrongWords('note', 'no such option: --kept')],
  ['title-empty', 2, ['note', 'one; two', '--title', ''], wrongWords('note', '--title needs a value')],
  ['explain-title-empty', 2, ['explain', '-', '--title', ''], wrongWords('explain', '--title needs a value')],
  [
    'local-missing',
    2,
    ['note', 'one; two', '--local', BLOB, 'DIR/missing.ts'],
    `dw: --local needs a GitHub blob URL and a readable local file\n${wrongWords('note', 'the --local pair above cannot be read')}`,
  ],
  [
    'planned-missing',
    2,
    ['note', 'one; two', '--step', '二', '--first', '--planned', 'DIR/missing.txt'],
    wrongWords('note', 'no such file: DIR/missing.txt'),
  ],
  // Both go with --code
  [
    'note-in',
    2,
    ['note', 'one; two', '--in', 'w-9'],
    wrongWords('note', '--in goes with --code, which a prepared Note does not take'),
  ],
  [
    'note-match',
    2,
    ['note', 'one; two', '--match', 'DIR/meaning.md'],
    wrongWords('note', '--match goes with --code, which a prepared Note does not take'),
  ],
  // Options that dw note refuses together, or for their form
  [
    'note-keep-step',
    2,
    ['note', 'one; two', '--keep', '--step', '二'],
    wrongWords(
      'note',
      '--step and --keep do not go together: a step gives way to the next step (the Stepper shows it again), an answer to a question is kept',
    ),
  ],
  ['note-first-alone', 2, ['note', 'one; two', '--first'], wrongWords('note', GO_WITH_STEP)],
  ['note-replace-alone', 2, ['note', 'one; two', '--replace', '2'], wrongWords('note', GO_WITH_STEP)],
  ['note-place-alone', 2, ['note', 'one; two', '--place', 'a.ts:3'], wrongWords('note', GO_WITH_STEP)],
  [
    'note-planned-alone',
    2,
    ['note', 'one; two', '--planned', 'DIR/meaning.md'],
    wrongWords('note', GO_WITH_STEP),
  ],
  [
    'note-first-replace',
    2,
    ['note', 'one; two', '--step', '二', '--first', '--replace', '2'],
    wrongWords('note', '--first starts a new run, which has no step to --replace'),
  ],
  [
    'note-planned-replace',
    2,
    ['note', 'one; two', '--step', '二', '--planned', 'DIR/meaning.md', '--replace', '1'],
    wrongWords('note', '--planned goes with the first step of a run, which has no step to --replace'),
  ],
  [
    'note-replace-form',
    2,
    ['note', 'one; two', '--step', '二', '--replace', 'x'],
    wrongWords('note', '--replace takes the number of a step of this run, not "x"'),
  ],
  [
    'note-anchor-form',
    2,
    ['note', 'one; two', '--anchor', '1,2'],
    wrongWords('note', '--anchor takes X,Y,W,H: screen points from the top-left corner'),
  ],
  [
    'note-width-form',
    2,
    ['note', 'one; two', '--width', 'wide'],
    wrongWords('note', '--width takes a number of points'),
  ],
  // What the page holds, given on standard input and as a file (issue 80)
  ['explain-values', 2, ['explain', '-', '--title', '合計'], WRONG_VALUES],
  ['explain-values-file', 2, ['explain', 'DIR/wrong.md'], WRONG_VALUES],
]

// Value: protects=issues 172 and 197: a step that cannot run as given is refused before its Dialog opens, not after the user
//   read and pressed 次へ. The line behind it offers the text inline for a refusal of the source alone
//   fails_when=the Dialog opens with such a step, which fails or shows nothing new at 次へ; or every refusal offers the text
//   inline, which changes nothing for the other words
//   no_claim=the form of --page, which dw explain checks at 次へ, and what only the run or the IDE can tell
test.each(REFUSED)('wait-user --then: %s (exit %i)', async (_name, wanted, words, said) => {
  // Arrange
  const { scratch } = dialogWalkthrough()
  const inFolder = (text: string): string => text.replaceAll('DIR', scratch.folder)
  scratch.writeAt(path.join(scratch.folder, 'meaning.md'), 'この行で注文を保存します。\n')
  const wrong = scratch.writeAt(path.join(scratch.folder, 'wrong.md'), WRONG_PAGE)
  // Act
  const { status, output } = await scratch.start(
    ['wait-user', '--next', '--then', ...words.map(inFolder)],
    // A Dialog that opens all the same ends its wait at once
    { env: { DW_ASK_WAIT: '0' }, inputFrom: { file: wrong } },
  ).done
  // Assert
  expect([status, output]).toEqual([wanted, inFolder(said)])
  expect(dialogOf(scratch)).toBeUndefined()
})

// Value: protects=issue 80: only a Next dialog arms a step: a new one, or the one that is open
//   fails_when=the answer of an approval, or of a step that the user does, could run it; or a refusal leaves a Dialog or a
//   waiter behind
test('wait-user refuses --then without --next, with no Dialog open and on an open Dialog that is no Next dialog, and leaves the Dialog as it was', async () => {
  // Arrange
  const question = '{"id": "1-1", "text": "続けますか", "ok": "続ける", "no": "キャンセル"}\n'
  const refusal = async (dialog: string | undefined, ...args: string[]): Promise<unknown[]> => {
    const { scratch } = dialogWalkthrough()
    stepIs(scratch)
    if (dialog !== undefined) scratch.write('ask.json', dialog)
    const { status, output } = await scratch.dw(...args, '--until-answered', '--then', 'note', 'next')
    return [status, output, scratch.read('ask.json'), scratch.read('ask-waiter'), received(scratch)]
  }
  // Act
  const plain = await refusal(undefined, 'wait-user', 'ログインしてください')
  const noneOpen = await refusal(undefined, 'wait-user', '--wait')
  const notReading = await refusal(question, 'wait-user', '--wait')
  // Assert
  const said = 'dw wait-user: --then needs a Next dialog'
  expect([plain, noneOpen, notReading]).toEqual([
    [
      2,
      `${said}. Fix: use --next before --then, or --wait for the Dialog that is open.\n`,
      undefined,
      undefined,
      undefined,
    ],
    [
      77,
      'dw: no pending question to wait for. A press while nobody waited comes as a message of the HUD: read it, or go on from what the HUD shows now\n',
      undefined,
      undefined,
      undefined,
    ],
    [
      2,
      `${said}, and the Dialog that is open is none. Fix: run the step after the answer yourself.\n`,
      question,
      undefined,
      undefined,
    ],
  ])
})
