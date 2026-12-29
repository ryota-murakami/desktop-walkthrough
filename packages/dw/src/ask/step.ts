import { fstatSync } from 'node:fs'
import path from 'node:path'
import { isatty } from 'node:tty'

import { match } from 'ts-pattern'

import { localPair } from '../codeLinks/index.ts'
import { pauseArguments } from '../debug/pauseArguments.ts'
import type { Dw } from '../dw.ts'
import { contained, Exit } from '../exit.ts'
import { filterMarkdown, problemLines } from '../explain/filter.ts'
import { noteAsk, noteOptionsRefusal, opensCode, unknownOption } from '../note/options.ts'
import { isFile, readText, remove, replaceFile, works } from '../os/files.ts'
import { readStandardInput } from '../os/stdin.ts'
import { refuseWhenBothOff, refuseWhenOff } from '../session/surfaces.ts'
import type { DialogKind } from './arguments.ts'
import { valuesProblems } from './values.ts'

/** What a prepared step can be. */
export type StepKind = 'pause' | 'note' | 'explain'

const isStepKind = (word: string | undefined): word is StepKind =>
  word === 'pause' || word === 'note' || word === 'explain'

/** Where the step's standard input comes from: nowhere, what dw itself was given, or the bytes that dw has read of that. */
export type StepInput = 'none' | 'given' | Buffer

/** The command that 次へ on a Next dialog runs. */
export interface PreparedStep {
  kind: StepKind
  /** What stands behind the command */
  args: string[]
  /** The Markdown, its file, or `-` for standard input; '' for a Pause */
  source: string
  /** The source was a file when its Dialog opened: gone at 次へ, it is no text to show, whatever its name */
  wasFile: boolean
  input: StepInput
}

/** The words of the step, as the user would type them behind `dw`. */
const wordsOf = ({ kind, args }: Pick<PreparedStep, 'kind' | 'args'>): string => [kind, ...args].join(' ')

/**
 * Reads the words behind --then before the Dialog opens. Ends the command with 2 for a step that 次へ could not run: said now,
 * while the user has not read for it (issue 172).
 */
export async function preparedStep(
  dw: Dw,
  command: DialogKind,
  words: readonly string[],
): Promise<PreparedStep> {
  const [kind, ...args] = words
  // 次へ cannot authorize keyboard input
  if (kind === 'note' && opensCode(args)) {
    throw new Exit(
      2,
      'dw wait-user: --then note cannot open code. Fix: after the wait, run dw act before dw note --code.',
    )
  }
  if (command !== 'wait-user' || !isStepKind(kind)) throw new Exit(2, notAStep(words.join(' ')))
  // Before the user is asked to press for something that would not show
  match(kind)
    .with('note', () => refuseWhenOff(dw, 'dw wait-user --then note', 'banner'))
    .with('explain', () => refuseWhenOff(dw, 'dw wait-user --then explain', 'explainer'))
    .with('pause', () => refuseWhenBothOff(dw, 'dw wait-user --then pause', args.includes('--no-page')))
    .exhaustive()
  const source = await stepSource(
    dw,
    { kind, args, wasFile: false },
    {
      words: 'Fix: correct the step.\n',
      // Its text can come inline only in place of its source
      source: `Fix: correct the step, or give its text inline: --then ${kind} - <<'MD'.\n`,
    },
  )
  if (source === undefined) throw new Exit(2)
  if (source === '-' && isatty(0)) {
    // A background process group must never read from the user's terminal
    throw new Exit(
      2,
      `dw wait-user: --then ${kind} - needs redirected input. Fix: use a pipe, a heredoc or a Markdown file.`,
    )
  }
  const input = source === '-' ? await stepInput(kind) : 'none'
  if (kind === 'explain') checkPage(dw, source, input)
  return { kind, args, source, wasFile: isFile(source), input }
}

const notAStep = (words: string): string =>
  `dw wait-user: --then takes pause, note or explain, not "${words}".\nFix: run it after the answer yourself.`

/**
 * What the step gets on its standard input.
 *
 * A page that comes from a file (a heredoc is one in zsh and in macOS's bash) is read now, for `checkPage`, and handed on.
 * A pipe is left to the step: its writer may never end.
 */
async function stepInput(kind: StepKind): Promise<StepInput> {
  let isFileGiven = false
  works(() => (isFileGiven = fstatSync(0).isFile()))
  return kind === 'explain' && isFileGiven ? ((await readStandardInput()) ?? 'given') : 'given'
}

/** Options that clear, rebuild, hide, show or read progress, and a second --then: no prepared step takes them. */
const NOT_PREPARED = new Set([
  '--clear',
  '--clear-code',
  '--rebuild',
  '--hide',
  '--show',
  '--then',
  '--progress',
])

/** The options that take a value, by the command they belong to. */
const VALUED = {
  note: new Set([
    '--title',
    '--anchor',
    '--width',
    '--step',
    '--replace',
    '--place',
    '--planned',
    '--step-key',
    '--step-expect',
  ]),
  explain: new Set(['--title', '--page', '--record', '--over']),
}
const FLAGS = {
  note: new Set(['--keep', '--no-anchor', '--first']),
  explain: new Set(['--replace', '--back']),
}

/**
 * Checks a step's own words, and gives its source: `-`, a file, a Note's text, '' for a Pause. Undefined for a step that
 * cannot run as given, once that was said.
 *
 * The words are read as dw note and dw explain read them: a word an option takes as its value is never an option or the
 * source. The form of a page's --page is left to dw explain. Called before the Dialog opens, and again at 次へ, right before
 * the step starts: a file gone since then is no Note that shows its name (issue 172).
 *
 * @param fix - The line that says what to do: for a step whose words cannot run, and for one whose source cannot.
 */
