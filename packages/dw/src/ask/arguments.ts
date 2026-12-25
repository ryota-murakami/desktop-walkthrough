import { die } from '../exit.ts'

/** The two commands that show a Prompt card. */
export type CardKind = 'ask' | 'wait-user'

/** What dw ask or dw wait-user was asked, before anything of it is checked. */
export interface CardArguments {
  /** The words of the card */
  text: string
  /** --wait alone: wait for the card that is open */
  again: boolean
  /** The labels of the two answers, undefined when none was given */
  ok: string | undefined
  no: string | undefined
  /** The labels of the feedback buttons */
  buttons: string[]
  /** `X,Y,W,H` as it was given, '' for none */
  anchor: string
  noAnchor: boolean
  /** A reading card */
  read: boolean
  /** The card names the current step of the section's run */
  ofStep: boolean
  /** With the button Playground, or without it, whatever the card explains */
  playground: boolean | undefined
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

const isValued = (word: string): word is keyof typeof VALUED => Object.hasOwn(VALUED, word)

/**
 * Reads the arguments of dw ask and dw wait-user. Ends the command for an option without its value.
 *
 * Everything behind --then belongs to the step. A word that is no option is a word of the card.
 */
export function cardArguments(args: readonly string[]): CardArguments {
  const flags = new Set<string>()
  const values: Partial<Record<keyof typeof VALUED, string>> = {}
  const buttons: string[] = []
  let text = ''
  let playground: boolean | undefined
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
    } else if (word === '--playground' || word === '--no-playground') playground = word === '--playground'
    else if (['--no-anchor', '--read', '--until-answered', '--step'].includes(word)) flags.add(word)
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
    read: flags.has('--read'),
    ofStep: flags.has('--step'),
    playground,
    untilAnswered: flags.has('--until-answered'),
    stepWords,
  }
}
