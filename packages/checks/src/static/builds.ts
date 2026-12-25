import { realpathSync } from 'node:fs'

import { linesOf } from '../lib/files.ts'
import { git } from '../lib/git.ts'

/**
 * Finds a committed build (packages/<name>/dist) that a fresh one changed.
 *
 * Why: the HUD and dw load the builds as committed, so a fix in a source that was never built again would never run (eng
 * D4). Runs after the build of the workspace.
 *
 * @param note - Told that nothing was looked at: this copy lies inside another repository.
 */
export function committedBuilds(root: string, note: (line: string) => void): string[] {
  const top = git(root, ['rev-parse', '--show-toplevel']).stdout.trim()
  const here = realpathSync(root)
  if (top === '' || (here !== top && here !== `${top}/skills/desktop-walkthrough`)) {
    note(
      `skipped: this copy of the skill is not at the root or skills/desktop-walkthrough of its git repository (${top || 'none'})`,
    )
    return []
  }
  // A pathspec git expands: a build folder that is gone entirely is matched too
  const changed = git(root, ['status', '--porcelain', '--', ':(glob)packages/*/dist/**'])
  if (changed.status !== 0) return linesOf(changed.stderr)
  if (changed.stdout === '') return []
  return [
    ...linesOf(changed.stdout),
    'the committed build differs from a fresh one: commit packages/<name>/dist with its source (pnpm build rebuilds it)',
  ]
}
