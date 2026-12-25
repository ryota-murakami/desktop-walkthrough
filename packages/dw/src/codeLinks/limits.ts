import path from 'node:path'

import type { Dw } from '../dw.ts'
import { readPlain } from '../os/files.ts'

/** The longest limit that is taken, in seconds */
const LONGEST = 300

/**
 * A limit out of the environment, in ms: digits, or digits after a point as well, above 0 and at most 300 s. FALLBACK
 * stands for anything else: a limit of 0 would end every call before it began.
 */
function limit(dw: Dw, name: string, fallback: number): number {
  const given = dw.env[name] ?? ''
  const seconds = /^[0-9]{1,6}(?:\.[0-9]{1,6})?$/.test(given) ? Number(given) : 0
  return (seconds > 0 && seconds <= LONGEST ? seconds : fallback) * 1000
}

/** How long one gh call may take. */
export function githubLimit(dw: Dw): number {
  return limit(dw, 'DW_CODE_WAIT', 10)
}

/** How long one git call may take. */
export function gitLimit(dw: Dw): number {
  return limit(dw, 'DW_CODE_GIT_WAIT', 5)
}

/**
 * How long the search for the names that a text leaves plain may take. The agent waits for it at every Note and page, and
 * issue 80 allows `dw` and the HUD 1 s in a bench sample. The usual search takes 0.3 s.
 */
export function namesLimit(dw: Dw): number {
  return limit(dw, 'DW_CODE_NAMES_WAIT', 1)
}

/**
 * When the reading of code that starts now has to end, in ms since 1970 (`DW_CODE_BUDGET`, 20 s).
 *
 * A command that reads several pages takes it once, for all of them: dw explain --rebuild and dw resume.
 */
export function codeDeadline(dw: Dw): number {
  return dw.now() + limit(dw, 'DW_CODE_BUDGET', 20)
}

/** Whether Code previews are on: `explain.codePreview` in settings.json, on when it is absent or cannot be read. */
export function codePreviewsOn(dw: Dw): boolean {
  const found = readPlain(path.join(dw.paths.home, 'settings.json'))
  if (found.kind !== 'read') return true
  try {
    const settings: unknown = JSON.parse(found.bytes.toString('utf8'))
    if (typeof settings !== 'object' || settings === null) return true
    const on = (settings as Record<string, unknown>)['explain.codePreview']
    return on !== 0 && on !== false
  } catch {
    return true
  }
}
