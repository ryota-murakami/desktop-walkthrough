import path from 'node:path'

import type { Dw } from '../dw.ts'
import { isProgram } from '../os/files.ts'
import { toolNames } from '../os/tools.ts'

/**
 * Whether every program that scripts/tools names is there; false with the first missing one said.
 *
 * The names are read from that file, so the list stays in one place. The checks name their stand-ins in a file of their own,
 * scripts/test-tools: with that one, only its names count. Called by dw go and dw doctor before they start any of them.
 */
export function toolsAreThere(dw: Dw): boolean {
  const { plugin } = dw.paths
  const ofTheChecks = path.join(plugin, 'scripts/test-tools')
  const list = dw.env['DW_TOOLS'] === ofTheChecks ? ofTheChecks : path.join(plugin, 'scripts/tools')
  const missing = toolNames(list).find((name) => !isProgram(dw.tools[name]))
  if (missing === undefined) return true
  dw.err(
    `dw: missing ${dw.tools[missing]} (${missing} in scripts/tools).\nFix: restore that executable, or change scripts/tools in a pull request.\n`,
  )
  return false
}
