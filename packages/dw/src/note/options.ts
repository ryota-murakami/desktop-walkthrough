import { localPair, type LocalPair } from '../codeLinks/index.ts'
import type { Dw } from '../dw.ts'
import { die } from '../exit.ts'

/** The options of dw note that take a value: what is said when it is missing. */
const VALUED = {
  '--title': '--title needs a value',
  '--anchor': '--anchor needs X,Y,W,H',
  '--width': '--width needs a number',
  '--code': '--code needs <file>[:<from>[-<to>]]',
  '--in': '--in needs a w-ID',
  '--match': '--match needs a text file',
  '--step': "--step needs the step's name",
  '--replace': '--replace needs the number of a step',
  '--place': '--place needs where the code is (File.php:74)',
  '--planned': '--planned needs a file with the step names',
  '--step-key': '--step-key needs a key',
  '--step-expect': '--step-expect needs a number',
} as const

type Valued = keyof typeof VALUED

/** What dw note was asked. A value that was not given is ''. */
export interface NoteAsk {
  /** The Markdown, a file that holds it, or `-` for standard input */
  source: string
  title: string
  /** `X,Y,W,H` in points from the top-left corner of the screen */
  anchor: string
  noAnchor: boolean
  /** Points; '' for the usual width */
  width: string
  /** An answer that stays until the reader closes it */
  keep: boolean
  /** The lines to mark in the IDE first (dw code), whose rectangle becomes the anchor */
  code: string
  in: string
  match: string
  /** The step's name: the Note is one step of the section's run */
  step: string
  /** Starts a new run */
  first: boolean
  /** The number of the step to write again */
  replace: string
  place: string
  /** A file with the names of the run's steps */
  planned: string
  /** A name that makes a second call write the step again: a Pause of the debugger (dw debug show) */
  stepKey: string
  /** The number that Pause's page gave the step */
  stepExpect: string
  locals: LocalPair[]
  /** --clear: every Note for '', else the one with this id */
  clear: string | undefined
}

/** Reads the arguments of dw note. Ends the command for an option without its value, and for one it does not know. */
export function noteAsk(dw: Dw, args: readonly string[]): NoteAsk {
  const values: Record<Valued, string> = {
    '--title': '',
    '--anchor': '',
    '--width': '',
    '--code': '',
    '--in': '',
    '--match': '',
    '--step': '',
    '--replace': '',
    '--place': '',
    '--planned': '',
    '--step-key': '',
    '--step-expect': '',
  }
  const flags = new Set<string>()
  const locals: LocalPair[] = []
  let source = ''
  let clear: string | undefined
  for (let at = 0; at < args.length; at++) {
    const word = args[at]!
    const next = args[at + 1]
    if (isValued(word)) {
      if (!next) die(VALUED[word])
      values[word] = next
      at++
    } else if (word === '--local') {
      locals.push(localPair(dw, next, args[at + 2]))
      at += 2
    } else if (word === '--clear') {
      // Alone it removes every Note, and with the id dw note printed that one
      const hasId = next !== undefined && !next.startsWith('--')
      clear = hasId ? next : ''
      if (hasId) at++
    } else if (['--keep', '--first', '--no-anchor'].includes(word)) flags.add(word)
    else {
      const unknown = unknownOption(word)
      if (unknown !== undefined) die(`dw note: ${unknown}`)
      source = word
    }
  }
  return {
    source,
    title: values['--title'],
    anchor: values['--anchor'],
    noAnchor: flags.has('--no-anchor'),
    width: values['--width'],
    keep: flags.has('--keep'),
    code: values['--code'],
    in: values['--in'],
    match: values['--match'],
    step: oneLine(values['--step']),
    first: flags.has('--first'),
    replace: values['--replace'],
    place: oneLine(values['--place']),
    planned: values['--planned'],
    stepKey: values['--step-key'],
    stepExpect: values['--step-expect'],
    locals,
    clear,
  }
}

