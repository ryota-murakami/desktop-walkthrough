import { mkdirSync } from 'node:fs'
import { goNotice, noteOwner, panelOf, refuseAnotherSession } from './session.ts'
import { BRIDGE, DW_HOME, Exit } from './state.ts'
import { timingMark } from './timing.ts'

/** One command of dw. */
export type Command = (args: string[], pluginFolder: string) => void

/**
 * What the dispatcher of scripts/dw does around every command, then the command itself.
 *
 * The plugin's folder comes in `DW_SKILL_DIR`: a compiled executable has no path of its own source.
 * Called by main.ts and by the generated entry of the whole size.
 */
export function run(commands: Record<string, Command>): void {
  const [verb = '', ...args] = process.argv.slice(2)
  const command = commands[verb]
  if (!command) {
    process.stderr.write(`prototype: no command "${verb}"\n`)
    process.exit(2)
  }
  let status = 0
  let timed = false
  try {
    for (const folder of [BRIDGE, `${DW_HOME}/bin`, `${DW_HOME}/term`]) mkdirSync(folder, { recursive: true })
    panelOf()
    refuseAnotherSession(verb)
    noteOwner()
    timingMark('dw.in')
    timed = true
    goNotice()
    command(args, process.env['DW_SKILL_DIR'] ?? '')
  } catch (error) {
    if (!(error instanceof Exit)) throw error
    process.stderr.write(`${error.message}\n`)
    status = error.status
  } finally {
    if (timed) timingMark('dw.out')
  }
  process.exitCode = status
}
