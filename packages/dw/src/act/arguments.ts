import { match } from 'ts-pattern'

import { die } from '../exit.ts'
import { missingValue } from '../narration/say.ts'
import { ACT_FORM } from '../session/demonstration.ts'
import { isWindowId } from '../windows/list.ts'
import type { Arrangement } from './screen.ts'

type Option = '--left' | '--right' | '--full' | '--as-is'

const isOption = (word: string): word is Option => ['--left', '--right', '--full', '--as-is'].includes(word)

/** The arguments of dw act: its line on the Status bar and the screen. */
export interface ActArguments {
  text: string
  arrangement: Arrangement
}

/**
 * Reads the arguments of dw act. Ends the command for a call that names no screen.
 *
 * Why the screen is asked for: the user watches a video or reads mail while the agent prepares, so whatever the agent saw
 * before is gone, and a demonstration began over another app (issue 244). Called by `act` before anything is taken away.
 */
export function actArguments(args: readonly string[]): ActArguments {
  let text = ''
  const named = new Map<Option, string>()
  for (let at = 0; at < args.length; at++) {
    const word = args[at]!
    if (isOption(word)) {
      named.set(word, args[++at] || die(`dw act: ${word} needs a value. Usage: ${ACT_FORM}`))
    } else if (word.startsWith('--')) {
      die(`dw act: no such option: ${word}. Usage: ${ACT_FORM}, or dw act --end`)
    } else if (word === '' || text !== '') {
      die(`dw act takes one text for the Status bar. Usage: ${ACT_FORM}, or dw act --end`)
    } else text = word
  }
  if (text === '') die(`usage: ${ACT_FORM}, or dw act --end`)
  const missing = missingValue(text)
  if (missing !== undefined)
    die(
      `dw act: a value is missing in the text (${missing}): nothing was changed. Say it again with the value in it`,
    )
  const arrangement = arrangementOf(named)
  if (arrangement.kind === 'halves' && arrangement.left === arrangement.right)
    die('dw act: --left and --right name the same window')
  for (const id of windowsOf(arrangement)) {
    if (!isWindowId(id)) die(`dw act: ${id} is no window id (dw windows lists them). Usage: ${ACT_FORM}`)
  }
  return { text, arrangement }
}

function arrangementOf(named: ReadonlyMap<Option, string>): Arrangement {
  const left = named.get('--left')
  const right = named.get('--right')
  const full = named.get('--full')
  const reason = named.get('--as-is')
  if (named.size === 0) {
    die(`dw act: name the screen the demonstration starts from, nothing was changed. Usage: ${ACT_FORM}`)
  }
  if (named.size === 1 && full !== undefined) return { kind: 'full', window: full }
  if (named.size === 1 && reason !== undefined) return { kind: 'asIs', reason }
  if (named.size !== 2 || left === undefined || right === undefined)
    die(`dw act takes --left with --right, or --full, or --as-is. Usage: ${ACT_FORM}`)
  const explainer = /^explainer(?::([1-9][0-9]))?$/.exec(right)
  return explainer
    ? { kind: 'explainer', left, percent: Number(explainer[1] ?? 50) }
    : { kind: 'halves', left, right }
}

/** The windows that an arrangement names, the one that keeps the keyboard first. */
export function windowsOf(arrangement: Arrangement): string[] {
  return match(arrangement)
    .with({ kind: 'halves' }, ({ left, right }) => [left, right])
    .with({ kind: 'explainer' }, ({ left }) => [left])
    .with({ kind: 'full' }, ({ window }) => [window])
    .with({ kind: 'asIs' }, () => [])
    .exhaustive()
}
