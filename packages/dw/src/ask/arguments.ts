import type { Dw } from '../dw.ts'
import { die, Exit } from '../exit.ts'
import { writeWhere } from '../session/surfaces.ts'

/** The two commands that show a Dialog. */
export type DialogKind = 'ask' | 'wait-user'

/** What dw ask or dw wait-user was asked, before anything of it is checked. */
export interface DialogArguments {
  /** The words of the Dialog */
  text: string
  /** --wait alone: wait for the Dialog that is open */
  again: boolean
  /** The labels of the two answers, undefined when none was given */
  ok: string | undefined
  no: string | undefined
  /** The labels of the feedback buttons */
  buttons: string[]
  /** `X,Y,W,H` as it was given, '' for none */
  anchor: string
  noAnchor: boolean
  /** A Next dialog: 次へ alone, in dw's own words */
  next: boolean
  /** The Dialog names the current step of the section's run */
  ofStep: boolean
  /** The question whether a Note may show beside code, in dw's own words */
  note: boolean
  /** No time limit of its own */
  untilAnswered: boolean
  /** The words behind --then: the prepared step */
  stepWords: string[] | undefined
}

/** What is said for an option without its value. */
const VALUED = {
  '--ok': '--ok needs a label',
  '--no': '--no needs a label',
  '--button': '--button needs a label',
  '--anchor': '--anchor needs X,Y,W,H',
}

/** Said to an agent that still has the manual from before issue 354. */
const readIsGone = (dw: Dw): string =>
  `dw wait-user: --read is gone: a Dialog holds no text to read. Fix: ${writeWhere(dw, 'the text')}, then dw wait-user --next [--step] [--until-answered] [--then …] where the user has to press 次へ.`

/** Said to an agent that still has the manual from before issue 382. */
const BANNER_IS_GONE = 'dw ask: --banner is gone: the surface has one name, Note. Fix: dw ask --note'

const isValued = (word: string): word is keyof typeof VALUED => Object.hasOwn(VALUED, word)

/**
 * Reads the arguments of dw ask and dw wait-user. Ends the command for an option without its value, and for one that is gone.
 *
 * Everything behind --then belongs to the step. A word that is no option is a word of the Dialog.
 */
export function dialogArguments(dw: Dw, args: readonly string[]): DialogArguments {
  const flags = new Set<string>()
  const values: Partial<Record<keyof typeof VALUED, string>> = {}
  const buttons: string[] = []
  let text = ''
  let stepWords: string[] | undefined
  for (let at = 0; at < args.length; at++) {
    const word = args[at]!
    if (word === '--then') {
      stepWords = args.slice(at + 1)
      break
    }
    if (isValued(word)) {
      const value = args[++at] || die(VALUED[word])
      if (word === '--button') buttons.push(...value.split('\n'))
      else values[word] = value
    } else if (word === '--read') throw new Exit(2, readIsGone(dw))
    else if (word === '--banner') throw new Exit(2, BANNER_IS_GONE)
    else if (['--no-anchor', '--next', '--until-answered', '--step', '--note'].includes(word)) flags.add(word)
    else text = text === '' ? word : `${text} ${word}`
  }
  return {
    text,
    again: text === '--wait',
    ok: values['--ok'],
    no: values['--no'],
    buttons,
    anchor: values['--anchor'] ?? '',
    noAnchor: flags.has('--no-anchor'),
    next: flags.has('--next'),
    ofStep: flags.has('--step'),
    note: flags.has('--note'),
    untilAnswered: flags.has('--until-answered'),
    stepWords,
  }
}
