import { isProcessAlive } from './isProcessAlive'
import { processStartedAt } from './processStartedAt'

/**
 * Tells whether the process that wrote its pid and start into a file still runs: a pid alone can be
 * another program's by now. `state.ts` asks it of a lock's holder, `cli.ts` of a session's attach.
 *
 * @param pid - The recorded process id.
 * @param startedAt - Its recorded start ({@link processStartedAt}); `null` or `undefined` when none was recorded.
 * @returns
 * - `false` when no process has that id, or the one that has it started at another time
 * - `true` otherwise, also when no start was recorded or the start cannot be read now (the pid alone decides)
 * @example
 * isSameProcessAlive(process.pid, processStartedAt(process.pid)) // => true
 * isSameProcessAlive(process.pid, 1)                             // => false
 */
export function isSameProcessAlive(pid: number, startedAt: number | null | undefined): boolean {
  if (!isProcessAlive(pid)) return false
  if (startedAt === null || startedAt === undefined) return true
  const startedNow = processStartedAt(pid)
  return startedNow === null || startedNow === startedAt
}
