import { execFileSync } from 'node:child_process'

import { PROCESS_LOOK_TIMEOUT_MS } from '../constants'

/**
 * Reads when a process started, so that a pid kept in a file can be told from the same number given to
 * another program later. {@link isSameProcessAlive} asks it, and so does a command that writes its own
 * pid into `state.lock` or a session's record.
 *
 * @param pid - The process's id.
 * @returns
 * - The start as seconds since 1970, as `ps` reports it (its `lstart` column alone: no command line is read)
 * - `null` when no process has that id, or `ps` could not be asked
 * @example
 * processStartedAt(process.pid) // => 1797340000
 * processStartedAt(999_999_999) // => null
 */
export function processStartedAt(pid: number): number | null {
  let printed: string
  try {
    printed = execFileSync('/bin/ps', ['-o', 'lstart=', '-p', String(pid)], {
      encoding: 'utf8',
      // English month names and UTC: the text parses the same whatever the command's own locale and zone
      env: { LC_ALL: 'C', TZ: 'UTC' },
      stdio: ['ignore', 'pipe', 'ignore'],
      timeout: PROCESS_LOOK_TIMEOUT_MS,
    })
  } catch {
    return null
  }
  const started = Date.parse(`${printed.trim()} UTC`)
  return Number.isNaN(started) ? null : Math.round(started / 1000)
}
