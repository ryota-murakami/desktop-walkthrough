import path from 'node:path'

import { runCommand } from '../compose.ts'
import type { Dw } from '../dw.ts'
import { isFile } from '../os/files.ts'
import { objectOf, readObject } from '../os/json.ts'

/**
 * Ends one Debug session, or every session without a name. Gives the status.
 *
 * Comes with the debug lane (issue 306): until then the `dw debug end` that is there runs as a program of its own.
 *
 * @param options.forget - Drops the record as it is.
 */
export function endDebugSessions(
  dw: Dw,
  { name = '', forget = false }: { name?: string; forget?: boolean } = {},
): Promise<number> {
  return runCommand(dw, 'debug', ['end', ...(name === '' ? [] : [name]), ...(forget ? ['--forget'] : [])])
}

/**
 * Whether the end of a session, or of all of them without a name, can close a Debug browser, which needs a demonstration.
 *
 * browser.json can belong to another session than the one named. An owner that is not known, or a file that cannot be read,
 * counts as a browser. Called by the dispatcher for dw end and dw clear.
 */
export function debugBrowserRuns(dw: Dw, name = ''): boolean {
  const isRecorded = isFile(path.join(dw.paths.home, 'debug/browser.json'))
  const file = path.join(dw.paths.home, 'debug/sessions.json')
  if (!isFile(file)) return isRecorded
  const sessions = readObject(file)
  if (!sessions) return true
  const named = name === '' ? undefined : objectOf(sessions[name])
  if (named) return hasBrowser(named)
  return isRecorded || Object.values(sessions).some((one) => hasBrowser(objectOf(one)))
}

const hasBrowser = (session: Record<string, unknown> | undefined): boolean =>
  !session || (session['ideBrowser'] ?? null) !== null || (session['ideBrowserProfile'] ?? null) !== null