export async function stepSource(
  dw: Dw,
  step: Pick<PreparedStep, 'kind' | 'args' | 'wasFile'>,
  fix: { words: string; source: string },
): Promise<string | undefined> {
  const { kind, args } = step
  if (kind === 'pause') {
    const isRight = await isTaken(dw, () => pauseArguments(dw, args))
    return isRight ? '' : undefined
  }
  const refuse = (why: string, what: string): undefined => {
    dw.err(`dw wait-user: --then ${kind} cannot run as given: ${why}.\n${what}`)
    return undefined
  }
  let source = ''
  for (let at = 0; at < args.length; at++) {
    const word = args[at]!
    if (NOT_PREPARED.has(word)) {
      dw.err(`${notAStep(wordsOf(step))}\n`)
      return undefined
    }
    if (word === '--local') {
      const [url, file] = [args[at + 1], args[at + 2]]
      if (file === undefined) return refuse('--local needs a GitHub blob URL and a local file', fix.words)
      if (!(await isTaken(dw, () => localPair(dw, url, file))))
        return refuse('the --local pair above cannot be read', fix.words)
      at += 2
    } else if (kind === 'note' && (word === '--in' || word === '--match')) {
      return refuse(`${word} goes with --code, which a prepared Note does not take`, fix.words)
    } else if (VALUED[kind].has(word)) {
      const value = args[++at]
      if (!value) return refuse(`${word} needs a value`, fix.words)
      if (word === '--planned' && !isFile(value)) return refuse(`no such file: ${value}`, fix.words)
    } else if (!FLAGS[kind].has(word)) {
      const unknown = kind === 'note' ? unknownOption(word) : undefined
      if (unknown !== undefined) return refuse(unknown, fix.words)
      source = word
    }
  }
  const refusal = kind === 'note' ? noteOptionsRefusal(noteAsk(dw, args)) : undefined
  if (refusal !== undefined) return refuse(refusal, fix.words)
  if (source === '') return refuse('no source: neither its text, a file nor -', fix.source)
  if (source !== '-' && !isFile(source) && (kind === 'explain' || step.wasFile || looksLikeFile(source)))
    return refuse(`no such file: ${source}`, fix.source)
  return source
}

/** Whether a check lets the words through. What it refuses them with is said. */
async function isTaken(dw: Dw, check: () => unknown): Promise<boolean> {
  const status = await contained(() => {
    check()
    return 0
  }, dw.err)
  return status === 0
}

/**
 * Whether a Note's source that is no file names one: a line that ends in .md and holds no white space (next.md), or begins
 * with / (drafts are kept in a Record's folder, whose name has spaces). Any other source is the Note's text, as dw note
 * reads it, also a line such as `# README.md`.
 */
const looksLikeFile = (source: string): boolean =>
  !source.includes('\n') && source.endsWith('.md') && (!/\s/.test(source) || source.startsWith('/'))

/**
 * Reads the audience markers and the values blocks of a prepared page, and ends the command with 2 for a page that dw
 * explain would refuse or that would show with a problem (issue 80).
 */
function checkPage(dw: Dw, source: string, input: StepInput): void {
  const file = source === '-' ? undefined : readText(source)
  // A page that comes through a pipe is not read here
  const text = Buffer.isBuffer(input) ? input.toString('utf8') : file
  if (text === undefined) return
  const page = filterMarkdown(text, 'hud')
  if (page.failed) {
    dw.err(problemLines('the page of --then explain', page.problems))
    throw new Exit(2, 'Fix: correct the audience markers, then run the command again.')
  }
  const problems = valuesProblems(page.text)
  if (problems.length === 0) return
  throw new Exit(
    2,
    `dw wait-user: the page of --then explain would show with ${problems.length} problem(s):\n${problems.map((one) => `  - ${one}\n`).join('')}Fix: correct the page, then run the command again. A values block stands right after its code block, and its rows count from 1 in that block; for a code link it starts with "@ <GitHub blob URL>".`,
  )
}

/** What `keepSource` did about a step's source: whether it was a file, or that the line could not be written. */
export type KeptSource = { wasFile: boolean } | 'not kept'

/**
 * Keeps a prepared Note's source that is a file with its Dialog, in ask-step-file (`<Dialog id> <source>`).
 *
 * Why: armed again with --wait after a message, the step still needs that file at 次へ, gone or not by then. A new Dialog
 * without such a file removes the line of the Dialog it replaces; dw start and dw end remove the file. Called under
 * .ask-lock by the dw that holds the open Dialog, before its Dialog or its waiter goes out, so a dw whose Dialog a newer one
 * replaced never writes over the newer Dialog's line.
 */
export function keepSource(
  dw: Dw,
  dialog: { id: string; isNew: boolean },
  step: PreparedStep | undefined,
): KeptSource {
  const file = path.join(dw.paths.home, 'ask-step-file')
  const line = `${dialog.id} ${step?.source ?? ''}`
  const isNote = step?.kind === 'note'
  if (isNote && step.wasFile) {
    return works(() => replaceFile(file, line)) ? { wasFile: true } : 'not kept'
  }
  if (dialog.isNew) works(() => remove(file))
  return { wasFile: !dialog.isNew && isNote && readText(file) === line }
}
