import { spawnSync } from 'node:child_process'

/** The screen session of this user, as launchctl names it. */
export const DOMAIN = `gui/${process.getuid?.()}`

/** Whether launchctl with these arguments ends with 0. What it prints goes nowhere. */
export function launchctl(...args: string[]): boolean {
  return spawnSync('launchctl', args, { stdio: 'ignore' }).status === 0
}

/** Whether this process is in the screen session itself. */
export function inScreenSession(): boolean {
  const { stdout } = spawnSync('launchctl', ['managername'], { encoding: 'utf8' })
  return stdout?.trimEnd() === 'Aqua'
}

/**
 * The processes that the processes PIDS started, and those that these started, to the last one.
 *
 * Called where a signal to the first process would not reach what it started in process groups of their own.
 */
export function descendants(...pids: number[]): number[] {
  const { stdout } = spawnSync('ps', ['-axo', 'pid=,ppid='], { encoding: 'utf8' })
  const children = new Map<number, number[]>()
  for (const line of (stdout ?? '').split('\n')) {
    const [pid, parent] = line.trim().split(/\s+/).map(Number)
    if (!pid || parent === undefined) continue
    children.set(parent, [...(children.get(parent) ?? []), pid])
  }
  const seen = new Set(pids)
  const found: number[] = []
  const next = [...pids]
  for (let pid = next.shift(); pid !== undefined; pid = next.shift()) {
    for (const child of children.get(pid) ?? []) {
      if (seen.has(child)) continue
      seen.add(child)
      found.push(child)
      next.push(child)
    }
  }
  return found
}

/** Sends a signal to each process. One that is gone is no error. */
export function signalEach(pids: readonly number[], signal: NodeJS.Signals): void {
  for (const pid of pids) {
    try {
      process.kill(pid, signal)
    } catch {
      // Gone already
    }
  }
}
