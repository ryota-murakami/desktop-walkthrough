import { spawnSync } from 'node:child_process'

import type { Dw } from '../dw.ts'

/** `kill -0 pid`: whether a process of this user runs under the id, given as text out of a state file. */
export function isAlive(pid: string | number): boolean {
  const id = Number(pid)
  if (!Number.isInteger(id) || id <= 0) return false
  try {
    process.kill(id, 0)
    return true
  } catch {
    return false
  }
}

/**
 * Waits until none of the processes runs any more; a negative id is a process group. False when one is left at the end.
 *
 * Called after a signal, before what the process held is used again.
 */
export async function waitGone(dw: Dw, limitMs: number, ...ids: number[]): Promise<boolean> {
  const end = dw.now() + limitMs
  while (ids.some(exists)) {
    if (dw.now() >= end) return false
    await dw.sleep(50)
  }
  return true
}

function exists(id: number): boolean {
  try {
    process.kill(id, 0)
    return true
  } catch {
    return false
  }
}

/** Whether a process is left in the group that PID leads or led. */
export function existsInGroup(pid: number | undefined): boolean {
  return pid !== undefined && exists(-pid)
}

/** The processes of the group that PID leads, itself among them; none when it leads none. */
export function groupMembers(pid: number): number[] {
  const { stdout } = spawnSync('/bin/ps', ['-A', '-o', 'pid=,pgid='], { encoding: 'utf8' })
  return (stdout ?? '').split('\n').flatMap((line) => {
    const [member, group] = line.trim().split(/\s+/).map(Number)
    return member && group === pid ? [member] : []
  })
}

/**
 * Adds every process below the ones in FOUND, as `ps` gives their parents now. One whose parent ended before the first
 * call is not found.
 *
 * Called by `run` in a prepared step, where what a program started shares the group of the step (issue 193).
 */
export function withDescendants(found: Set<number>): void {
  if (found.size === 0) return
  const { stdout } = spawnSync('/bin/ps', ['-A', '-o', 'pid=,ppid='], { encoding: 'utf8' })
  const children = new Map<number, number[]>()
  for (const line of (stdout ?? '').split('\n')) {
    const [pid, parent] = line.trim().split(/\s+/).map(Number)
    if (pid && parent) children.set(parent, [...(children.get(parent) ?? []), pid])
  }
  // A Set gives what is added to it while it is walked
  for (const one of found) for (const child of children.get(one) ?? []) found.add(child)
}

/** Sends a signal to each process that is still there. */
export function signalAll(pids: Iterable<number>, signal: NodeJS.Signals): void {
  for (const pid of pids) {
    // 0 is the caller's own process group
    if (!(pid > 0)) continue
    try {
      process.kill(pid, signal)
    } catch {
      // Gone already
    }
  }
}
