import path from 'node:path'

import type { Dw } from '../dw.ts'
import { die } from '../exit.ts'
import { clearUnkeptNote } from '../note/shown.ts'
import { readText } from '../os/files.ts'
import { readObject } from '../os/json.ts'
import { endDemonstration } from '../session/demonstration.ts'
import { gate, yieldToUser } from '../session/gate.ts'
import { runDebug } from './program.ts'
import { debugFile } from './state.ts'
import { LONGEST_WAIT, wait } from './wait.ts'

/**
 * `dw debug resume <name> [--wait SECONDS] [--keep-note]`: lets a paused session run on, and with --wait then waits for the
 * next Pause of any session, whose status it ends with.
 */
export async function resume(dw: Dw, args: string[]): Promise<number> {
  const { name, seconds, keepsNote } = resumeAsk(args)
  const resumed = await resumeSession(dw, name, keepsNote)
  if (resumed !== 0 || seconds === '') return resumed
  // A Stop pressed while the IDE was told to resume ends the command here: no wait is started after it
  yieldToUser(dw)
  await endDemonstration(dw)
  return wait(dw, ['--timeout', seconds])
}

function resumeAsk(args: readonly string[]): { name: string; seconds: string; keepsNote: boolean } {
  let name = ''
  let seconds = ''
  let keepsNote = false
  for (let at = 0; at < args.length; at++) {
    const word = args[at]!
    if (word === '--wait') seconds = args[++at] || die('--wait needs a number of seconds')
    else if (word === '--keep-note') keepsNote = true
    else if (name !== '') die(`dw debug resume: one session at a time (got ${name} and ${word})`)
    else name = word
  }
  if (name === '') die('usage: dw debug resume <name> [--wait SECONDS] [--keep-note]')
  // Before the session runs on: a bad number found afterwards would lose the Pause for nothing
  if (!/^[0-9]*$/.test(seconds)) die(`dw debug resume: --wait takes whole seconds, not "${seconds}"`)
  if (seconds.length > 5) die(`dw debug resume: --wait is ${LONGEST_WAIT} s at most`)
  return { name, seconds, keepsNote }
}

/**
 * Lets one paused session run on. The Note of its Pause goes unless KEEPSNOTE; one that shows another session's Pause stays
 * while that session sits there. An answer that the reader keeps (dw note --keep) is not about the Pause and stays.
 *
 * Called by dw debug resume and by dw pause.
 */
export async function resumeSession(dw: Dw, name: string, keepsNote = false): Promise<number> {
  await gate(dw)
  const { status } = await runDebug(dw, ['resume', name], { stdout: 'inherit' })
  if (status !== 0) return 1
  if (!keepsNote && !(await isNoteOfAnother(dw, name))) clearUnkeptNote(dw)
  return 0
}

/** Whose Pause the Note on screen shows, as dw debug show left it in note-pause. */
export interface NotedPause {
  session: string
  /** The Note's id */
  note: string
  /** `<file>:<line>`, '' in a file that an earlier dw wrote */
  place: string
}

/**
 * The text of note-pause: the session and the Note's id on the first line, the place alone on the second, as a file's name
 * keeps every byte and can begin with a space.
 */
export const notedPauseText = ({ session, note, place }: NotedPause): string =>
  `${session} ${note}\n${place}\n`

function notedPause(dw: Dw): NotedPause | undefined {
  const [first = '', second = ''] = (readText(debugFile(dw, 'note-pause')) ?? '').split('\n')
  // A file that an earlier dw wrote has the place on the first line, or none
  const [session = '', note = '', ...place] = first.trim().split(/\s+/)
  return session === '' || note === '' ? undefined : { session, note, place: second || place.join(' ') }
}

/**
 * Whether the Note on screen shows the Pause that another session than NAME still sits at.
 *
 * That session may run on by now, or sit at another line, once the user resumed it in the IDE: its Note then shows a Pause
 * that is over. So the IDE is asked, as dw debug status asks it. A Note that nobody recorded, or one written since, is not
 * another session's.
 */
async function isNoteOfAnother(dw: Dw, name: string): Promise<boolean> {
  const noted = notedPause(dw)
  if (!noted || noted.session === name) return false
  if (readObject(path.join(dw.paths.explain, 'note.json'))?.['id'] !== noted.note) return false
  const { stdout } = await runDebug(dw, ['status'], { stderr: 'ignore' })
  return stdout.split('\n').some((line) => sitsThere(line, noted))
}

/** Whether a line of dw debug status says that the session sits at its Note's place, or that this cannot be known now. */
function sitsThere(line: string, { session, place }: NotedPause): boolean {
  if (line.startsWith(`${session} unreachable `)) return true
  if (!line.startsWith(`${session} paused `)) return false
  const rest = line.slice(`${session} paused `.length)
  // Without a place the IDE comes next. A line with a place has `:<line>` before the IDE, also when the file is named
  // like one: `phpstorm "demo".ts:3 phpstorm "X" …`
  const hasNoPlace = /^(?:phpstorm|webstorm) "/.test(rest) && !/:[0-9]+ (?:phpstorm|webstorm) "/.test(rest)
  return hasNoPlace || place === '' || rest.startsWith(`${place} `)
}
