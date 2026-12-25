import { closeSync, constants, fstatSync, openSync, writeSync } from 'node:fs'
import { TIMING, isFolder } from './state.ts'

/**
 * `timing_mark` of scripts/dw: one line in timing/dw.tsv.
 *
 * Never fails its caller and never waits: no link is followed, and a pipe put there does not block.
 * Called by main.ts as the command begins and as it ends.
 */
export function timingMark(event: 'dw.in' | 'dw.out'): void {
  if (!isFolder(TIMING)) return
  const { O_WRONLY, O_APPEND, O_CREAT, O_NONBLOCK, O_NOFOLLOW } = constants
  try {
    const file = openSync(`${TIMING}/dw.tsv`, O_WRONLY | O_APPEND | O_CREAT | O_NONBLOCK | O_NOFOLLOW, 0o600)
    if (fstatSync(file).isFile()) writeSync(file, `${Date.now()}\t${event}\t\n`)
    closeSync(file)
  } catch {
    // The log is never the reason a command fails
  }
}
