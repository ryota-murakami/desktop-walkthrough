import type { Dw } from '../dw.ts'
import { die } from '../exit.ts'
import { isFile, remove, works } from '../os/files.ts'
import { objectOf, readObject } from '../os/json.ts'
import { yieldToUser } from '../session/gate.ts'
import { runDebug } from './program.ts'
import { debugFile } from './state.ts'

/** `dw debug end [<name>] [--forget]`. */
export function end(dw: Dw, args: string[]): Promise<number> {
  let name = ''
  let forget = false
  for (const word of args) {
    if (word === '--forget') forget = true
    else if (word.startsWith('-')) die(`dw debug end: no such option: ${word}`)
    else if (word === '') {
      die('dw debug end: an empty session name (with no name at all, every session is ended)')
    } else if (name !== '') die('dw debug end: one session name at a time, or none for all of them')
    else name = word
  }
  return endDebugSessions(dw, { name, forget })
}

/**
 * Ends one Debug session: its own breakpoints go, the session is stopped, and the run configuration that dw wrote is
 * deleted. With no name it ends every session, and the state files go. Gives the status.
 *
 * A session that the IDE could not be told to end keeps its record, so the command can be run again. The Debug browser is
 * the Chrome that an IDE opened: it closes with the IDE's session, and packages/debug closes one that the IDE left open. It
 * waits for no typing, as nothing here needs the keyboard; a browser that may close needs the user's yes
 * (`debugBrowserRuns`). Called by dw debug end, and by dw end and dw clear for every session.
 *
 * @param options.forget - Drops the record as it is.
 */
export async function endDebugSessions(
  dw: Dw,
  { name = '', forget = false }: { name?: string; forget?: boolean } = {},
): Promise<number> {
  if (dw.call.demonstration !== '') yieldToUser(dw)
  const args = ['end', ...(name === '' ? [] : [name]), ...(forget ? ['--forget'] : [])]
  const { status } = await runDebug(dw, args, { stdout: 'inherit' })
  if (status === 75 || status === 130 || name !== '') return status
  // A session that could not be ended keeps its record, and what belongs to its Pause stays with it
  if (status !== 0 && isFile(debugFile(dw, 'sessions.json'))) return status
  works(() => remove(debugFile(dw, 'browser-window'), debugFile(dw, 'note-pause')))
  return status
}

/**
 * Whether the end of a session, or of all of them without a name, can close a Debug browser, which needs a demonstration.
 *
 * browser.json can belong to another session than the one named. An owner that is not known, or a file that cannot be read,
 * counts as a browser. Called by the dispatcher for dw debug end, dw end and dw clear.
 */
export function debugBrowserRuns(dw: Dw, name = ''): boolean {
  const isRecorded = isFile(debugFile(dw, 'browser.json'))
  const file = debugFile(dw, 'sessions.json')
  if (!isFile(file)) return isRecorded
  const sessions = readObject(file)
  if (!sessions) return true
  const named = name === '' ? undefined : objectOf(sessions[name])
  if (named) return hasBrowser(named)
  return isRecorded || Object.values(sessions).some((one) => hasBrowser(objectOf(one)))
}

const hasBrowser = (session: Record<string, unknown> | undefined): boolean =>
  !session || (session['ideBrowser'] ?? null) !== null || (session['ideBrowserProfile'] ?? null) !== null
