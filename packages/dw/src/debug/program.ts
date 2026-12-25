import path from 'node:path'

import type { Dw } from '../dw.ts'
import { isFile } from '../os/files.ts'
import type { RunOptions, RunResult } from '../os/run.ts'

/** The Node that dw debug needs at least. */
const OLDEST_NODE = 22

/** The Node of scripts/tools when it runs and is 22 or newer; undefined otherwise. */
export async function debugNode(dw: Dw): Promise<string | undefined> {
  const node = dw.tools.NODE_BIN
  if (node === '') return undefined
  const { status, stdout } = await dw.run(node, ['-p', 'process.versions.node.split(".")[0]'], {
    stderr: 'ignore',
  })
  const major = stdout.trim()
  return status === 0 && /^[0-9]+$/.test(major) && Number(major) >= OLDEST_NODE ? node : undefined
}

/**
 * Runs one subcommand of packages/debug, the side of dw debug that talks to the IDE, with the state folder it keeps.
 *
 * Its lines, or its JSON, are on standard output, a failure as `dw: DEBUG_<CODE> …` on standard error, and the status is
 * its own. It asks for the demonstration of this call again after each wait for the IDE or for Chrome. Called by every
 * dw debug command, and by dw code to move the keyboard out of the editor.
 */
export async function runDebug(
  dw: Dw,
  args: readonly string[],
  options: RunOptions = {},
): Promise<RunResult> {
  const program = path.join(dw.paths.plugin, 'packages/debug/dist/debug.mjs')
  const refused = (reason: string): RunResult => {
    const stderr = `dw: DEBUG_NODE ${reason}\n`
    if ((options.stderr ?? 'inherit') === 'inherit') dw.err(stderr)
    return { status: 1, stdout: '', stderr, ended: undefined }
  }
  const node = await debugNode(dw)
  if (node === undefined)
    return refused(`dw debug needs Node 22 or newer at ${dw.tools.NODE_BIN} (check scripts/tools)`)
  if (!isFile(program)) return refused(`${program} is missing: run pnpm build in the checkout`)
  const env = {
    ...options.env,
    DW_DEBUG_DEMONSTRATION: dw.call.demonstration,
    DW_DEBUG_STATE_DIR: path.join(dw.paths.home, 'debug'),
    DW_HOME: dw.paths.home,
  }
  return dw.run(node, [program, ...args], { ...options, env })
}
