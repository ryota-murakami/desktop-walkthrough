import type { Dw } from '../dw.ts'
import { Exit } from '../exit.ts'
import { fileSize, isFile } from '../os/files.ts'
import { sessionRecords } from './state.ts'

/** The place that a prepared explanation was written for. */
export interface ExpectedPlace {
  /** `<file>:<line>` as it was given with --at */
  at: string
  /** The same with the file's full path; undefined when its project is not known: it is then compared as reported */
  atFull: string | undefined
}

/** What dw pause was asked. */
export interface PauseArguments extends ExpectedPlace {
  /** The Debug session that runs on first */
  session: string
  title: string
  /** The file that says what the line does */
  meaning: string
  /** Nothing is resumed: the session's first Pause is waited for */
  first: boolean
  /** Without a page in the Explainer */
  noPage: boolean
}

const FORM = 'Fix: dw pause <session> --at <file>:<line> --title "<name>" --meaning <file>.'

/** The words that a session's name may have, as packages/debug takes them (SESSION_NAME). */
const SESSION_NAME = /^[A-Za-z0-9][A-Za-z0-9_-]*$/

const refuse = (reason: string, fix: string): never => {
  throw new Exit(2, `dw pause: ${reason}\n${fix}`)
}

/**
 * Reads and checks what stands after `dw pause`, before anything is asked of the IDE. Ends the command with 2, and the line
 * that says what to fix, for arguments that dw pause cannot run with.
 *
 * One check for dw pause, and for a Dialog that is asked to run a prepared Pause at 次へ (issue 172).
 */
export function pauseArguments(dw: Dw, args: readonly string[]): PauseArguments {
  const [session = '', ...rest] = args
  // An option in the place of the name (dw pause --first …) would else be refused by the IDE only after 次へ
  if (session !== '' && !SESSION_NAME.test(session))
    refuse(`"${session}" is no session's name: the session comes first.`, FORM)
  const values = { '--at': '', '--title': '', '--meaning': '' }
  const flags = new Set<string>()
  for (let at = 0; at < rest.length; at++) {
    const word = rest[at]!
    if (word === '--first' || word === '--no-page') flags.add(word)
    else if (word === '--at' || word === '--title' || word === '--meaning') {
      if (at + 1 >= rest.length) {
        throw new Exit(2, `dw pause: ${word} needs a value. Fix: supply it before continuing.`)
      }
      values[word] = rest[++at]!
    } else throw new Exit(2, `dw pause: unexpected argument ${word}. Fix: run dw for usage.`)
  }
  const { '--at': at, '--title': title, '--meaning': meaning } = values
  if (session === '' || title === '' || meaning === '')
    refuse('--title and --meaning are needed (dw debug show needs both).', FORM)
  if (!/^.+:[1-9][0-9]*$/.test(at) || !isFile(meaning) || fileSize(meaning) === 0) {
    throw new Exit(
      2,
      `dw pause: invalid place (${at}) or empty meaning file (${meaning}). Fix: check --at <file>:<line> and --meaning <file>.`,
    )
  }
  const flagged = { first: flags.has('--first'), noPage: flags.has('--no-page') }
  return { session, title, meaning, at, atFull: fullPlace(dw, at), ...flagged }
}

/**
 * The place with the file's full path: as it is given, or in the one watched project whose folder holds the file.
 *
 * Undefined when no folder holds it: the IDE can report a file that is not on this Mac. Refused when the folders of two
 * projects do, as --at then cannot tell which.
 */
function fullPlace(dw: Dw, at: string): string | undefined {
  if (at.startsWith('/')) return at
  const file = at.slice(0, at.lastIndexOf(':'))
  // One project once, whichever of its sessions names it. A record without a debugger session watches nothing: dw debug wait
  // passes over it too
  const holders = new Map<string, string>()
  for (const [session, { project, isWatched }] of sessionRecords(dw)) {
    if (isWatched && project !== '' && !holders.has(project) && isFile(`${project}/${file}`))
      holders.set(project, session)
  }
  const [first] = holders.keys()
  if (first === undefined) return undefined
  if (holders.size > 1) {
    const named = [...holders].map(([project, session]) => `${session}: ${project}`).join(', ')
    refuse(
      `${file} is a file of more than one watched project (${named}): --at cannot tell which.`,
      `Fix: give its full path: --at ${first}/${at}, or the other project's.`,
    )
  }
  return `${first}/${at}`
}

/**
 * Whether a session is paused where a prepared explanation was written for. Says it when not: the user may have resumed, or
 * another breakpoint came first.
 *
 * A place that is known in full is compared in full: the files of two projects at one relative place are two (issue 172).
 *
 * @param place - As the IDE's side reports it: relative to the session's project, or in full for a file outside it.
 * @param full - The same with the file's full path.
 */
export function isAtPlace(
  dw: Dw,
  session: string,
  { place, full }: { place: string; full: string },
  { at, atFull }: ExpectedPlace,
): boolean {
  if (atFull === undefined ? place === at : full === atFull) return true
  // The two read the same when only their projects differ
  const inFull = atFull !== undefined && place === at
  const [paused, expected] = inFull ? [full, atFull] : [place, at]
  dw.err(
    `dw pause ${session}: paused at ${paused}, expected ${expected}; no Note shown.\nFix: write the Note for ${paused}, or dw pause ${session} --first --at … again.\n`,
  )
  return false
}
