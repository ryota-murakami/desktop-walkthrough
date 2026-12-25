import { closeSync, openSync, readSync, realpathSync } from 'node:fs'
import path from 'node:path'

import { debugNode, runDebug } from '../debug/program.ts'
import type { Dw } from '../dw.ts'
import { isFile, works } from '../os/files.ts'
import { fieldsOf } from '../os/json.ts'
import { answerOf } from '../windows/desktop.ts'
import { clearedLines } from './cleared.ts'
import { installLine } from './installs.ts'
import { ruleLines } from './rules.ts'
import { toolsAreThere } from './tools.ts'

/**
 * `dw doctor`: looks at what a walkthrough needs on this Mac, a line for each: ✓ it is there, • worth knowing, ✗ to repair.
 *
 * Ends with 3 when a program of scripts/tools is missing, 1 when a line has a ✗.
 */
export function doctor(dw: Dw): Promise<number> {
  return examine(dw, 'with the IDE')
}

/** Everything the doctor looks at. Behind dw go the IDE is a check of its own, as it can take long to answer. */
export async function examine(dw: Dw, which: 'with the IDE' | 'without the IDE'): Promise<number> {
  if (!toolsAreThere(dw)) return 3
  let failed = false
  const say = (line: string): void => {
    if (line.startsWith('✗')) failed = true
    dw.out(`${line}\n`)
  }
  for (const line of await desktopLines(dw)) say(line)
  say('✓ swiftc (the HUD and the Handout renderer can be built)')
  const builder = path.join(dw.paths.plugin, 'packages/handout/dist')
  const isBuilt = ['builder.html', 'purify.js'].every((name) => isFile(path.join(builder, name)))
  say(
    isBuilt
      ? '✓ handout builder (packages/handout/dist)'
      : '✗ handout builder missing: run pnpm build in the checkout',
  )
  say('✓ python3 (sound effects can be rendered)')
  if (which === 'with the IDE' && (await debuggerLines(dw)) !== 0) failed = true
  for (const line of ruleLines(dw)) say(line)
  say(await installLine(dw))
  for (const line of clearedLines(dw)) say(line)
  return failed ? 1 : 0
}

/** agent-desktop: that it is the native program, what macOS allows it, and its clipboard. */
async function desktopLines(dw: Dw): Promise<string[]> {
  const program = dw.tools.AGENT_DESKTOP_BIN
  const ask = async (...args: string[]): Promise<{ status: number; data: Record<string, unknown> }> => {
    const { status, stdout } = await dw.run(program, args, { stderr: 'ignore' })
    return { status, data: fieldsOf(answerOf(stdout)?.['data']) }
  }
  const lines: string[] = []
  const real = realOf(program)
  // npm's launcher is a script that starts a program named after the platform: the cursor overlay then draws nothing while
  // it reports success, and the clipboard helper is refused
  if (beginsWithScriptMark(real)) {
    lines.push(
      '✗ agent-desktop is the Node launcher: its postinstall did not run',
      `  fix: (cd "${path.dirname(real)}/.." && node scripts/postinstall.js)`,
    )
  } else {
    const { data } = await ask('version')
    lines.push(`✓ agent-desktop native binary (${String(data['version'] ?? null)})`)
  }
  for (const [name, permission] of Object.entries((await ask('permissions')).data)) {
    const state = String(fieldsOf(permission)['state'] ?? null)
    lines.push(`${state === 'granted' ? '✓' : '•'} permission ${name}: ${state}`)
  }
  const { status } = await ask('clipboard-get')
  lines.push(
    status === 0 ? '✓ clipboard helper' : '✗ clipboard helper unavailable (same postinstall fix)',
  )
  return lines
}

function realOf(program: string): string {
  try {
    return realpathSync(program)
  } catch {
    return program
  }
}

function beginsWithScriptMark(program: string): boolean {
  const start = Buffer.alloc(2)
  works(() => {
    const file = openSync(program, 'r')
    try {
      readSync(file, start)
    } finally {
      closeSync(file)
    }
  })
  return start.toString('latin1') === '#!'
}

/**
 * Prints the lines for dw debug: Node and the committed build, then whether the debugger of an IDE answers right now. Gives
 * 1 when the build is missing, the plugin's own fault.
 *
 * No Node and no IDE are said and fail nothing: a walkthrough without dw debug needs neither. Called by the doctor, and
 * behind dw go.
 */
export async function debuggerLines(dw: Dw): Promise<number> {
  const node = await debugNode(dw)
  if (node === undefined) dw.out('• node 22 or newer missing: dw debug is unavailable\n')
  else {
    const { stdout } = await dw.run(node, ['--version'], { stderr: 'ignore' })
    dw.out(`✓ node ${stdout.trim().replace(/^v/, '')} (dw debug)\n`)
  }
  const isBuilt = isFile(path.join(dw.paths.plugin, 'packages/debug/dist/debug.mjs'))
  dw.out(
    isBuilt
      ? '✓ debug build (packages/debug/dist)\n'
      : '✗ debug build missing: run pnpm build in the checkout\n',
  )
  if (node === undefined || !isBuilt) {
    dw.out('• PhpStorm debugger: not checked (it takes node and the debug build)\n')
    return isBuilt ? 0 : 1
  }
  const { stdout, stderr } = await runDebug(dw, ['doctor'], { stderr: 'pipe' })
  dw.out(stdout)
  if (stderr !== '') dw.err(stderr)
  return 0
}