/**
 * What dw note says to an option it does not know; undefined for a word that can be the Note's text or its file.
 *
 * Why it exists: `--code=a.ts:3` once took the place of the file named before it, and the Note showed the option (issue 300).
 * A text that only begins as an option does (`--color=always keeps the colours`) is a text. Called for each word that is none of
 * dw note's options, also for a prepared Note before its Dialog opens.
 */
export function unknownOption(word: string): string | undefined {
  const [, name = '', value] = /^(--[a-z][a-z-]*)(=.*)?$/s.exec(word) ?? []
  if (name === '') return undefined
  // One of its own options with the value behind `=` is that option, also when the value has blanks
  if (isValued(name) || name === '--local')
    return `no such option: ${word} (${name} takes its value as the next word)`
  return value === undefined || !/\s/.test(value) ? `no such option: ${word}` : undefined
}

const isValued = (word: string): word is Valued => Object.hasOwn(VALUED, word)

/** A step's name and place show in a row, on the Next dialog and in a list on a Pause's page. */
const oneLine = (text: string): string => text.replace(/[\r\n\t]/g, ' ')

/** A step's name is its Note's title unless one is given. */
export const titleOf = (ask: NoteAsk): string => ask.title || ask.step

/** The options that `noteOptionsRefusal` judges together. */
export type NoteOptions = Pick<
  NoteAsk,
  | 'step'
  | 'keep'
  | 'first'
  | 'replace'
  | 'place'
  | 'planned'
  | 'stepKey'
  | 'stepExpect'
  | 'anchor'
  | 'width'
  | 'code'
  | 'noAnchor'
>

/**
 * What dw note refuses among its options before it reads anything; undefined when they can go together.
 *
 * One rule for dw note, and for the check of a prepared Note before its Dialog opens (issue 172).
 */
export function noteOptionsRefusal(options: NoteOptions): string | undefined {
  const { step, keep, first, replace, place, planned, stepKey, stepExpect, anchor, width, code } = options
  if (anchor !== '' && !/^-?[0-9]+(?:\.[0-9]+)?(?:,-?[0-9]+(?:\.[0-9]+)?){3}$/.test(anchor))
    return '--anchor takes X,Y,W,H: screen points from the top-left corner'
  if (options.noAnchor && (anchor !== '' || code !== ''))
    return '--no-anchor says that the text is about nothing on the screen: leave out --anchor and --code, or leave out --no-anchor'
  if (width !== '' && !/^[0-9]{1,5}$/.test(width)) return '--width takes a number of points'
  if (step === '') {
    return first || [replace, place, planned, stepKey, stepExpect].some((value) => value !== '')
      ? '--first, --replace, --place and --planned go with --step "<the step\'s name>"'
      : undefined
  }
  if (keep)
    return '--step and --keep do not go together: a step gives way to the next step (the Stepper shows it again), an answer to a question is kept'
  if (place !== '' && code !== '')
    return '--code gives the step its place (the lines dw marks): leave out --place'
  if (replace !== '' && !/^[1-9][0-9]?$/.test(replace))
    return `--replace takes the number of a step of this run, not "${replace}"`
  if (replace !== '' && first) return '--first starts a new run, which has no step to --replace'
  // A plan goes with a run that has no step yet, and --replace needs one
  if (replace !== '' && planned !== '')
    return '--planned goes with the first step of a run, which has no step to --replace'
  return undefined
}

/**
 * Whether this dw note marks lines in an IDE, which takes the keyboard and needs a demonstration.
 *
 * It reads the words as `noteAsk` does: a title that says `--code` is a title. Called by the dispatcher and by a Dialog that
 * is asked to run a prepared Note.
 *
 * @param args - What stands after `note`.
 */
export function opensCode(args: readonly string[]): boolean {
  for (let at = 0; at < args.length; at++) {
    const word = args[at]!
    if (word === '--code') return true
    if (word === '--local') at += 2
    else if (isValued(word)) at++
  }
  return false
}
