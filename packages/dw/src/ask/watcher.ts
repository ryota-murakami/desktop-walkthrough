import { spawn } from 'node:child_process'
import { Socket } from 'node:net'

import { signalGroup, statusOf } from '../os/run.ts'
import { SUPERSEDED } from '../session/preparedStep.ts'

/** The first argument that makes the bundle of dw the watcher of a prepared step instead of a command. */
export const WATCHER = '--watch-prepared-step'

/** The end of the socket whose other end the wait alone holds. */
const WAITER_SOCKET = 3

/** How long a step that got TERM has before KILL. A timer of Node goes by a clock that a change of the time does not move */
export const STEP_KILL_AFTER_MS = 100

/**
 * Runs a prepared step as its child, and ends the step's whole process group once the wait that started it is gone.
 *
 * Why it exists: a wait that KILL ends runs no clean-up, and its step would run on, through a wait for an IDE, a lock or a
 * read of its input (issue 172). The system closes the wait's end of the socket however the wait ends, so this needs no
 * look at a clock. It leads the group, leaves the TERM of the wait's own end to the step, and gives the step's status.
 * Started by `startStep` alone, as `node dw.mjs --watch-prepared-step <pid of the wait> <program> <arguments>`.
 */
export function watchStep([waiter = '', program = '', ...args]: readonly string[]): Promise<number> {
  process.on('SIGTERM', () => {})
  // The wait went while Node loaded, and launchd is the parent by then: the step does not start at all
  if (String(process.ppid) !== waiter) return Promise.resolve(SUPERSEDED)
  const socket = new Socket({ fd: WAITER_SOCKET, readable: true, writable: false })
  return new Promise((resolve) => {
    // In this process's group: a signal to the group reaches it
    const step = spawn(program, args, { stdio: 'inherit' })
    step.on('error', () => resolve(127))
    step.on('exit', (code, signal) => resolve(statusOf(code, signal)))
    const end = (): void => {
      signalGroup(process.pid, 'SIGTERM')
      // The step has ended, or it does not hear the TERM: what is left of its group goes, and this process with it
      step.removeAllListeners('exit').on('exit', killOwnGroup)
      setTimeout(killOwnGroup, STEP_KILL_AFTER_MS)
    }
    socket.on('error', () => {}).on('close', end)
    socket.resume()
  })
}

const killOwnGroup = (): void => signalGroup(process.pid, 'SIGKILL')
