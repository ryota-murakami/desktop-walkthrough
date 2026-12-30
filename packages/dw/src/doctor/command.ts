import { closeSync, openSync, readSync, realpathSync } from 'node:fs'
import path from 'node:path'

import { match } from 'ts-pattern'

import { debugDoctor } from '../debug/doctor.ts'
import type { Dw } from '../dw.ts'
import { hudProgramThere, knowsMode } from '../hud/program.ts'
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
  for (const line of await microphoneLines(dw)) say(line)
  const builder = path.join(dw.paths.plugin, 'packages/handout/dist')
  const isBuilt = ['builder.html', 'purify.js'].every((name) => isFile(path.join(builder, name)))
  say(
    isBuilt
      ? '✓ handout builder (packages/handout/dist)'
      : '✗ handout builder missing: run pnpm build in the checkout',
  )
  say('✓ python3 (sound effects can be rendered)')
  if (which === 'with the IDE' && !(await debugDoctor(dw))) failed = true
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
    lines.push(`✓ agent-desktop native binary (${String(data['version'] ?? '')})`)
  }
  for (const [name, permission] of Object.entries((await ask('permissions')).data)) {
    const state = String(fieldsOf(permission)['state'] ?? null)
    lines.push(`${state === 'granted' ? '✓' : '•'} permission ${name}: ${state}`)
  }
  const { status } = await ask('clipboard-get')
  lines.push(status === 0 ? '✓ clipboard helper' : '✗ clipboard helper unavailable (same postinstall fix)')
  return lines
}

/**
 * Whether the HUD may open the microphone (`voice.mode`, issue 323), and the app that macOS counts it to: the terminal that
 * started `dw`. Asked of the HUD's own program, which has to be built; nothing is said without one that knows the question.
 */
async function microphoneLines(dw: Dw): Promise<string[]> {
  const program = await hudProgramThere(dw)
  if (program === undefined || !knowsMode(program, '--microphone')) return []
  const [state = '', app = ''] = (await dw.run(program, ['--microphone'], { stderr: 'ignore' })).stdout
    .trimEnd()
    .split('\t')
  if (state === '') return []
  return [
    match(state)
      .with('authorized', () => `✓ microphone: allowed for ${app}`)
      .with(
        'notDetermined',
        () => `• microphone: macOS will ask for ${app} when Spoken question is switched on`,
      )
      .otherwise(
        () =>
          `• microphone: ${state} for ${app} (System Settings → Privacy & Security → Microphone; only Spoken question needs it)`,
      ),
  ]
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
