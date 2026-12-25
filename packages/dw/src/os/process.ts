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
