import { spawn } from 'node:child_process'
import path from 'node:path'

import type { Dw } from '../dw.ts'
import { firstLine, isProgram, remove, replaceFile, works } from '../os/files.ts'
import { existsInGroup } from '../os/process.ts'
import { signalGroup, statusOf } from '../os/run.ts'
import type { PreparedWait } from '../session/preparedStep.ts'
import type { PreparedStep } from './step.ts'
import { STEP_KILL_AFTER_MS, WATCHER } from './watcher.ts'

/** A prepared step that runs, with everything it started: a process group of its own. */
export interface StepGroup {
  /** Its exit status, once it has ended by itself or was ended */
  ended: Promise<number>
  hasEnded: () => boolean
  /** Ends the whole group: TERM, and KILL 100 ms later. Nothing for a step that has ended by itself */
  end: () => Promise<void>
}

/**
 * Starts the step in a process group of its own, and tells the HUD so in bridge/acting: Stop stays on the bar until the
 * step has ended (`preparedStepIsActing` in hud/Pending.swift).
 *
 * Why not `dw.run`: Stop has to end what the step started too, also a wait for an IDE that has many seconds left, and the
 * step has to go with this process however it goes. `watchStep` leads the group. Called at 次へ alone.
 */
export function startStep(dw: Dw, wait: PreparedWait, step: PreparedStep): StepGroup {
  const bundle = path.join(dw.paths.plugin, 'packages/dw/dist/dw.mjs')
  const program = path.join(dw.paths.plugin, 'scripts/dw')
  const env = {
    ...dw.env,
    DW_WAIT_OWNER: wait.owner,
    DW_WAIT_GENERATION: wait.generation,
    DW_INBOX_BASE: String(wait.inbox),
  }
  const { input } = step
  // A wait can last for hours, and the version manager may have removed the Node that it runs on
  const node = isProgram(process.execPath) ? process.execPath : dw.tools.NODE_BIN
  const watcher = spawn(node, [bundle, WATCHER, String(process.pid), program, step.kind, ...step.args], {
    env,
    detached: true,
    // The last one is held until this process ends: its end is the watcher's sign
    stdio: [
      Buffer.isBuffer(input) ? 'pipe' : input === 'given' ? 'inherit' : 'ignore',
      'inherit',
      'inherit',
      'pipe',
    ],
  })
  // A step that ends before it has read its input is no error of the wait's
  watcher.stdin?.on('error', () => {})
  if (Buffer.isBuffer(input)) watcher.stdin?.end(input)
  watcher.stdio[3]?.on('error', () => {})
  let over = false
  const ended = new Promise<number>((resolve) => {
    const finish = (status: number): void => {
      over = true
      resolve(status)
    }
    watcher.on('error', (error) => {
      dw.err(
        `dw: the --then step did not start (${error.message}).\nFix: 次へ closed its Dialog: run the step yourself (dw ${step.kind} …).\n`,
      )
      finish(126)
    })
    watcher.on('exit', (code, signal) => finish(statusOf(code, signal)))
  })
  const { pid } = watcher
  const acting = path.join(dw.paths.bridge, 'acting')
  if (pid !== undefined) works(() => replaceFile(acting, `${pid}\n`))
  void ended.then(() => {
    // A newer step may own the marker by now
    if (firstLine(acting) === String(pid)) works(() => remove(acting))
  })
  const end = async (): Promise<void> => {
    if (over) return
    signalGroup(pid, 'SIGTERM')
    // A clock that a change of the time does not move: set back, the wall clock would hold the KILL until it caught up
    const limit = performance.now() + STEP_KILL_AFTER_MS
    while (existsInGroup(pid) && performance.now() < limit) await dw.sleep(5)
    signalGroup(pid, 'SIGKILL')
    await ended
  }
  return { ended, hasEnded: () => over, end }
}
