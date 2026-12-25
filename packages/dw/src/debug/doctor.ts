import path from 'node:path'

import type { Dw } from '../dw.ts'
import { isFile } from '../os/files.ts'
import { debugNode, runDebug } from './program.ts'

/**
 * The lines of dw doctor about dw debug: its Node, its committed build, and the IDEs whose debugger answers. False when the
 * build is missing, which fails the doctor: a Node that is not there and an IDE that does not run do not.
 *
 * Called by dw doctor.
 */
export async function debugDoctor(dw: Dw): Promise<boolean> {
  const node = await debugNode(dw)
  const hasBuild = isFile(path.join(dw.paths.plugin, 'packages/debug/dist/debug.mjs'))
  if (node === undefined) dw.out('• node 22 or newer missing: dw debug is unavailable\n')
  else {
    const { stdout } = await dw.run(node, ['--version'], { stderr: 'ignore' })
    dw.out(`✓ node ${stdout.trim().replace(/^v/, '')} (dw debug)\n`)
  }
  dw.out(
    hasBuild
      ? '✓ debug build (packages/debug/dist)\n'
      : '✗ debug build missing: run pnpm build in the checkout\n',
  )
  if (node === undefined || !hasBuild) {
    dw.out('• PhpStorm debugger: not checked (it takes node and the debug build)\n')
    return hasBuild
  }
  const { stdout } = await runDebug(dw, ['doctor'])
  dw.out(stdout)
  return true
}
