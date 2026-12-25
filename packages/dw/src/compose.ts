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
 *
 * @param options.quiet - Its standard output goes nowhere. What it complains about still reaches the agent.
 */
export async function runCommand(
  dw: Dw,
  name: string,
  args: string[],
  options: { quiet?: boolean } = {},
): Promise<number> {
  const command = COMMANDS[name]
  if (command) {
    const part = options.quiet ? { ...dw, out: () => {} } : dw
    return contained(() => command.run(part, args), dw.err)
  }
  const program = path.join(dw.paths.plugin, 'scripts/dw')
  const stdout = options.quiet ? 'ignore' : 'inherit'
  const { status } = await dw.run(program, [name, ...args], { stdout })
  return status
}
