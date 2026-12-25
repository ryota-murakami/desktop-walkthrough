import path from 'node:path'

import type { Dw } from '../dw.ts'
import type { RunOptions, RunResult } from '../os/run.ts'
import { isFile, readBody } from '../os/files.ts'
import { stopOn } from '../session/state.ts'

/**
 * Runs agent-desktop in the session of the walkthrough, which is what draws the cursor overlay.
 *
 * Its standard output comes back; standard error reaches the agent unless OPTIONS say otherwise. Called for everything
 * that reads or moves another app.
 */
export function desktop(dw: Dw, args: readonly string[], options: RunOptions = {}): Promise<RunResult> {
  const session = readBody(path.join(dw.paths.home, 'ad_session'))
  const env = session === '' ? options.env : { ...options.env, AGENT_DESKTOP_SESSION: session }
  return dw.run(dw.tools.AGENT_DESKTOP_BIN, args, env ? { ...options, env } : options)
}

/**
 * Runs agent-desktop for LIMIT ms at most, and no longer than until the user presses Stop or types.
 *
 * Prints nothing and says nothing of the end: whether it did what it should is the caller's to look at, who gives way to
 * the user next. Called where agent-desktop goes on looking after its work is done (issue 244).
 */
export async function desktopFor(dw: Dw, limitMs: number, args: readonly string[]): Promise<void> {
  await desktop(dw, args, {
    stdout: 'ignore',
    stderr: 'ignore',
    limitMs,
    stopWhen: () => stopOn(dw) || isFile(path.join(dw.paths.home, 'typing')),
  })
}

/** The value of agent-desktop's answer, undefined when it is no single JSON object. */
export function answerOf(stdout: string): Record<string, unknown> | undefined {
  try {
    const value: unknown = JSON.parse(stdout)
    return typeof value === 'object' && value !== null && !Array.isArray(value)
      ? (value as Record<string, unknown>)
      : undefined
  } catch {
    return undefined
  }
}
