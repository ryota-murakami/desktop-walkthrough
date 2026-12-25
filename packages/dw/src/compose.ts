import path from 'node:path'

import { COMMANDS } from './commands.ts'
import type { Dw } from './dw.ts'
import { contained } from './exit.ts'

/**
 * Runs another command of `dw` as a part of this one and gives its status; what it prints goes where this one's goes.
 *
 * A command that is in TypeScript runs in this process, as a function call: this call's demonstration, gate and locks hold
 * for it. One that is still in bash runs as a program of its own. Called by the commands that are made of others: dw act
 * shows the Explainer, a Pause is a page and a Note.
 */
export async function runCommand(dw: Dw, name: string, args: string[]): Promise<number> {
  const command = COMMANDS[name]
  if (command) return contained(() => command.run(dw, args), dw.err)
  const program = path.join(dw.paths.plugin, 'scripts/dw')
  const { status } = await dw.run(program, [name, ...args], { stdout: 'inherit' })
  return status
}
