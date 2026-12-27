import { execFileSync } from 'node:child_process'
import path from 'node:path'

import { PROCESS_LOOK_TIMEOUT_MS } from './constants'
import { isRecord } from './utils/isRecord'

/** Carries dw's interruption through attach rollback and each parallel session cleanup to main. */
export class DemonstrationInterrupted extends Error {
  constructor(readonly status: 75 | 130) {
    super('the demonstration ended')
  }
}

/**
 * Check the original dw act request before moving IDE focus, launching or closing a Debug browser.
 * The IDE may have waited for a reply since the dispatcher's last check. Ask dw to run its own
 * `yieldToUser` again so a new demonstration in the same turn cannot replace the original one.
 *
 * @throws DemonstrationInterrupted on Stop (130), a demonstration that ended or an unavailable check (75).
 */
export function requireDemonstration(): void {
  // Only dw dispatches a demonstration. Direct backend calls have no walkthrough.
  if (process.env['DW_DEBUG_DEMONSTRATION'] === undefined) return
  try {
    execFileSync(path.resolve(import.meta.dirname, '../../../scripts/dw'), ['--check-demonstration'], {
      stdio: ['ignore', 'ignore', 'inherit'],
      timeout: PROCESS_LOOK_TIMEOUT_MS,
    })
  } catch (error) {
    const status = isRecord(error) ? error['status'] : undefined
    // dw gives its own reason for a normal interruption. A failed recheck must also stop the command.
    if (status !== 75 && status !== 130) {
      process.stderr.write('dw: could not confirm the demonstration. Check the HUD and run dw act again.\n')
    }
    throw new DemonstrationInterrupted(status === 130 ? 130 : 75)
  }
}
