import { spawn } from 'node:child_process'
import type { Readable, Writable } from 'node:stream'
import { setTimeout as sleep } from 'node:timers/promises'

import { signalGroup, statusOf } from '../../../dw/src/os/run.ts'
import type { Stream } from '../gui/lock.ts'

/** The status of a command that reached its limit. */
export const AT_LIMIT = 142

/** A command that runs in a process group of its own. */
export interface Supervised {
  pid: number | undefined
  stdin: Writable | null
  stdout: Readable | null
  /** Its own status, 142 at the limit, 127 when it could not be run. */
  done: Promise<number>
  /** Ends its whole group: TERM, and KILL after 2 s for what is left. Resolves once the group is seen gone. */
  end: () => Promise<void>
  runs: () => boolean
}

/**
 * Runs a command for `seconds` at most, in a process group of its own.
 *
 * At the limit, or when it is told to end, the whole group gets TERM, then KILL after 2 s, so no child of a command that
 * hangs lives on with the bench's files. A program the command leaves running on purpose (dw go leaves the HUD) stays,
 * unless the limit was hit.
 */
export function supervise(
  seconds: number,
  program: string,
  args: readonly string[],
  options: { stdio: Stream[]; env?: Record<string, string | undefined>; cwd?: string },
): Supervised {
  const child = spawn(program, args, {
    cwd: options.cwd,
    env: (options.env ?? process.env) as NodeJS.ProcessEnv,
    stdio: options.stdio,
    detached: true,
  })
  let atLimit = false
  let ending: Promise<void> | undefined
  const { pid } = child
  const end = (): Promise<void> => (ending ??= endGroup(pid))
  const limit = setTimeout(() => {
    atLimit = true
    void end()
  }, seconds * 1000)
  let over = pid === undefined
  const done = new Promise<number>((resolve) => {
    child.on('error', () => {
      over = true
      clearTimeout(limit)
      resolve(127)
    })
    child.on('exit', async (code, signal) => {
      over = true
      clearTimeout(limit)
      await ending
      resolve(atLimit ? AT_LIMIT : statusOf(code, signal))
    })
  })
  return { pid, stdin: child.stdin, stdout: child.stdout, done, end, runs: () => !over }
}

async function endGroup(pid: number | undefined): Promise<void> {
  if (pid === undefined) return
  for (const signal of ['SIGTERM', 'SIGKILL'] as const) {
    signalGroup(pid, signal)
    for (let look = 0; look < 40 && groupRuns(pid); look++) await sleep(50)
    if (!groupRuns(pid)) return
  }
}

/** Whether a process of the group that PID leads is there. */
function groupRuns(pid: number): boolean {
  try {
    process.kill(-pid, 0)
    return true
  } catch (error) {
    // macOS answers EPERM for a group whose processes have all ended and were not reaped
    return false
  }
}
